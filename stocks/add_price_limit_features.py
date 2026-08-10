#!/usr/bin/env python3
"""Add board- and date-aware price-limit rates to an existing Qlib BIN dataset."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd


SCRIPT_DIR = Path(__file__).resolve().parent
CHINEXT_REFORM_DATE = pd.Timestamp("2020-08-24")
MAIN_BOARD_THRESHOLD = 0.095
CHINEXT_THRESHOLD = 0.195


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Add Qlib dynamic daily limit-rate features")
    parser.add_argument("--qlib-dir", type=Path, default=SCRIPT_DIR / "data" / "qlib_bin")
    return parser.parse_args()


def is_chinext(symbol: str) -> bool:
    symbol = symbol.upper()
    return symbol.startswith("SZ300") or symbol.startswith("SZ301")


def make_limit_rate(symbol: str, dates: pd.DatetimeIndex) -> np.ndarray:
    values = np.full(len(dates), MAIN_BOARD_THRESHOLD, dtype="<f4")
    if is_chinext(symbol):
        values[dates >= CHINEXT_REFORM_DATE] = CHINEXT_THRESHOLD
    return values


def main() -> None:
    args = parse_args()
    root = args.qlib_dir.resolve()
    calendar = pd.DatetimeIndex(
        pd.to_datetime((root / "calendars" / "day.txt").read_text().splitlines())
    )
    feature_dirs = sorted(path for path in (root / "features").iterdir() if path.is_dir())
    chinext_symbols = 0
    chinext_20pct_rows = 0
    for number, directory in enumerate(feature_dirs, start=1):
        close_payload = np.fromfile(directory / "close.day.bin", dtype="<f4")
        if len(close_payload) < 2:
            raise ValueError(f"invalid close BIN: {directory}")
        start_index = int(close_payload[0])
        dates = calendar[start_index : start_index + len(close_payload) - 1]
        rates = make_limit_rate(directory.name, dates)
        payload = np.concatenate((np.array([start_index], dtype="<f4"), rates))
        payload.tofile(directory / "limit_rate.day.bin")
        if is_chinext(directory.name):
            chinext_symbols += 1
            chinext_20pct_rows += int((rates == CHINEXT_THRESHOLD).sum())
        if number % 100 == 0 or number == len(feature_dirs):
            print(f"[{number}/{len(feature_dirs)}]", flush=True)

    summary = {
        "instruments": len(feature_dirs),
        "chinext_instruments": chinext_symbols,
        "chinext_reform_date": CHINEXT_REFORM_DATE.strftime("%Y-%m-%d"),
        "main_board_threshold": MAIN_BOARD_THRESHOLD,
        "chinext_threshold": CHINEXT_THRESHOLD,
        "chinext_20pct_rows": chinext_20pct_rows,
        "field": "limit_rate",
        "historical_st_and_ipo_exceptions_included": False,
    }
    (root / "price_limit_rules.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
