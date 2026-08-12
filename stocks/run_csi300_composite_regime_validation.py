"""Run the frozen composite market-regime overlay across yearly H20 folds."""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

import pandas as pd


PYTHON = Path(r"D:\CODE\stockdb\.venv\Scripts\python.exe")
BACKTEST = Path(r"D:\CODE\stockdb\scripts\backtest_alpha158_regime_matrix.py")
DEFAULT_ROOT = Path(r"D:\CODE\stockdb\artifacts\alpha158_csi300_composite_regime_validation\v1")
MARKET_STATE = Path(
    r"D:\CODE\stockdb\artifacts\market_regime\composite_v1_202201_202608"
    r"\composite_regime_daily.parquet"
)
FOLDS = {
    "2022": ("2022-01-01", "2022-12-31"),
    "2023": ("2023-01-01", "2023-12-31"),
    "2024": ("2024-01-01", "2024-12-31"),
    "2025": ("2025-01-01", "2025-12-31"),
    "2026_partial": ("2026-01-01", "2026-08-07"),
}
RUN_RULES = ("composite_v1",)
SUMMARY_RULES = ("fixed95", "two_ma120", "composite_v1")
COMPARATOR_ROOT = Path(r"D:\CODE\stockdb\artifacts\alpha158_csi300_regime_validation\v1")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT)
    parser.add_argument("--account", type=float, default=1_000_000)
    parser.add_argument("--open-cost", type=float, default=0.0005)
    parser.add_argument("--close-cost", type=float, default=0.0015)
    return parser.parse_args()


def command(output: Path, start: str, end: str, args: argparse.Namespace) -> list[str]:
    return [
        str(PYTHON), str(BACKTEST),
        "--qlib-dir", r"D:\CODE\stockdb\export\qlib_bin",
        "--model-run", r"D:\CODE\stockdb\artifacts\alpha158_walkforward\h20_oos_2022_2026",
        "--universe-mask", r"D:\CODE\stockdb\artifacts\csi300_historical_mask\monthly_202201_202608\membership_monthly.parquet",
        "--universe-id", "csi300",
        "--index-data", r"D:\CODE\stockdb\artifacts\market_regime\csi300_202001_202608\csi300_daily.parquet",
        "--market-state", str(MARKET_STATE),
        "--output-root", str(output),
        "--start", start, "--end", end,
        "--rules", ",".join(RUN_RULES),
        "--account", str(args.account),
        "--open-cost", str(args.open_cost),
        "--close-cost", str(args.close_cost),
    ]


def main() -> int:
    args = parse_args()
    root = args.root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    for fold, (start, end) in FOLDS.items():
        output = root / fold
        output.mkdir(parents=True, exist_ok=True)
        expected = [output / f"top10_monthly_drop2_{rule}" / "metrics.json" for rule in RUN_RULES]
        if not all(path.exists() for path in expected):
            print(f"START {fold}", flush=True)
            with (output / "controller.stdout.log").open("w", encoding="utf-8") as stdout, (
                output / "controller.stderr.log"
            ).open("w", encoding="utf-8") as stderr:
                result = subprocess.run(
                    command(output, start, end, args), cwd=BACKTEST.parent,
                    stdout=stdout, stderr=stderr, check=False,
                )
            if result.returncode != 0 or not all(path.exists() for path in expected):
                raise RuntimeError(f"Failed fold {fold}; exit={result.returncode}")
            print(f"DONE {fold}", flush=True)

    rows = []
    for fold in FOLDS:
        for rule in SUMMARY_RULES:
            source_root = root if rule == "composite_v1" else COMPARATOR_ROOT
            metrics_path = source_root / fold / f"top10_monthly_drop2_{rule}" / "metrics.json"
            metrics = json.loads(metrics_path.read_text(encoding="utf-8"))
            ex = metrics["extended"]
            rows.append({
                "fold": fold, "rule": rule, "days": metrics["days"],
                "total_return": metrics["total_return_after_cost"], "cagr": ex["cagr"],
                "sharpe": ex["sharpe_ratio"], "max_drawdown": ex["max_drawdown"],
                "calmar": ex["calmar_ratio"], "annualized_volatility": ex["annualized_volatility"],
                "turnover": metrics["average_daily_turnover_rate"], "cost": metrics["total_cost_rate"],
                "mean_target_exposure": metrics["mean_target_exposure"],
            })
    summary = pd.DataFrame(rows)
    summary.to_csv(root / "fold_summary.csv", index=False)
    (root / "fold_summary.json").write_text(
        summary.to_json(orient="records", force_ascii=False, indent=2), encoding="utf-8"
    )
    print(summary.to_string(index=False), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
