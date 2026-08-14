#!/usr/bin/env python3
"""Build pure point-in-time monthly index membership for the H5 rank test.

Daily tradability, the 120-session seasoning rule, ST/delisting exclusions, and
the existence of a prediction are deliberately left to the frozen H5 model run
and the backtester.  This file changes only index membership.
"""

from __future__ import annotations

import argparse
import json
from collections.abc import Mapping, Set
from pathlib import Path

import akshare as ak
import baostock as bs
import numpy as np
import pandas as pd
import pyarrow.dataset as pads


DEFAULT_MODEL_RUN = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_rank_label_audit\h5_v1\seasoned_model_run"
)
DEFAULT_OUTPUT = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_universe_comparison\h5_rank_v1\masks_common"
)
INDEX_FUNCTIONS = {
    "csi300": bs.query_hs300_stocks,
    "csi500": bs.query_zz500_stocks,
}
EXPECTED_COUNTS = {"csi300": 300, "csi500": 500, "csi1000": 1000}


def normalize_baostock(code: str) -> str:
    _, number = str(code).split(".", 1)
    return number.zfill(6)


def normalize_csindex(code: str) -> str:
    number = str(code).upper().split(".", 1)[0]
    return number.zfill(6)


def qlib_symbol(code: str) -> str:
    code = str(code).zfill(6)
    return f"SH{code}" if code.startswith("6") else f"SZ{code}"


def prediction_dates(model_run: Path, start: str, end: str) -> pd.DatetimeIndex:
    dataset = pads.dataset(model_run / "prediction_parts", format="parquet")
    start_int = int(pd.Timestamp(start).strftime("%Y%m%d"))
    end_int = int(pd.Timestamp(end).strftime("%Y%m%d"))
    expression = (pads.field("date") >= start_int) & (pads.field("date") <= end_int)
    dates = dataset.to_table(columns=["date"], filter=expression).column("date").to_numpy()
    unique = np.unique(dates)
    if not len(unique):
        raise RuntimeError("No H5 prediction dates in requested comparison period")
    return pd.DatetimeIndex(pd.to_datetime(unique.astype(str), format="%Y%m%d"))


def first_dates_by_month(dates: pd.DatetimeIndex) -> dict[str, pd.Timestamp]:
    frame = pd.DataFrame({"date": dates})
    frame["month"] = frame["date"].dt.strftime("%Y-%m")
    return frame.groupby("month", sort=True)["date"].min().to_dict()


def fetch_baostock_membership(function, date: pd.Timestamp) -> set[str]:
    result = function(date=date.strftime("%Y-%m-%d"))
    rows = []
    while result.error_code == "0" and result.next():
        rows.append(result.get_row_data())
    if result.error_code != "0":
        raise RuntimeError(f"BaoStock constituent query failed: {result.error_msg}")
    frame = pd.DataFrame(rows, columns=result.fields)
    return {normalize_baostock(code) for code in frame["code"]}


def fetch_csi1000_membership(month: str) -> set[str]:
    # The public archive begins in 2025-04.  From 2026-07 onward the June
    # rebalance is represented by the current official CSI constituent file.
    if month >= "2026-07":
        frame = ak.index_stock_cons_csindex("000852")
        return {str(code).zfill(6) for code in frame["成分券代码"]}
    year, number = month.split("-")
    url = (
        f"https://yfiua.github.io/index-constituents/{year}/{number}/"
        "constituents-csi1000.csv"
    )
    frame = pd.read_csv(url)
    return {normalize_csindex(code) for code in frame["Symbol"]}


def validate_memberships(memberships: Mapping[str, Set[str]]) -> dict[str, int]:
    counts = {name: len(memberships[name]) for name in EXPECTED_COUNTS}
    if counts != EXPECTED_COUNTS:
        raise ValueError(f"Unexpected constituent counts: {counts}")
    names = tuple(EXPECTED_COUNTS)
    for left_index, left in enumerate(names):
        for right in names[left_index + 1 :]:
            overlap = memberships[left] & memberships[right]
            if overlap:
                raise ValueError(f"Index memberships overlap: {left}/{right}={len(overlap)}")
    return counts


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-run", type=Path, default=DEFAULT_MODEL_RUN)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--start", default="2025-04-01")
    parser.add_argument("--end", default="2026-08-07")
    args = parser.parse_args()
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists: {output}")
    output.mkdir(parents=True)

    dates = prediction_dates(args.model_run.resolve(), args.start, args.end)
    month_dates = first_dates_by_month(dates)
    login = bs.login()
    if login.error_code != "0":
        raise RuntimeError(f"BaoStock login failed: {login.error_msg}")
    rows: list[dict] = []
    audit: list[dict] = []
    try:
        for month, date in month_dates.items():
            memberships = {
                name: fetch_baostock_membership(function, date)
                for name, function in INDEX_FUNCTIONS.items()
            }
            memberships["csi1000"] = fetch_csi1000_membership(month)
            counts = validate_memberships(memberships)
            for universe, codes in memberships.items():
                rows.extend(
                    {
                        "month": month,
                        "snapshot_date": int(date.strftime("%Y%m%d")),
                        "universe": universe,
                        "instrument": qlib_symbol(code),
                    }
                    for code in sorted(codes)
                )
            audit.append({"month": month, "snapshot_date": int(date.strftime("%Y%m%d")), **counts})
            print(month, counts, flush=True)
    finally:
        bs.logout()

    membership = pd.DataFrame(rows).sort_values(
        ["month", "universe", "instrument"], kind="stable"
    )
    membership.to_parquet(output / "membership_monthly.parquet", index=False, compression="zstd")
    pd.DataFrame(audit).to_csv(output / "audit.csv", index=False)
    manifest = {
        "status": "complete",
        "start": dates.min().strftime("%Y-%m-%d"),
        "end": dates.max().strftime("%Y-%m-%d"),
        "months": len(month_dates),
        "membership_rows": len(membership),
        "membership_only": True,
        "daily_eligibility_source": "frozen seasoned H5 predictions plus strict non-ST backtester",
        "sources": {
            "csi300_csi500": "BaoStock historical-date constituent query",
            "csi1000_2025_04_to_2026_06": "monthly archive of CSI official constituent files",
            "csi1000_2026_07_to_2026_08": "current official CSI file after June-2026 rebalance",
        },
        "resolution": "monthly; intramonth temporary adjustments take effect at next snapshot",
    }
    (output / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(manifest, ensure_ascii=False, indent=2), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
