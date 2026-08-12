"""Run yearly CSI300 H20 portfolio validation with frozen candidate parameters."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pandas as pd


PYTHON = Path(r"D:\CODE\stockdb\.venv\Scripts\python.exe")
MATRIX = Path(r"D:\CODE\stockdb\scripts\backtest_alpha158_topk_matrix.py")
QLIB = Path(r"D:\CODE\stockdb\export\qlib_bin")
MODEL = Path(r"D:\CODE\stockdb\artifacts\alpha158_walkforward\h20_oos_2022_2026")
MASK = Path(
    r"D:\CODE\stockdb\artifacts\csi300_historical_mask"
    r"\monthly_202201_202608\membership_monthly.parquet"
)
ROOT = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_csi300_rolling_validation"
    r"\h20_monthly_v1"
)
FOLDS = {
    "2022": ("2022-01-01", "2022-12-31"),
    "2023": ("2023-01-01", "2023-12-31"),
    "2024": ("2024-01-01", "2024-12-31"),
    "2025": ("2025-01-01", "2025-12-31"),
    "2026_partial": ("2026-01-01", "2026-08-07"),
}


def command(output: Path, start: str, end: str, cadence: str) -> list[str]:
    values = [
        str(PYTHON),
        str(MATRIX),
        "--qlib-dir",
        str(QLIB),
        "--model-run",
        str(MODEL),
        "--output-root",
        str(output),
        "--hold-thresh",
        "20",
        "--start",
        start,
        "--end",
        end,
        "--deal-price",
        "open",
        "--universe-mask",
        str(MASK),
        "--universe-id",
        "csi300",
    ]
    if cadence == "monthly":
        values.extend(
            ["--specs", "10:2,10:3", "--rebalance-weeks", "0", "--rebalance-months", "1"]
        )
    elif cadence == "weekly":
        values.extend(["--specs", "10:2", "--rebalance-weeks", "1"])
    else:
        raise ValueError(cadence)
    return values


def run_fold(fold: str, start: str, end: str, cadence: str) -> None:
    output = ROOT / fold / cadence
    output.mkdir(parents=True, exist_ok=True)
    expected = (
        [output / "backtest_top10_1m_hold20_drop2_open" / "metrics.json",
         output / "backtest_top10_1m_hold20_drop3_open" / "metrics.json"]
        if cadence == "monthly"
        else [output / "backtest_top10_1w_hold20_drop2_open" / "metrics.json"]
    )
    if all(path.exists() for path in expected):
        print(f"SKIP {fold} {cadence}", flush=True)
        return
    print(f"START {fold} {cadence}", flush=True)
    with (output / "controller.stdout.log").open("w", encoding="utf-8") as stdout, (
        output / "controller.stderr.log"
    ).open("w", encoding="utf-8") as stderr:
        result = subprocess.run(
            command(output, start, end, cadence),
            cwd=MATRIX.parent,
            stdout=stdout,
            stderr=stderr,
            check=False,
        )
    if result.returncode != 0 or not all(path.exists() for path in expected):
        raise RuntimeError(f"Failed {fold} {cadence}; exit={result.returncode}")
    print(f"DONE {fold} {cadence}", flush=True)


def summarize() -> pd.DataFrame:
    rows = []
    variants = {
        "monthly_drop2": ("monthly", "backtest_top10_1m_hold20_drop2_open"),
        "monthly_drop3": ("monthly", "backtest_top10_1m_hold20_drop3_open"),
        "weekly_drop2": ("weekly", "backtest_top10_1w_hold20_drop2_open"),
    }
    for fold in FOLDS:
        for variant, (cadence, directory) in variants.items():
            metrics = json.loads(
                (ROOT / fold / cadence / directory / "metrics.json").read_text(encoding="utf-8")
            )
            extended = metrics["extended"]
            rows.append(
                {
                    "fold": fold,
                    "variant": variant,
                    "days": metrics["days"],
                    "total_return": metrics["total_return_after_cost"],
                    "cagr": extended["cagr"],
                    "sharpe": extended["sharpe_ratio"],
                    "max_drawdown": extended["max_drawdown"],
                    "calmar": extended["calmar_ratio"],
                    "annualized_volatility": extended["annualized_volatility"],
                    "average_daily_turnover": metrics["average_daily_turnover_rate"],
                    "total_cost_rate": metrics["total_cost_rate"],
                }
            )
    summary = pd.DataFrame(rows)
    summary.to_csv(ROOT / "fold_summary.csv", index=False)
    (ROOT / "fold_summary.json").write_text(
        summary.to_json(orient="records", force_ascii=False, indent=2), encoding="utf-8"
    )
    return summary


def main() -> int:
    ROOT.mkdir(parents=True, exist_ok=True)
    for fold, (start, end) in FOLDS.items():
        run_fold(fold, start, end, "monthly")
        run_fold(fold, start, end, "weekly")
    summary = summarize()
    print(summary.to_string(index=False), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
