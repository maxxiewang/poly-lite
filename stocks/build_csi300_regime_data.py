"""Fetch one CSI300 daily index series for point-in-time exposure signals."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import baostock as bs
import pandas as pd


FIELDS = "date,open,high,low,close,volume,amount"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--start", default="2020-01-01")
    parser.add_argument("--end", default="2026-08-07")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists: {output}")
    output.mkdir(parents=True)

    login = bs.login()
    if login.error_code != "0":
        raise RuntimeError(f"BaoStock login failed: {login.error_msg}")
    try:
        result = bs.query_history_k_data_plus(
            "sh.000300",
            FIELDS,
            start_date=args.start,
            end_date=args.end,
            frequency="d",
            adjustflag="3",
        )
        rows = []
        while result.error_code == "0" and result.next():
            rows.append(result.get_row_data())
        if result.error_code != "0":
            raise RuntimeError(f"BaoStock index query failed: {result.error_msg}")
    finally:
        bs.logout()

    frame = pd.DataFrame(rows, columns=FIELDS.split(","))
    frame["date"] = pd.to_datetime(frame["date"])
    for column in FIELDS.split(",")[1:]:
        frame[column] = pd.to_numeric(frame[column], errors="coerce")
    frame = frame.dropna(subset=["close"]).drop_duplicates("date").sort_values("date")
    if frame.empty or frame.date.min() > pd.Timestamp(args.start) + pd.Timedelta(days=10):
        raise RuntimeError("CSI300 index result is empty or starts unexpectedly late")
    frame.to_parquet(output / "csi300_daily.parquet", compression="zstd", index=False)
    frame.to_csv(output / "csi300_daily.csv", index=False)
    manifest = {
        "status": "complete",
        "instrument": "CSI300 / sh.000300",
        "source": "BaoStock daily index history",
        "rows": len(frame),
        "start": frame.date.min().strftime("%Y-%m-%d"),
        "end": frame.date.max().strftime("%Y-%m-%d"),
        "adjustment": "not applicable to price index; BaoStock adjustflag=3",
    }
    (output / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(manifest, ensure_ascii=False, indent=2), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
