"""Build a monthly point-in-time CSI300 membership mask for rolling validation."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import baostock as bs
import numpy as np
import pandas as pd
import pyarrow.dataset as pads


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-run", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--start", default="2022-01-01")
    parser.add_argument("--end", default="2026-08-07")
    return parser.parse_args()


def prediction_month_starts(model_run: Path, start: str, end: str) -> dict[str, pd.Timestamp]:
    dataset = pads.dataset(model_run / "prediction_parts", format="parquet")
    start_int = int(pd.Timestamp(start).strftime("%Y%m%d"))
    end_int = int(pd.Timestamp(end).strftime("%Y%m%d"))
    expression = (pads.field("date") >= start_int) & (pads.field("date") <= end_int)
    dates = dataset.to_table(columns=["date"], filter=expression).column("date").to_numpy()
    unique = np.unique(dates)
    if not len(unique):
        raise RuntimeError("No prediction dates in requested range")
    frame = pd.DataFrame(
        {"date": pd.to_datetime(unique.astype(str), format="%Y%m%d")}
    )
    frame["month"] = frame["date"].dt.strftime("%Y-%m")
    return frame.groupby("month", sort=True)["date"].min().to_dict()


def fetch_members(date: pd.Timestamp) -> list[str]:
    result = bs.query_hs300_stocks(date=date.strftime("%Y-%m-%d"))
    rows = []
    while result.error_code == "0" and result.next():
        rows.append(result.get_row_data())
    if result.error_code != "0":
        raise RuntimeError(f"BaoStock query failed for {date.date()}: {result.error_msg}")
    frame = pd.DataFrame(rows, columns=result.fields)
    codes = sorted({str(code).split(".", 1)[1] for code in frame["code"]})
    if len(codes) != 300:
        raise RuntimeError(f"Expected 300 CSI300 members on {date.date()}, got {len(codes)}")
    return [f"SH{code}" if code.startswith(("6", "9")) else f"SZ{code}" for code in codes]


def main() -> int:
    args = parse_args()
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists: {output}")
    output.mkdir(parents=True)
    month_dates = prediction_month_starts(args.model_run.resolve(), args.start, args.end)

    login = bs.login()
    if login.error_code != "0":
        raise RuntimeError(f"BaoStock login failed: {login.error_msg}")
    rows = []
    audit = []
    try:
        for month, date in month_dates.items():
            members = fetch_members(date)
            snapshot_date = int(date.strftime("%Y%m%d"))
            rows.extend(
                {
                    "month": month,
                    "snapshot_date": snapshot_date,
                    "universe": "csi300",
                    "instrument": instrument,
                }
                for instrument in members
            )
            audit.append(
                {"month": month, "snapshot_date": snapshot_date, "csi300": len(members)}
            )
            print(month, snapshot_date, len(members), flush=True)
    finally:
        bs.logout()

    membership = pd.DataFrame(rows).sort_values(["month", "instrument"])
    membership.to_parquet(
        output / "membership_monthly.parquet", compression="zstd", index=False
    )
    pd.DataFrame(audit).to_csv(output / "audit.csv", index=False)
    manifest = {
        "status": "complete",
        "start": min(month_dates.values()).strftime("%Y-%m-%d"),
        "end": max(month_dates.values()).strftime("%Y-%m-%d"),
        "months": len(month_dates),
        "membership_rows": len(membership),
        "source": "BaoStock historical-date CSI300 constituent query",
        "resolution": "monthly; intramonth temporary changes take effect next snapshot",
    }
    (output / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(manifest, ensure_ascii=False, indent=2), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
