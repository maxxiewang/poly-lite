#!/usr/bin/env python3
"""Score a candidate from purged walk-forward signal and backtest artifacts."""

from __future__ import annotations

import argparse
import json
import statistics
from pathlib import Path
from typing import Any

from research_protocol import PROTOCOL


def _clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    return max(low, min(high, value))


def _load_many(paths: list[Path]) -> list[dict[str, Any]]:
    return [json.loads(path.read_text(encoding="utf-8")) for path in paths]


def evaluate(
    signals: list[dict[str, Any]],
    candidate_folds: list[dict[str, Any]],
    baseline_folds: list[dict[str, Any]],
    known_leakage: bool = False,
    role: str = "candidate",
) -> dict[str, Any]:
    """Apply the frozen gate-and-score policy.

    Candidate and baseline folds must use the same chronological windows and order.
    A score is informative, but only a candidate passing every hard gate may promote.
    """
    if role not in {"candidate", "baseline"}:
        raise ValueError("role must be 'candidate' or 'baseline'")
    if not candidate_folds:
        raise ValueError("at least one candidate backtest fold is required")
    if baseline_folds and len(baseline_folds) != len(candidate_folds):
        raise ValueError("candidate and baseline fold counts must match")

    weights = PROTOCOL["scorecard"]["weights"]
    gates = PROTOCOL["scorecard"]["hard_gates"]
    minimum_folds = PROTOCOL["time_validation"]["minimum_out_of_sample_folds_for_promotion"]

    rank_ics = [float(item["rank_ic"]) for item in signals if item.get("rank_ic") is not None]
    rank_icirs = [float(item["rank_icir"]) for item in signals if item.get("rank_icir") is not None]
    excess_returns = [float(item["excess"]["annualized_return"]) for item in candidate_folds]
    sharpes = [
        float(item.get("extended", {}).get("sharpe_ratio", item["absolute"]["information_ratio"]))
        for item in candidate_folds
    ]
    drawdowns = [
        abs(float(item.get("extended", {}).get("max_drawdown", item["absolute"]["max_drawdown"])))
        for item in candidate_folds
    ]
    absolute_returns = [
        float(item.get("extended", {}).get("cagr", item["absolute"]["annualized_return"]))
        for item in candidate_folds
    ]
    turnovers = [float(item["average_daily_turnover_rate"]) for item in candidate_folds]
    backtest_protocol_ok = all(
        item.get("research_protocol", {}).get("compliant", False) for item in candidate_folds
    )
    signal_protocol_ok = bool(signals) and all(
        item.get("research_protocol", {}).get("compliant", False) for item in signals
    )
    protocol_ok = backtest_protocol_ok and signal_protocol_ok

    positive_excess_ratio = sum(value > 0 for value in excess_returns) / len(excess_returns)
    positive_ic_ratio = (
        sum(value > 0 for value in rank_ics) / len(rank_ics) if rank_ics else 0.0
    )
    if baseline_folds:
        baseline_excess = [float(item["excess"]["annualized_return"]) for item in baseline_folds]
        baseline_win_ratio = sum(
            candidate > baseline for candidate, baseline in zip(excess_returns, baseline_excess)
        ) / len(excess_returns)
    else:
        baseline_win_ratio = 0.5 if role == "baseline" else 0.0

    median_rank_ic = statistics.median(rank_ics) if rank_ics else 0.0
    median_rank_icir = statistics.median(rank_icirs) if rank_icirs else 0.0
    median_excess = statistics.median(excess_returns)
    median_sharpe = statistics.median(sharpes)
    worst_drawdown = max(drawdowns)
    median_calmar = statistics.median(
        annual_return / drawdown if drawdown > 0 else 0.0
        for annual_return, drawdown in zip(absolute_returns, drawdowns)
    )
    median_turnover = statistics.median(turnovers)

    prediction = weights["prediction"] * (
        0.4 * _clamp(median_rank_ic / 0.05)
        + 0.3 * _clamp(median_rank_icir / 0.5)
        + 0.3 * positive_ic_ratio
    )
    returns = weights["return"] * (
        0.5 * _clamp(median_excess / 0.15)
        + 0.25 * positive_excess_ratio
        + 0.25 * baseline_win_ratio
    )
    risk = weights["risk"] * (
        0.4 * _clamp(median_sharpe / 1.5)
        + 0.4 * _clamp((0.35 - worst_drawdown) / 0.20)
        + 0.2 * _clamp(median_calmar / 1.5)
    )
    dispersion = statistics.pstdev(excess_returns) if len(excess_returns) > 1 else float("inf")
    robustness = weights["robustness"] * (
        0.4 * positive_excess_ratio
        + 0.2 * _clamp((min(excess_returns) + 0.10) / 0.20)
        + 0.2 * _clamp((0.20 - dispersion) / 0.15)
        + 0.2 * _clamp(len(candidate_folds) / minimum_folds)
    )
    turnover_score = _clamp((0.30 - median_turnover) / 0.20)
    tradability = weights["tradability"] * (0.6 * turnover_score + 0.4 * float(protocol_ok))

    components = {
        "prediction": round(prediction, 3),
        "return": round(returns, 3),
        "risk": round(risk, 3),
        "robustness": round(robustness, 3),
        "tradability": round(tradability, 3),
    }
    total_score = round(sum(components.values()), 3)
    hard_gates = {
        "no_known_leakage": not known_leakage,
        "protocol_compliance": protocol_ok,
        "signal_fold_coverage": len(signals) == len(candidate_folds),
        "enough_walk_forward_folds": len(candidate_folds) >= minimum_folds,
        "positive_excess_fold_ratio": positive_excess_ratio
        >= gates["minimum_positive_excess_fold_ratio"],
        "maximum_drawdown": worst_drawdown <= gates["maximum_absolute_drawdown"],
        "median_absolute_sharpe": median_sharpe >= gates["minimum_median_absolute_sharpe"],
        "baseline_comparison_present": role == "baseline" or bool(baseline_folds),
        "baseline_win_ratio": role == "baseline"
        or (
            bool(baseline_folds)
            and baseline_win_ratio >= gates["minimum_baseline_win_ratio"]
        ),
    }
    gates_passed = all(hard_gates.values())
    score_passed = total_score >= PROTOCOL["scorecard"]["promotion_minimum_score"]
    if gates_passed and score_passed:
        decision = "baseline_established" if role == "baseline" else "promote"
    elif known_leakage or (not protocol_ok) or total_score < 40:
        decision = "reject"
    else:
        decision = "observe"

    return {
        "protocol_version": PROTOCOL["protocol_version"],
        "role": role,
        "decision": decision,
        "promotion_allowed": decision == "promote",
        "total_score": total_score,
        "minimum_promotion_score": PROTOCOL["scorecard"]["promotion_minimum_score"],
        "components": components,
        "hard_gates": hard_gates,
        "summary": {
            "fold_count": len(candidate_folds),
            "median_rank_ic": median_rank_ic,
            "median_rank_icir": median_rank_icir,
            "median_excess_annualized_return": median_excess,
            "positive_excess_fold_ratio": positive_excess_ratio,
            "baseline_win_ratio": baseline_win_ratio if baseline_folds else None,
            "median_absolute_sharpe": median_sharpe,
            "worst_absolute_drawdown": worst_drawdown,
            "median_daily_turnover": median_turnover,
        },
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Score a walk-forward strategy candidate")
    parser.add_argument("--signal-metrics", type=Path, action="append", default=[])
    parser.add_argument("--candidate-backtest", type=Path, action="append", required=True)
    parser.add_argument("--baseline-backtest", type=Path, action="append", default=[])
    parser.add_argument("--known-leakage", action="store_true")
    parser.add_argument("--role", choices=("candidate", "baseline"), default="candidate")
    parser.add_argument("--output", type=Path, required=True)
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    result = evaluate(
        _load_many(args.signal_metrics),
        _load_many(args.candidate_backtest),
        _load_many(args.baseline_backtest),
        known_leakage=args.known_leakage,
        role=args.role,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
