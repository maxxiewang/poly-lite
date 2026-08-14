"""Run the four remaining H20 universe backtests serially and summarize all five."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pandas as pd


PYTHON = Path(r"D:\CODE\stockdb\.venv\Scripts\python.exe")
BACKTEST = Path(__file__).resolve().parent / "scripts" / "backtest_alpha158_topk.py"
QLIB = Path(r"D:\CODE\stockdb\export\qlib_bin")
MODEL = Path(r"D:\CODE\stockdb\artifacts\alpha158_walkforward\h20_oos_2022_2026")
MASK = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_universe_comparison"
    r"\h20_masks_202504_202608\membership_monthly.parquet"
)
ROOT = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_universe_comparison\h20_202504_202608"
)
UNIVERSES = (
    "csi300",
    "csi500",
    "csi1000",
    "other_smallcap_1000",
    "chinext_ex_300_500_1000",
)


def command(universe: str) -> list[str]:
    return [
        str(PYTHON),
        str(BACKTEST),
        "--qlib-dir",
        str(QLIB),
        "--model-run",
        str(MODEL),
        "--output",
        str(ROOT / universe),
        "--start",
        "2025-04-01",
        "--end",
        "2026-08-07",
        "--topk",
        "10",
        "--n-drop",
        "2",
        "--hold-thresh",
        "20",
        "--rebalance-weeks",
        "1",
        "--deal-price",
        "open",
        "--universe-mask",
        str(MASK),
        "--universe-id",
        universe,
        "--allow-protocol-deviation",
    ]


def main() -> int:
    ROOT.mkdir(parents=True, exist_ok=True)
    for universe in UNIVERSES:
        output = ROOT / universe
        metrics = output / "metrics.json"
        if metrics.exists():
            print(f"SKIP {universe}: complete", flush=True)
            continue
        if output.exists():
            if any(output.iterdir()):
                raise RuntimeError(f"Refusing non-empty incomplete output: {output}")
            output.rmdir()
        print(f"START {universe}", flush=True)
        with (ROOT / f"{universe}.stdout.log").open("w", encoding="utf-8") as stdout, (
            ROOT / f"{universe}.stderr.log"
        ).open("w", encoding="utf-8") as stderr:
            result = subprocess.run(
                command(universe),
                cwd=BACKTEST.parent,
                stdout=stdout,
                stderr=stderr,
                check=False,
            )
        if result.returncode != 0 or not metrics.exists():
            raise RuntimeError(f"Backtest failed for {universe}; exit={result.returncode}")
        print(f"DONE {universe}", flush=True)

    rows = []
    for universe in UNIVERSES:
        metrics = json.loads((ROOT / universe / "metrics.json").read_text(encoding="utf-8"))
        extended = metrics["extended"]
        rows.append(
            {
                "universe": universe,
                "days": metrics["days"],
                "total_return_after_cost": metrics["total_return_after_cost"],
                "cagr": extended["cagr"],
                "sharpe_ratio": extended["sharpe_ratio"],
                "max_drawdown": extended["max_drawdown"],
                "calmar_ratio": extended["calmar_ratio"],
                "annualized_volatility": extended["annualized_volatility"],
                "average_daily_turnover_rate": metrics["average_daily_turnover_rate"],
                "total_cost_rate": metrics["total_cost_rate"],
                "signal_symbols": metrics["signal_symbols"],
            }
        )
    summary = pd.DataFrame(rows).sort_values("sharpe_ratio", ascending=False)
    summary.to_csv(ROOT / "summary.csv", index=False)
    (ROOT / "summary.json").write_text(
        json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(summary.to_string(index=False), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
