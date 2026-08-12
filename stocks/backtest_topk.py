#!/usr/bin/env python3
"""Backtest Qlib prediction scores with a cost-aware Top-K dropout strategy."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from research_protocol import PRODUCTION, enforce_protocol, protocol_deviations, protocol_record


SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_RUN = SCRIPT_DIR / "artifacts" / "alpha158_lgbm" / "full"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run a Qlib Top-K backtest")
    parser.add_argument("--qlib-dir", type=Path, default=SCRIPT_DIR / "data" / "qlib_bin")
    parser.add_argument("--predictions", type=Path, default=DEFAULT_RUN / "predictions.parquet")
    parser.add_argument("--output", type=Path, default=DEFAULT_RUN / "backtest_top10_weekly_1m")
    parser.add_argument("--start")
    parser.add_argument("--end")
    parser.add_argument("--benchmark-market", default=PRODUCTION["benchmark_market"])
    parser.add_argument("--rebalance", choices=("daily", "weekly"), default=PRODUCTION["rebalance"])
    parser.add_argument("--topk", type=int, default=PRODUCTION["topk"])
    parser.add_argument("--n-drop", type=int, default=PRODUCTION["max_replacements_per_rebalance"])
    parser.add_argument("--hold-thresh", type=int, default=PRODUCTION["hold_threshold_trading_days"])
    parser.add_argument("--account", type=float, default=PRODUCTION["initial_account"])
    parser.add_argument("--risk-degree", type=float, default=PRODUCTION["risk_degree"])
    parser.add_argument("--open-cost", type=float, default=PRODUCTION["open_cost"])
    parser.add_argument("--close-cost", type=float, default=PRODUCTION["close_cost"])
    parser.add_argument("--min-cost", type=float, default=PRODUCTION["minimum_commission"])
    parser.add_argument("--limit-threshold", type=float, default=0.095)
    parser.add_argument("--limit-mode", choices=("uniform", "board"), default=PRODUCTION["price_limit_mode"])
    parser.add_argument(
        "--allow-protocol-deviation", action="store_true",
        help="Allow a diagnostic run (for example Top20) that cannot promote the baseline",
    )
    return parser.parse_args()


def validate_args(args: argparse.Namespace) -> None:
    if args.topk <= 0 or args.n_drop <= 0 or args.n_drop > args.topk:
        raise SystemExit("topk must be positive and n-drop must be in [1, topk]")
    if args.hold_thresh < 0 or args.account <= 0:
        raise SystemExit("hold-thresh must be non-negative and account must be positive")
    if not 0 < args.risk_degree <= 1:
        raise SystemExit("risk-degree must be in (0, 1]")
    if min(args.open_cost, args.close_cost, args.min_cost, args.limit_threshold) < 0:
        raise SystemExit("costs and limit-threshold must be non-negative")
    actual = {
        "benchmark_market": args.benchmark_market,
        "initial_account": float(args.account),
        "topk": args.topk,
        "rebalance": args.rebalance,
        "max_replacements_per_rebalance": args.n_drop,
        "hold_threshold_trading_days": args.hold_thresh,
        "risk_degree": float(args.risk_degree),
        "open_cost": float(args.open_cost),
        "close_cost": float(args.close_cost),
        "minimum_commission": float(args.min_cost),
        "price_limit_mode": args.limit_mode,
    }
    expected = {key: PRODUCTION[key] for key in actual}
    deviations = protocol_deviations(actual, expected)
    enforce_protocol(deviations, args.allow_protocol_deviation, "backtest")
    args.protocol_deviations = deviations


def load_signal(path: Path) -> pd.Series:
    frame = pd.read_parquet(path)
    if "score" not in frame:
        raise ValueError("prediction file must contain a score column")
    if not isinstance(frame.index, pd.MultiIndex) or set(frame.index.names) != {"datetime", "instrument"}:
        raise ValueError("prediction index must contain datetime and instrument levels")
    signal = frame["score"].dropna().sort_index()
    if signal.index.names != ["datetime", "instrument"]:
        signal = signal.reorder_levels(["datetime", "instrument"]).sort_index()
    return signal


def scalar_risk(frame: pd.DataFrame) -> dict[str, float]:
    series = frame["risk"] if "risk" in frame else frame.iloc[:, 0]
    return {str(key): float(value) for key, value in series.items()}


def summarise_report(report: pd.DataFrame, risk_analysis) -> tuple[dict, pd.DataFrame]:
    report = report.copy()
    report["return_after_cost"] = report["return"] - report["cost"]
    report["excess_return"] = report["return"] - report["bench"]
    report["excess_return_after_cost"] = report["return"] - report["bench"] - report["cost"]
    report["nav_after_cost"] = (1 + report["return_after_cost"]).cumprod()
    report["benchmark_nav"] = (1 + report["bench"]).cumprod()
    report["excess_nav_after_cost"] = (1 + report["excess_return_after_cost"]).cumprod()

    absolute = scalar_risk(risk_analysis(report["return_after_cost"], freq="day"))
    excess = scalar_risk(risk_analysis(report["excess_return_after_cost"], freq="day"))
    metrics = {
        "days": int(len(report)),
        "total_return_after_cost": float(report["nav_after_cost"].iloc[-1] - 1),
        "benchmark_total_return": float(report["benchmark_nav"].iloc[-1] - 1),
        "excess_total_return_after_cost": float(report["excess_nav_after_cost"].iloc[-1] - 1),
        "total_cost_rate": float(report["cost"].sum()),
        "average_daily_turnover_rate": float(report["turnover"].mean()),
        "absolute": absolute,
        "excess": excess,
    }
    return metrics, report


def main() -> None:
    args = parse_args()
    validate_args(args)
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists: {output}. Choose a new --output directory.")
    output.mkdir(parents=True)

    import qlib
    from qlib.backtest import backtest
    from qlib.config import REG_CN
    from qlib.contrib.evaluate import risk_analysis
    from qlib.data import D

    qlib.init(provider_uri=str(args.qlib_dir.resolve()), region=REG_CN, kernels=1)
    signal = load_signal(args.predictions.resolve())
    available_dates = signal.index.get_level_values("datetime")
    start = pd.Timestamp(args.start) if args.start else available_dates.min()
    end = pd.Timestamp(args.end) if args.end else available_dates.max()
    qlib_calendar = pd.DatetimeIndex(D.calendar(freq="day"))
    last_executable_date = qlib_calendar[-2]
    if end > last_executable_date:
        print(
            f"Backtest end adjusted from {end.date()} to {last_executable_date.date()} "
            "because Qlib requires one following calendar date.",
            flush=True,
        )
        end = last_executable_date
    if start >= end:
        raise SystemExit("backtest start must be before end")
    signal = signal.loc[(slice(start, end), slice(None))]
    symbol_count = signal.index.get_level_values("instrument").nunique()
    if args.topk >= symbol_count:
        raise SystemExit(f"topk must be smaller than the signal universe ({symbol_count})")

    benchmark = sorted(
        D.list_instruments(D.instruments(args.benchmark_market), start_time=start, end_time=end, as_list=True)
    )
    strategy = {
        "class": "WeeklyTopkDropoutStrategy" if args.rebalance == "weekly" else "TopkDropoutStrategy",
        "module_path": "weekly_topk_strategy" if args.rebalance == "weekly" else "qlib.contrib.strategy",
        "kwargs": {
            "signal": signal,
            "topk": args.topk,
            "n_drop": args.n_drop,
            "hold_thresh": args.hold_thresh,
            "risk_degree": args.risk_degree,
            "only_tradable": True,
            "forbid_all_trade_at_limit": True,
        },
    }
    executor = {
        "class": "SimulatorExecutor",
        "module_path": "qlib.backtest.executor",
        "kwargs": {"time_per_step": "day", "generate_portfolio_metrics": True, "verbose": False},
    }
    limit_rule = (
        ("$change >= $limit_rate", "$change <= (0-$limit_rate)")
        if args.limit_mode == "board"
        else args.limit_threshold
    )
    portfolio, indicators = backtest(
        start_time=start,
        end_time=end,
        strategy=strategy,
        executor=executor,
        benchmark=benchmark,
        account=args.account,
        exchange_kwargs={
            "freq": "day",
            "deal_price": "close",
            "limit_threshold": limit_rule,
            "open_cost": args.open_cost,
            "close_cost": args.close_cost,
            "min_cost": args.min_cost,
        },
    )
    report, positions = portfolio["1day"]
    metrics, enriched_report = summarise_report(report, risk_analysis)
    metrics.update(
        {
            "start": start.strftime("%Y-%m-%d"),
            "end": end.strftime("%Y-%m-%d"),
            "signal_symbols": symbol_count,
            "benchmark_symbols": len(benchmark),
            "topk": args.topk,
            "n_drop": args.n_drop,
            "hold_thresh": args.hold_thresh,
            "initial_account": args.account,
            "risk_degree": args.risk_degree,
            "open_cost": args.open_cost,
            "close_cost": args.close_cost,
            "min_cost": args.min_cost,
            "limit_threshold": args.limit_threshold,
            "limit_mode": args.limit_mode,
            "rebalance": args.rebalance,
            "research_protocol": protocol_record(args.protocol_deviations, "backtest"),
        }
    )
    enriched_report.to_parquet(output / "portfolio_daily.parquet", compression="zstd")
    enriched_report.to_csv(output / "portfolio_daily.csv", index_label="date")
    pd.to_pickle(positions, output / "positions.pkl")
    pd.to_pickle(indicators, output / "trade_indicators.pkl")
    (output / "metrics.json").write_text(
        json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(metrics, ensure_ascii=False, indent=2), flush=True)
    print(f"Artifacts: {output}", flush=True)


if __name__ == "__main__":
    main()
