from __future__ import annotations

import argparse
import json
from pathlib import Path

import pandas as pd


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Check whether a frozen H5 shadow decision has matured."
    )
    parser.add_argument("--shadow-run", type=Path, required=True)
    parser.add_argument("--qlib-dir", type=Path, required=True)
    parser.add_argument("--horizon", type=int, default=5)
    parser.add_argument("--output", type=Path)
    return parser.parse_args()


def read_calendar(path: Path) -> pd.DatetimeIndex:
    dates = pd.to_datetime(
        [line.strip() for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    )
    return pd.DatetimeIndex(dates).sort_values().unique()


def maturity_status(
    calendar: pd.DatetimeIndex,
    trade_date: pd.Timestamp,
    horizon: int,
) -> dict:
    if horizon <= 0:
        raise ValueError("horizon must be positive")
    trade_date = pd.Timestamp(trade_date).normalize()
    matches = calendar.get_indexer([trade_date])
    if matches[0] < 0:
        raise ValueError(f"trade date is absent from the market calendar: {trade_date.date()}")

    trade_index = int(matches[0])
    available_forward_sessions = len(calendar) - trade_index - 1
    missing_forward_sessions = max(0, horizon - available_forward_sessions)
    mature = missing_forward_sessions == 0
    maturity_date = calendar[trade_index + horizon] if mature else None
    return {
        "status": "ready_for_h5_evaluation" if mature else "pending_market_data",
        "trade_date": trade_date.strftime("%Y-%m-%d"),
        "horizon_trading_days": horizon,
        "latest_calendar_date": calendar[-1].strftime("%Y-%m-%d"),
        "available_forward_sessions": available_forward_sessions,
        "missing_forward_sessions": missing_forward_sessions,
        "maturity_date": maturity_date.strftime("%Y-%m-%d") if mature else None,
    }


def main() -> int:
    args = parse_args()
    summary_path = args.shadow_run / "summary.json"
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    run_trade_dates = {run["trade_date"] for run in summary["runs"]}
    if len(run_trade_dates) != 1:
        raise SystemExit(f"Expected one common trade date, got: {sorted(run_trade_dates)}")

    calendar_path = args.qlib_dir / "calendars" / "day.txt"
    status = maturity_status(
        read_calendar(calendar_path),
        pd.Timestamp(next(iter(run_trade_dates))),
        args.horizon,
    )
    status.update(
        {
            "shadow_run": str(args.shadow_run.resolve()),
            "qlib_dir": str(args.qlib_dir.resolve()),
            "frozen_after": summary["frozen_after"],
            "model_label_id": summary["model_label_id"],
            "interpretation": (
                "Only evaluate this decision after five complete trading sessions; "
                "partial-period returns are not an H5 result."
            ),
        }
    )
    output = args.output or (args.shadow_run / "outcome_status.json")
    output.write_text(json.dumps(status, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(status, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
