#!/usr/bin/env python3
"""Build pure monthly CSI300 and CSI500 membership for 2022-2026."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import baostock as bs
import numpy as np
import pandas as pd
import pyarrow.dataset as pads


MODEL = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_rank_label_audit\h5_v1\seasoned_model_run"
)
OUTPUT = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_universe_comparison\h5_rank_v1"
    r"\masks_large_mid_202201_202608"
)
FUNCTIONS = {"csi300": bs.query_hs300_stocks, "csi500": bs.query_zz500_stocks}
EXPECTED = {"csi300": 300, "csi500": 500}


def month_dates(model_run: Path, start: str, end: str) -> dict[str, pd.Timestamp]:
    dataset = pads.dataset(model_run / "prediction_parts", format="parquet")
    expression = (
        (pads.field("date") >= int(pd.Timestamp(start).strftime("%Y%m%d")))
        & (pads.field("date") <= int(pd.Timestamp(end).strftime("%Y%m%d")))
    )
    dates = np.unique(dataset.to_table(columns=["date"], filter=expression).column("date").to_numpy())
    frame = pd.DataFrame({"date": pd.to_datetime(dates.astype(str), format="%Y%m%d")})
    frame["month"] = frame["date"].dt.strftime("%Y-%m")
    return frame.groupby("month", sort=True)["date"].min().to_dict()


def fetch(function, date: pd.Timestamp, expected: int) -> list[str]:
    result = function(date=date.strftime("%Y-%m-%d"))
    rows = []
    while result.error_code == "0" and result.next():
        rows.append(result.get_row_data())
    if result.error_code != "0":
        raise RuntimeError(result.error_msg)
    codes = sorted({str(row[result.fields.index("code")]).split(".", 1)[1] for row in rows})
    if len(codes) != expected:
        raise RuntimeError(f"Expected {expected} members, got {len(codes)} on {date.date()}")
    return [f"SH{code}" if code.startswith("6") else f"SZ{code}" for code in codes]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-run", type=Path, default=MODEL)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--start", default="2022-01-01")
    parser.add_argument("--end", default="2026-08-07")
    args = parser.parse_args()
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists: {output}")
    output.mkdir(parents=True)
    dates = month_dates(args.model_run.resolve(), args.start, args.end)
    login = bs.login()
    if login.error_code != "0":
        raise RuntimeError(login.error_msg)
    rows = []
    audit = []
    try:
        for month, date in dates.items():
            record = {"month": month, "snapshot_date": int(date.strftime("%Y%m%d"))}
            memberships = {}
            for universe, function in FUNCTIONS.items():
                members = fetch(function, date, EXPECTED[universe])
                memberships[universe] = set(members)
                record[universe] = len(members)
                rows.extend(
                    {
                        "month": month,
                        "snapshot_date": record["snapshot_date"],
                        "universe": universe,
                        "instrument": member,
                    }
                    for member in members
                )
            if memberships["csi300"] & memberships["csi500"]:
                raise RuntimeError(f"CSI300/CSI500 overlap in {month}")
            audit.append(record)
            print(month, record, flush=True)
    finally:
        bs.logout()
    membership = pd.DataFrame(rows).sort_values(["month", "universe", "instrument"])
    membership.to_parquet(output / "membership_monthly.parquet", index=False, compression="zstd")
    pd.DataFrame(audit).to_csv(output / "audit.csv", index=False)
    manifest = {
        "status": "complete",
        "start": min(dates.values()).strftime("%Y-%m-%d"),
        "end": max(dates.values()).strftime("%Y-%m-%d"),
        "months": len(dates),
        "membership_rows": len(membership),
        "membership_only": True,
        "source": "BaoStock historical-date CSI300/CSI500 constituent queries",
        "resolution": "monthly",
    }
    (output / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
