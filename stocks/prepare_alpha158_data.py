#!/usr/bin/env python3
"""Prepare the local AKShare daily bars for Qlib Alpha158.

The raw download is never modified.  This script caches historical backward-
adjustment factors, aligns every instrument to a shared trading calendar, marks
suspended/missing sessions, computes VWAP, and writes Qlib-style normalized
Parquet files.
"""

from __future__ import annotations

import argparse
import json
import os
import random
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Optional

import numpy as np
import pandas as pd


SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_INPUT = SCRIPT_DIR / "data" / "akshare"
DEFAULT_OUTPUT = SCRIPT_DIR / "data" / "alpha158_clean"
PRICE_COLUMNS = ["open", "high", "low", "close", "vwap"]
NULL_ON_PAUSE = PRICE_COLUMNS + ["volume", "factor", "change", "amount", "turnover_rate"]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Clean AKShare daily bars for Qlib Alpha158")
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--min-history", type=int, default=120)
    parser.add_argument("--delay", type=float, default=0.25)
    parser.add_argument("--retries", type=int, default=3)
    parser.add_argument("--refresh-factors", action="store_true")
    parser.add_argument("--limit", type=int, help="Only process the first N instruments")
    return parser.parse_args()


def write_parquet_atomic(frame: pd.DataFrame, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp.parquet")
    frame.to_parquet(temporary, index=False, compression="zstd")
    temporary.replace(path)


def write_json_atomic(value: dict, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp.json")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(path)


def build_calendar(raw_dir: Path, instruments: list[str]) -> pd.DatetimeIndex:
    dates: set[pd.Timestamp] = set()
    for instrument in instruments:
        frame = pd.read_parquet(raw_dir / f"{instrument}.parquet", columns=["date"])
        dates.update(pd.to_datetime(frame["date"], errors="coerce").dropna().dt.normalize())
    if not dates:
        raise ValueError("No valid dates found in raw daily data")
    return pd.DatetimeIndex(sorted(dates), name="date")


def normalise_factor_frame(frame: pd.DataFrame, source: str) -> pd.DataFrame:
    if not {"date", "hfq_factor"}.issubset(frame.columns):
        raise ValueError(f"factor response has unexpected columns: {list(frame.columns)}")
    result = frame[["date", "hfq_factor"]].copy()
    result["date"] = pd.to_datetime(result["date"], errors="coerce").dt.normalize()
    result["hfq_factor"] = pd.to_numeric(result["hfq_factor"], errors="coerce")
    result = result.dropna().sort_values("date").drop_duplicates("date", keep="last")
    result = result[result["hfq_factor"] > 0]
    if result.empty:
        raise ValueError("factor response contains no positive factors")
    result["factor_source"] = source
    return result.reset_index(drop=True)


def derive_factors_from_hfq(raw: pd.DataFrame, hfq: pd.DataFrame) -> pd.DataFrame:
    renamed = hfq.rename(columns={"日期": "date", "收盘": "hfq_close"}).copy()
    if not {"date", "hfq_close"}.issubset(renamed.columns):
        raise ValueError(f"adjusted history has unexpected columns: {list(hfq.columns)}")
    renamed["date"] = pd.to_datetime(renamed["date"], errors="coerce").dt.normalize()
    renamed["hfq_close"] = pd.to_numeric(renamed["hfq_close"], errors="coerce")
    base = raw[["date", "close"]].copy()
    base["date"] = pd.to_datetime(base["date"]).dt.normalize()
    merged = base.merge(renamed[["date", "hfq_close"]], on="date", how="inner")
    merged["hfq_factor"] = merged["hfq_close"] / merged["close"]
    merged = merged.replace([np.inf, -np.inf], np.nan).dropna(subset=["hfq_factor"])
    merged["hfq_factor"] = merged["hfq_factor"].round(10)
    # A daily derived series is valid, but retaining only changes makes the
    # cached factor table small and equivalent to the corporate-action series.
    changed = merged["hfq_factor"].ne(merged["hfq_factor"].shift())
    return normalise_factor_frame(
        merged.loc[changed, ["date", "hfq_factor"]], "eastmoney_hfq_derived"
    )


def fetch_factors(ak, instrument: str, code: str, raw: pd.DataFrame,
                  retries: int, delay: float) -> pd.DataFrame:
    error: Optional[Exception] = None
    for attempt in range(1, retries + 1):
        try:
            frame = ak.stock_zh_a_daily(symbol=instrument, adjust="hfq-factor")
            return normalise_factor_frame(frame, "sina_hfq_factor")
        except Exception as exc:
            error = exc
            if attempt < retries:
                time.sleep(delay + 2 ** (attempt - 1) + random.random())

    start = pd.Timestamp(raw["date"].min()).strftime("%Y%m%d")
    end = pd.Timestamp(raw["date"].max()).strftime("%Y%m%d")
    for attempt in range(1, retries + 1):
        try:
            hfq = ak.stock_zh_a_hist(
                symbol=code,
                period="daily",
                start_date=start,
                end_date=end,
                adjust="hfq",
                timeout=30,
            )
            return derive_factors_from_hfq(raw, hfq)
        except Exception as exc:
            error = exc
            if attempt < retries:
                time.sleep(delay + 2 ** (attempt - 1) + random.random())
    raise RuntimeError(f"could not obtain adjustment factors: {error}")


def apply_factors(raw: pd.DataFrame, factors: pd.DataFrame) -> pd.DataFrame:
    frame = raw.copy()
    frame["date"] = pd.to_datetime(frame["date"], errors="coerce").dt.normalize()
    frame = frame.dropna(subset=["date"]).sort_values("date").drop_duplicates("date", keep="last")
    factor_values = factors[["date", "hfq_factor"]].copy().sort_values("date")
    frame = pd.merge_asof(frame, factor_values, on="date", direction="backward")
    frame["hfq_factor"] = frame["hfq_factor"].ffill().bfill()
    if frame["hfq_factor"].isna().any() or (frame["hfq_factor"] <= 0).any():
        raise ValueError("factor alignment produced missing or non-positive values")

    numeric = ["open", "high", "low", "close", "volume", "amount", "turnover_rate"]
    for column in numeric:
        if column in frame:
            frame[column] = pd.to_numeric(frame[column], errors="coerce")
    frame["vwap"] = frame["amount"] / frame["volume"]

    adjusted_first_close = (frame["close"] * frame["hfq_factor"]).dropna().iloc[0]
    if not np.isfinite(adjusted_first_close) or adjusted_first_close <= 0:
        raise ValueError("invalid first adjusted close")

    for column in PRICE_COLUMNS:
        frame[column] = frame[column] * frame["hfq_factor"] / adjusted_first_close
    frame["volume"] = frame["volume"] / frame["hfq_factor"] * adjusted_first_close
    frame["factor"] = frame["hfq_factor"] / adjusted_first_close
    frame["change"] = frame["close"].pct_change(fill_method=None)
    return frame


def align_calendar(adjusted: pd.DataFrame, calendar: pd.DatetimeIndex, symbol: str) -> pd.DataFrame:
    start, end = adjusted["date"].min(), adjusted["date"].max()
    target = calendar[(calendar >= start) & (calendar <= end)]
    frame = adjusted.set_index("date").reindex(target)
    frame.index.name = "date"
    frame["symbol"] = symbol.upper()
    paused = frame["close"].isna() | frame["volume"].isna() | (frame["volume"] <= 0)
    frame["paused"] = paused.astype("int8")
    frame.loc[paused, [column for column in NULL_ON_PAUSE if column in frame]] = np.nan
    keep = [
        "symbol", "open", "high", "low", "close", "vwap", "volume", "factor",
        "change", "amount", "turnover_rate", "paused",
    ]
    frame = frame.reset_index()[["date"] + keep]
    float_columns = [column for column in keep if column not in {"symbol", "paused"}]
    for column in float_columns:
        frame[column] = frame[column].astype("float32")
    return frame


def validate_clean(frame: pd.DataFrame, symbol: str) -> list[str]:
    warnings: list[str] = []
    active = frame[frame["paused"] == 0]
    if active.empty:
        raise ValueError(f"{symbol}: no active rows after cleaning")
    if frame["date"].duplicated().any():
        raise ValueError(f"{symbol}: duplicate calendar dates")
    if active[PRICE_COLUMNS + ["volume", "factor"]].isna().any().any():
        raise ValueError(f"{symbol}: active rows contain missing Alpha158 fields")
    if (active[PRICE_COLUMNS + ["volume", "factor"]] <= 0).any().any():
        raise ValueError(f"{symbol}: active rows contain non-positive Alpha158 values")
    if (active["high"] < active[["open", "low", "close"]].max(axis=1)).any():
        raise ValueError(f"{symbol}: invalid adjusted high")
    if (active["low"] > active[["open", "high", "close"]].min(axis=1)).any():
        raise ValueError(f"{symbol}: invalid adjusted low")
    extreme = active["change"].abs() > 0.5
    if extreme.sum() > 0:
        warnings.append(f"{int(extreme.sum())} adjusted daily returns exceed 50%")
    return warnings


def main() -> None:
    args = parse_args()
    if args.min_history <= 0 or args.delay < 0 or args.retries <= 0:
        raise SystemExit("min-history and retries must be positive; delay must be non-negative")
    os.environ["NO_PROXY"] = "*"
    os.environ["no_proxy"] = "*"
    try:
        import akshare as ak
    except ImportError as exc:
        raise SystemExit("Install requirements-akshare.txt before running this script") from exc

    input_root = args.input.resolve()
    output_root = args.output.resolve()
    raw_dir = input_root / "daily"
    universe = pd.read_parquet(input_root / "universe.parquet")
    if args.limit:
        universe = universe.head(args.limit)
    instruments = universe["instrument"].astype(str).tolist()
    calendar = build_calendar(raw_dir, instruments)
    calendar_frame = pd.DataFrame({"date": calendar})
    write_parquet_atomic(calendar_frame, output_root / "calendar.parquet")
    calendar_frame.to_csv(output_root / "calendar.csv", index=False)

    factor_dir = output_root / "factors"
    clean_dir = output_root / "daily"
    records = []
    failures = []
    warnings_by_instrument = {}
    started = time.monotonic()
    print(f"Preparing {len(universe)} instruments on {len(calendar):,} trading dates")

    for index, row in enumerate(universe.itertuples(index=False), 1):
        instrument = str(row.instrument)
        raw = pd.read_parquet(raw_dir / f"{instrument}.parquet")
        factor_path = factor_dir / f"{instrument}.parquet"
        try:
            if factor_path.exists() and not args.refresh_factors:
                factors = pd.read_parquet(factor_path)
                factor_status = "cached"
            else:
                factors = fetch_factors(
                    ak, instrument, str(row.code).zfill(6), raw, args.retries, args.delay
                )
                write_parquet_atomic(factors, factor_path)
                factor_status = str(factors["factor_source"].iloc[-1])
            adjusted = apply_factors(raw, factors)
            clean = align_calendar(adjusted, calendar, instrument)
            warnings = validate_clean(clean, instrument)
            if warnings:
                warnings_by_instrument[instrument] = warnings
            write_parquet_atomic(clean, clean_dir / f"{instrument}.parquet")
            active = clean[clean["paused"] == 0]
            records.append(
                {
                    "symbol": instrument.upper(),
                    "name": row.name,
                    "market": row.market,
                    "start_date": active["date"].min(),
                    "end_date": active["date"].max(),
                    "observations": len(active),
                    "calendar_rows": len(clean),
                    "paused_rows": int(clean["paused"].sum()),
                    "trainable": len(active) >= args.min_history,
                }
            )
            print(
                f"[{index:>3}/{len(universe)}] {instrument}: {len(active):,} active, "
                f"{int(clean['paused'].sum()):,} paused ({factor_status})"
            )
        except Exception as exc:
            failures.append({"instrument": instrument, "error": str(exc)})
            print(f"[{index:>3}/{len(universe)}] {instrument}: FAILED: {exc}", file=sys.stderr)
        time.sleep(args.delay)

    instruments_frame = pd.DataFrame(records).sort_values("symbol").reset_index(drop=True)
    trainable = instruments_frame[instruments_frame["trainable"]].copy()
    write_parquet_atomic(instruments_frame, output_root / "instruments_all.parquet")
    write_parquet_atomic(trainable, output_root / "instruments_trainable.parquet")
    instruments_frame.to_csv(output_root / "instruments_all.csv", index=False)
    trainable.to_csv(output_root / "instruments_trainable.csv", index=False)

    clean_files = list(clean_dir.glob("*.parquet"))
    summary = {
        "created_at": datetime.now().astimezone().isoformat(),
        "input_root": str(input_root),
        "output_root": str(output_root),
        "calendar_start": str(calendar.min().date()),
        "calendar_end": str(calendar.max().date()),
        "calendar_days": len(calendar),
        "requested_instruments": len(universe),
        "clean_instruments": len(instruments_frame),
        "trainable_instruments": len(trainable),
        "minimum_history": args.min_history,
        "active_rows": int(instruments_frame["observations"].sum()) if records else 0,
        "paused_rows": int(instruments_frame["paused_rows"].sum()) if records else 0,
        "clean_parquet_bytes": sum(path.stat().st_size for path in clean_files),
        "warnings": warnings_by_instrument,
        "failures": failures,
        "elapsed_seconds": round(time.monotonic() - started, 2),
        "normalization": {
            "price": "raw_price * backward_adjustment_factor / first_adjusted_close",
            "volume": "raw_volume / backward_adjustment_factor * first_adjusted_close",
            "factor": "backward_adjustment_factor / first_adjusted_close",
            "vwap": "amount / raw_volume, then price-normalized",
            "paused": "missing or non-positive-volume sessions have Alpha158 fields set to NaN",
        },
    }
    write_json_atomic(summary, output_root / "cleaning_summary.json")
    print(
        f"Complete: {len(instruments_frame)}/{len(universe)} instruments, "
        f"{len(trainable)} trainable, {len(failures)} failures"
    )
    if failures:
        raise SystemExit(2)


if __name__ == "__main__":
    main()
