#!/usr/bin/env python3
"""Run the frozen H5 Alpha158 baseline one fold and one backtest per process."""

from __future__ import annotations

import argparse
import json
import math
import subprocess
from pathlib import Path

import pandas as pd

from evaluate_strategy import evaluate
from research_protocol import PROTOCOL, PROTOCOL_PATH


STOCKDB_ROOT = Path(r"D:\CODE\stockdb")
DEFAULT_OUTPUT = STOCKDB_ROOT / "artifacts" / "alpha158_walkforward" / "h5_protocol_v1"


def run_command(command: list[str], cwd: Path) -> None:
    print("RUN:", subprocess.list2cmdline(command), flush=True)
    subprocess.run(command, cwd=cwd, check=True)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run the protocol Alpha158 H5 walk-forward baseline")
    parser.add_argument("--stockdb-root", type=Path, default=STOCKDB_ROOT)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--test-years", type=int, nargs="+", default=[2022, 2023, 2024, 2025, 2026])
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--num-boost-round", type=int, default=1000)
    parser.add_argument("--early-stopping-rounds", type=int, default=50)
    parser.add_argument("--max-folds", type=int, default=0, help="0 runs every remaining fold")
    return parser.parse_args()


def validate_environment(args: argparse.Namespace) -> tuple[Path, Path, Path]:
    root = args.stockdb_root.resolve()
    python = root / ".venv" / "Scripts" / "python.exe"
    horizon = PROTOCOL["model_baseline"]["horizon_trading_days"]
    store = root / "feature_store" / f"alpha158_h{horizon}_full_no_st"
    trainer = root / "scripts" / "train_alpha158_walkforward.py"
    backtester = root / "scripts" / "backtest_alpha158_topk.py"
    for path in (python, store / "manifest.json", trainer, backtester, PROTOCOL_PATH):
        if not path.exists():
            raise SystemExit(f"Required path does not exist: {path}")
    if args.threads <= 0 or args.threads > 6:
        raise SystemExit("threads must be in [1, 6] for the controlled local run")
    return python, store, backtester


def train_folds(args: argparse.Namespace, python: Path, store: Path) -> dict:
    output = args.output.resolve()
    trainer = args.stockdb_root.resolve() / "scripts" / "train_alpha158_walkforward.py"
    completed_before = 0
    trained_now = 0
    while True:
        metrics_path = output / "metrics.json"
        if metrics_path.exists():
            state = json.loads(metrics_path.read_text(encoding="utf-8"))
            if state.get("status") == "complete":
                return state
            completed_before = len(state.get("folds", []))
        if args.max_folds and trained_now >= args.max_folds:
            return json.loads(metrics_path.read_text(encoding="utf-8"))
        command = [
            str(python),
            str(trainer),
            "--store", str(store),
            "--output", str(output),
            "--protocol", str(PROTOCOL_PATH),
            "--test-years", *[str(year) for year in args.test_years],
            "--threads", str(args.threads),
            "--num-boost-round", str(args.num_boost_round),
            "--early-stopping-rounds", str(args.early_stopping_rounds),
            "--max-new-folds", "1",
        ]
        if output.exists():
            command.append("--resume")
        run_command(command, args.stockdb_root.resolve())
        state = json.loads(metrics_path.read_text(encoding="utf-8"))
        completed_after = len(state.get("folds", []))
        if completed_after <= completed_before:
            raise RuntimeError("walk-forward trainer made no progress")
        trained_now += 1


def run_backtests(args: argparse.Namespace, python: Path, backtester: Path) -> list[Path]:
    output = args.output.resolve()
    config = json.loads((output / "config.json").read_text(encoding="utf-8"))
    production = PROTOCOL["production_portfolio"]
    paths = []
    for fold in config["folds"]:
        fold_output = output / "backtests" / fold["name"]
        metrics_path = fold_output / "metrics.json"
        if metrics_path.exists():
            print(json.dumps({"backtest": fold["name"], "status": "reused"}), flush=True)
            paths.append(metrics_path)
            continue
        if fold_output.exists():
            raise SystemExit(f"Incomplete backtest output exists: {fold_output}")
        command = [
            str(python), str(backtester),
            "--qlib-dir", str(args.stockdb_root.resolve() / "export" / "qlib_bin"),
            "--model-run", str(output),
            "--output", str(fold_output),
            "--start", fold["test_start"],
            "--end", fold["test_end"],
            "--benchmark-market", production["benchmark_market"],
            "--topk", str(production["topk"]),
            "--n-drop", str(production["max_replacements_per_rebalance"]),
            "--hold-thresh", str(production["hold_threshold_trading_days"]),
            "--rebalance-weeks", "1",
            "--account", str(production["initial_account"]),
            "--risk-degree", str(production["risk_degree"]),
            "--open-cost", str(production["open_cost"]),
            "--close-cost", str(production["close_cost"]),
            "--min-cost", str(production["minimum_commission"]),
            "--deal-price", production["deal_price"],
            "--protocol", str(PROTOCOL_PATH),
        ]
        run_command(command, args.stockdb_root.resolve())
        paths.append(metrics_path)
    return paths


def write_scorecard(args: argparse.Namespace, backtest_paths: list[Path]) -> dict:
    output = args.output.resolve()
    config = json.loads((output / "config.json").read_text(encoding="utf-8"))
    signal_paths = [output / "folds" / fold["name"] / "metrics.json" for fold in config["folds"]]
    signals = [json.loads(path.read_text(encoding="utf-8")) for path in signal_paths]
    backtests = [json.loads(path.read_text(encoding="utf-8")) for path in backtest_paths]
    result = evaluate(signals, backtests, [], role="baseline")
    total_days = sum(int(item["days"]) for item in backtests)
    strategy_total = math.prod(1.0 + float(item["total_return_after_cost"]) for item in backtests) - 1.0
    benchmark_total = math.prod(1.0 + float(item["benchmark_total_return"]) for item in backtests) - 1.0
    result["stitched_out_of_sample"] = {
        "trading_days": total_days,
        "strategy_total_return_after_cost": strategy_total,
        "benchmark_total_return": benchmark_total,
        "strategy_cagr": (1.0 + strategy_total) ** (238.0 / total_days) - 1.0,
        "benchmark_cagr": (1.0 + benchmark_total) ** (238.0 / total_days) - 1.0,
        "relative_total_return": (1.0 + strategy_total) / (1.0 + benchmark_total) - 1.0,
    }
    (output / "scorecard.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    rows = []
    for signal, backtest in zip(signals, backtests):
        rows.append(
            {
                "fold": signal["fold"],
                "rank_ic": signal["rank_ic"],
                "rank_icir": signal["rank_icir"],
                "cagr": backtest.get("extended", {}).get(
                    "cagr", backtest["absolute"]["annualized_return"]
                ),
                "excess_annualized_return": backtest["excess"]["annualized_return"],
                "sharpe": backtest.get("extended", {}).get(
                    "sharpe_ratio", backtest["absolute"]["information_ratio"]
                ),
                "max_drawdown": backtest.get("extended", {}).get(
                    "max_drawdown", backtest["absolute"]["max_drawdown"]
                ),
                "average_daily_turnover": backtest["average_daily_turnover_rate"],
            }
        )
    pd.DataFrame(rows).to_csv(output / "fold_summary.csv", index=False)
    print(json.dumps(result, ensure_ascii=False, indent=2), flush=True)
    return result


def main() -> int:
    args = parse_args()
    python, store, backtester = validate_environment(args)
    state = train_folds(args, python, store)
    if state.get("status") != "complete":
        print(json.dumps(state, ensure_ascii=False, indent=2), flush=True)
        return 2
    backtest_paths = run_backtests(args, python, backtester)
    write_scorecard(args, backtest_paths)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
