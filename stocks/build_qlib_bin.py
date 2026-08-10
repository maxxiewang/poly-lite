#!/usr/bin/env python3
"""Convert cleaned Alpha158 Parquet bars into Qlib's binary provider format.

The converter writes the standard Qlib directory layout directly, without an
intermediate CSV copy.  It keeps both the complete universe (``all``) and the
history-filtered universe (``trainable``).
"""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

import numpy as np
import pandas as pd


SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_INPUT = SCRIPT_DIR / "data" / "alpha158_clean"
DEFAULT_OUTPUT = SCRIPT_DIR / "data" / "qlib_bin"
FEATURE_FIELDS = (
    "open",
    "high",
    "low",
    "close",
    "vwap",
    "volume",
    "factor",
    "change",
    "amount",
    "turnover_rate",
    "paused",
)
CHINEXT_REFORM_DATE = pd.Timestamp("2020-08-24")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Build local Qlib BIN data from cleaned Parquet")
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--limit", type=int, help="Only convert the first N instruments (for debugging)")
    return parser.parse_args()


def load_calendar(input_root: Path) -> pd.DatetimeIndex:
    frame = pd.read_parquet(input_root / "calendar.parquet")
    if "date" not in frame:
        raise ValueError("calendar.parquet is missing the date column")
    dates = pd.DatetimeIndex(pd.to_datetime(frame["date"], errors="raise")).normalize()
    if dates.empty or dates.has_duplicates or not dates.is_monotonic_increasing:
        raise ValueError("calendar must be non-empty, unique, and increasing")
    return dates


def load_universes(input_root: Path) -> tuple[pd.DataFrame, set[str]]:
    all_instruments = pd.read_parquet(input_root / "instruments_all.parquet").copy()
    trainable = pd.read_parquet(input_root / "instruments_trainable.parquet")
    required = {"symbol", "start_date", "end_date"}
    if not required.issubset(all_instruments.columns):
        raise ValueError(f"instruments_all.parquet must contain {sorted(required)}")
    all_instruments["symbol"] = all_instruments["symbol"].str.upper()
    trainable_symbols = set(trainable["symbol"].str.upper())
    unknown = trainable_symbols - set(all_instruments["symbol"])
    if unknown:
        raise ValueError(f"trainable universe contains unknown symbols: {sorted(unknown)[:5]}")
    return all_instruments, trainable_symbols


def write_instrument_file(frame: pd.DataFrame, path: Path) -> None:
    values = frame[["symbol", "start_date", "end_date"]].copy()
    values["start_date"] = pd.to_datetime(values["start_date"]).dt.strftime("%Y-%m-%d")
    values["end_date"] = pd.to_datetime(values["end_date"]).dt.strftime("%Y-%m-%d")
    values.to_csv(path, sep="\t", header=False, index=False)


def write_feature_bin(values: pd.Series, start_index: int, path: Path) -> None:
    array = pd.to_numeric(values, errors="coerce").to_numpy(dtype="<f4", na_value=np.nan)
    payload = np.empty(len(array) + 1, dtype="<f4")
    payload[0] = start_index
    payload[1:] = array
    payload.tofile(path)


def prepare_instrument(
    input_root: Path,
    output_root: Path,
    calendar: pd.DatetimeIndex,
    symbol: str,
) -> dict:
    source = input_root / "daily" / f"{symbol.lower()}.parquet"
    frame = pd.read_parquet(source)
    missing = {"date", *FEATURE_FIELDS} - set(frame.columns)
    if missing:
        raise ValueError(f"{symbol}: missing fields {sorted(missing)}")

    frame["date"] = pd.to_datetime(frame["date"], errors="raise").dt.normalize()
    if frame["date"].duplicated().any():
        raise ValueError(f"{symbol}: duplicate dates")
    frame = frame.sort_values("date").set_index("date")
    start_date, end_date = frame.index.min(), frame.index.max()
    expected = calendar[(calendar >= start_date) & (calendar <= end_date)]
    frame = frame.reindex(expected)
    start_index = int(calendar.get_loc(expected[0]))

    feature_dir = output_root / "features" / symbol.lower()
    feature_dir.mkdir(parents=True, exist_ok=True)
    for field in FEATURE_FIELDS:
        write_feature_bin(frame[field], start_index, feature_dir / f"{field}.day.bin")
    limit_rate = pd.Series(0.095, index=frame.index, dtype="float32")
    if symbol.startswith(("SZ300", "SZ301")):
        limit_rate.loc[frame.index >= CHINEXT_REFORM_DATE] = 0.195
    write_feature_bin(limit_rate, start_index, feature_dir / "limit_rate.day.bin")

    return {
        "symbol": symbol,
        "start_index": start_index,
        "rows": len(frame),
        "start_date": start_date.strftime("%Y-%m-%d"),
        "end_date": end_date.strftime("%Y-%m-%d"),
    }


def validate_bin_layout(output_root: Path, instrument_count: int, calendar_count: int) -> dict:
    bin_files = sorted((output_root / "features").glob("*/*.day.bin"))
    expected_files = instrument_count * (len(FEATURE_FIELDS) + 1)
    if len(bin_files) != expected_files:
        raise ValueError(f"expected {expected_files} BIN files, found {len(bin_files)}")
    invalid_sizes = [str(path) for path in bin_files if path.stat().st_size < 8 or path.stat().st_size % 4]
    if invalid_sizes:
        raise ValueError(f"invalid BIN file sizes: {invalid_sizes[:5]}")
    calendar_lines = (output_root / "calendars" / "day.txt").read_text().splitlines()
    if len(calendar_lines) != calendar_count:
        raise ValueError("written calendar length does not match source calendar")
    return {"bin_files": len(bin_files), "invalid_bin_files": 0}


def main() -> None:
    args = parse_args()
    input_root = args.input.resolve()
    output_root = args.output.resolve()
    staging_root = output_root.with_name(f"{output_root.name}.staging")
    if output_root.exists():
        raise SystemExit(f"Output already exists: {output_root}. Move it aside before rebuilding.")
    if staging_root.exists():
        shutil.rmtree(staging_root)

    calendar = load_calendar(input_root)
    instruments, trainable_symbols = load_universes(input_root)
    if args.limit is not None:
        if args.limit <= 0:
            raise SystemExit("--limit must be positive")
        instruments = instruments.head(args.limit).copy()
        trainable_symbols &= set(instruments["symbol"])

    (staging_root / "calendars").mkdir(parents=True)
    (staging_root / "instruments").mkdir(parents=True)
    (staging_root / "features").mkdir(parents=True)
    pd.Series(calendar.strftime("%Y-%m-%d")).to_csv(
        staging_root / "calendars" / "day.txt", header=False, index=False
    )
    write_instrument_file(instruments, staging_root / "instruments" / "all.txt")
    write_instrument_file(
        instruments[instruments["symbol"].isin(trainable_symbols)],
        staging_root / "instruments" / "trainable.txt",
    )

    records = []
    total = len(instruments)
    for number, symbol in enumerate(instruments["symbol"], start=1):
        records.append(prepare_instrument(input_root, staging_root, calendar, symbol))
        if number == 1 or number % 25 == 0 or number == total:
            print(f"[{number:>3}/{total}] {symbol}", flush=True)

    validation = validate_bin_layout(staging_root, len(instruments), len(calendar))
    summary = {
        "source": str(input_root),
        "output": str(output_root),
        "calendar_days": len(calendar),
        "instruments": len(instruments),
        "trainable_instruments": len(trainable_symbols),
        "fields": list(FEATURE_FIELDS),
        "derived_fields": ["limit_rate"],
        **validation,
    }
    (staging_root / "build_summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    staging_root.replace(output_root)
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
