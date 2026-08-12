"""Run the frozen CSI300 market-regime exposure rules across yearly H20 folds."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pandas as pd


PYTHON = Path(r"D:\CODE\stockdb\.venv\Scripts\python.exe")
BACKTEST = Path(r"D:\CODE\stockdb\scripts\backtest_alpha158_regime_matrix.py")
QLIB = Path(r"D:\CODE\stockdb\export\qlib_bin")
MODEL = Path(r"D:\CODE\stockdb\artifacts\alpha158_walkforward\h20_oos_2022_2026")
MASK = Path(
    r"D:\CODE\stockdb\artifacts\csi300_historical_mask"
    r"\monthly_202201_202608\membership_monthly.parquet"
)
INDEX_DATA = Path(
    r"D:\CODE\stockdb\artifacts\market_regime"
    r"\csi300_202001_202608\csi300_daily.parquet"
)
ROOT = Path(r"D:\CODE\stockdb\artifacts\alpha158_csi300_regime_validation\v1")
FOLDS = {
    "2022": ("2022-01-01", "2022-12-31"),
    "2023": ("2023-01-01", "2023-12-31"),
    "2024": ("2024-01-01", "2024-12-31"),
    "2025": ("2025-01-01", "2025-12-31"),
    "2026_partial": ("2026-01-01", "2026-08-07"),
}
RULES = (
    "fixed95",
    "two_ma100",
    "two_ma120",
    "two_ma140",
    "three_ma120",
    "three_ma100",
    "three_ma140",
)


def command(output: Path, start: str, end: str) -> list[str]:
    return [
        str(PYTHON),
        str(BACKTEST),
        "--qlib-dir",
        str(QLIB),
        "--model-run",
        str(MODEL),
        "--universe-mask",
        str(MASK),
        "--universe-id",
        "csi300",
        "--index-data",
        str(INDEX_DATA),
        "--output-root",
        str(output),
        "--start",
        start,
        "--end",
        end,
        "--rules",
        ",".join(RULES),
    ]


def main() -> int:
    ROOT.mkdir(parents=True, exist_ok=True)
    for fold, (start, end) in FOLDS.items():
        output = ROOT / fold
        output.mkdir(parents=True, exist_ok=True)
        expected = [output / f"top10_monthly_drop2_{rule}" / "metrics.json" for rule in RULES]
        if all(path.exists() for path in expected):
            print(f"SKIP {fold}", flush=True)
            continue
        print(f"START {fold}", flush=True)
        with (output / "controller.stdout.log").open("w", encoding="utf-8") as stdout, (
            output / "controller.stderr.log"
        ).open("w", encoding="utf-8") as stderr:
            result = subprocess.run(
                command(output, start, end),
                cwd=BACKTEST.parent,
                stdout=stdout,
                stderr=stderr,
                check=False,
            )
        if result.returncode != 0 or not all(path.exists() for path in expected):
            raise RuntimeError(f"Failed fold {fold}; exit={result.returncode}")
        print(f"DONE {fold}", flush=True)

    rows = []
    for fold in FOLDS:
        for rule in RULES:
            metrics = json.loads(
                (ROOT / fold / f"top10_monthly_drop2_{rule}" / "metrics.json").read_text(
                    encoding="utf-8"
                )
            )
            extended = metrics["extended"]
            rows.append(
                {
                    "fold": fold,
                    "rule": rule,
                    "days": metrics["days"],
                    "total_return": metrics["total_return_after_cost"],
                    "cagr": extended["cagr"],
                    "sharpe": extended["sharpe_ratio"],
                    "max_drawdown": extended["max_drawdown"],
                    "calmar": extended["calmar_ratio"],
                    "annualized_volatility": extended["annualized_volatility"],
                    "average_daily_turnover": metrics["average_daily_turnover_rate"],
                    "total_cost_rate": metrics["total_cost_rate"],
                    "mean_target_exposure": metrics["mean_target_exposure"],
                }
            )
    summary = pd.DataFrame(rows)
    summary.to_csv(ROOT / "fold_summary.csv", index=False)
    (ROOT / "fold_summary.json").write_text(
        summary.to_json(orient="records", force_ascii=False, indent=2), encoding="utf-8"
    )
    print(summary.to_string(index=False), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
