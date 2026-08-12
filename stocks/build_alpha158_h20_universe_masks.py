"""Build monthly point-in-time universe masks for the Alpha158 H20 comparison."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import akshare as ak
import baostock as bs
import duckdb
import numpy as np
import pandas as pd
import pyarrow.dataset as pads

from build_comparison_universes import build_comparison_universes


INDEX_FUNCTIONS = {
    "csi300": bs.query_hs300_stocks,
    "csi500": bs.query_zz500_stocks,
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Build Alpha158 H20 comparison universes")
    parser.add_argument(
        "--model-run",
        type=Path,
        default=Path(r"D:\CODE\stockdb\artifacts\alpha158_walkforward\h20_oos_2022_2026"),
    )
    parser.add_argument(
        "--daily-raw",
        type=Path,
        default=Path(r"D:\CODE\stockdb\export\daily_raw"),
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path(r"D:\CODE\stockdb\artifacts\alpha158_universe_comparison\h20_masks_202504_202608"),
    )
    parser.add_argument("--start", default="2025-04-01")
    parser.add_argument("--end", default="2026-08-07")
    return parser.parse_args()


def normalize_baostock(code: str) -> str:
    _, number = str(code).split(".", 1)
    return number


def normalize_csindex(code: str) -> str:
    number, _ = str(code).upper().split(".", 1)
    return number


def qlib_symbol(code: str) -> str:
    return f"SH{code}" if str(code).startswith(("6", "9")) else f"SZ{code}"


def prediction_dates(model_run: Path, start: str, end: str) -> pd.DatetimeIndex:
    dataset = pads.dataset(model_run / "prediction_parts", format="parquet")
    start_int = int(pd.Timestamp(start).strftime("%Y%m%d"))
    end_int = int(pd.Timestamp(end).strftime("%Y%m%d"))
    expression = (pads.field("date") >= start_int) & (pads.field("date") <= end_int)
    dates = dataset.to_table(columns=["date"], filter=expression).column("date").to_numpy()
    unique = np.unique(dates)
    if not len(unique):
        raise RuntimeError("No H20 prediction dates in requested comparison period")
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
    # The archive's 2026-07/08 snapshots lag the June-2026 regular rebalance.
    # The current official file is valid after that rebalance and has no overlap
    # with the same-date CSI300/CSI500 snapshots.
    if month >= "2026-07":
        frame = ak.index_stock_cons_csindex("000852")
        return {str(code).zfill(6) for code in frame.iloc[:, 4]}
    year, number = month.split("-")
    url = (
        f"https://yfiua.github.io/index-constituents/{year}/{number}/"
        "constituents-csi1000.csv"
    )
    frame = pd.read_csv(url)
    return {normalize_csindex(code) for code in frame["Symbol"]}


def load_monthly_snapshots(
    daily_raw: Path, month_dates: dict[str, pd.Timestamp]
) -> dict[int, pd.DataFrame]:
    requested = sorted(int(date.strftime("%Y%m%d")) for date in month_dates.values())
    window_start = (min(month_dates.values()) - pd.Timedelta(days=380)).strftime("%Y%m%d")
    parquet_glob = (daily_raw / "year=*" / "*.parquet").as_posix()
    date_list = ",".join(str(value) for value in requested)
    con = duckdb.connect()
    con.execute("SET threads=2")
    con.execute("SET memory_limit='2GB'")
    query = f"""
        WITH rolling AS (
            SELECT
                date,
                code,
                float_mv,
                amount,
                volume,
                is_st,
                avg(amount) OVER (
                    PARTITION BY code ORDER BY date ROWS BETWEEN 243 PRECEDING AND CURRENT ROW
                ) AS amount_244_mean,
                count(amount) OVER (
                    PARTITION BY code ORDER BY date ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
                ) AS listing_trading_days
            FROM read_parquet('{parquet_glob}', hive_partitioning=true)
            WHERE date >= {window_start} AND date <= {max(requested)}
        )
        SELECT * FROM rolling WHERE date IN ({date_list})
        ORDER BY date, code
    """
    frame = con.execute(query).fetchdf()
    con.close()
    return {int(date): group.copy() for date, group in frame.groupby("date", sort=True)}


def main() -> int:
    args = parse_args()
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists: {output}")
    output.mkdir(parents=True)

    dates = prediction_dates(args.model_run.resolve(), args.start, args.end)
    month_dates = first_dates_by_month(dates)
    snapshots = load_monthly_snapshots(args.daily_raw.resolve(), month_dates)

    login = bs.login()
    if login.error_code != "0":
        raise RuntimeError(f"BaoStock login failed: {login.error_msg}")
    rows = []
    audit = []
    try:
        for month, date in month_dates.items():
            memberships = {
                name: fetch_baostock_membership(function, date)
                for name, function in INDEX_FUNCTIONS.items()
            }
            memberships["csi1000"] = fetch_csi1000_membership(month)
            counts = {name: len(values) for name, values in memberships.items()}
            if counts != {"csi300": 300, "csi500": 500, "csi1000": 1000}:
                raise RuntimeError(f"Unexpected constituent counts for {month}: {counts}")
            if (
                memberships["csi300"] & memberships["csi500"]
                or memberships["csi300"] & memberships["csi1000"]
                or memberships["csi500"] & memberships["csi1000"]
            ):
                raise RuntimeError(f"Index memberships overlap in {month}")

            date_int = int(date.strftime("%Y%m%d"))
            snapshot = snapshots.get(date_int)
            if snapshot is None:
                raise RuntimeError(f"Missing StockDB snapshot for {date.date()}")
            snapshot = snapshot.rename(columns={"volume": "raw_volume"})
            snapshot["paused"] = snapshot["raw_volume"].fillna(0) <= 0
            built = build_comparison_universes(snapshot, memberships)
            for universe, instruments in built.items():
                rows.extend(
                    {
                        "month": month,
                        "snapshot_date": date_int,
                        "universe": universe,
                        "instrument": qlib_symbol(item),
                    }
                    for item in instruments
                )
            audit.append(
                {
                    "month": month,
                    "snapshot_date": date_int,
                    **{name: len(values) for name, values in built.items()},
                }
            )
            print(month, audit[-1], flush=True)
    finally:
        bs.logout()

    membership = pd.DataFrame(rows).sort_values(["month", "universe", "instrument"])
    membership.to_parquet(output / "membership_monthly.parquet", compression="zstd", index=False)
    pd.DataFrame(audit).to_csv(output / "audit.csv", index=False)
    manifest = {
        "status": "complete",
        "start": dates.min().strftime("%Y-%m-%d"),
        "end": dates.max().strftime("%Y-%m-%d"),
        "months": len(month_dates),
        "membership_rows": len(membership),
        "sources": {
            "csi300_csi500": "BaoStock historical date query",
            "csi1000": "monthly archived CSI official snapshots; official current file for 2026-07/08",
            "other_smallcap_and_chinext": "StockDB daily raw Parquet",
        },
        "resolution": "monthly; temporary intramonth index changes take effect next snapshot",
    }
    (output / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(manifest, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
