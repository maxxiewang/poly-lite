#!/usr/bin/env python3
"""Build a hard-linked Qlib overlay that preserves ST prices for valuation and exits.

The model universe continues to exclude ST observations because its prediction store
contains no ST signals.  This overlay only restores market fields so an already-held
stock can be marked to market and sold after it becomes ST.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow.dataset as pads


DEFAULT_SOURCE = Path(r"D:\CODE\stockdb\export\qlib_bin")
DEFAULT_RAW = Path(r"D:\CODE\stockdb\export\daily_raw")
DEFAULT_METADATA = Path(r"D:\CODE\stockdb\export\metadata")
DEFAULT_OUTPUT = Path(r"D:\CODE\stockdb\artifacts\alpha158_rank_label_audit\qlib_st_exit_overlay")
FIELDS = ("open", "high", "low", "close", "vwap", "volume", "factor", "change", "amount")
MODIFIED_FIELDS = FIELDS + ("limit_rate", "paused")


def symbol(code: str) -> str:
    if code.startswith("6"):
        return f"SH{code}"
    if code.startswith(("0", "3")):
        return f"SZ{code}"
    if code.startswith("9"):
        return f"BJ{code}"
    raise ValueError(code)


def read_bin(path: Path) -> tuple[int, np.ndarray]:
    payload = np.fromfile(path, dtype="<f4")
    return int(payload[0]), payload[1:].copy()


def write_bin(path: Path, start: int, values: np.ndarray) -> None:
    payload = np.empty(len(values) + 1, dtype="<f4")
    payload[0] = start
    payload[1:] = values
    payload.tofile(path)


def factor_for_dates(events: pd.DataFrame, dates: np.ndarray) -> np.ndarray:
    result = np.ones(len(dates), dtype="float64")
    if events.empty:
        return result
    event_dates = events["date"].to_numpy(dtype="int64")
    event_values = events["hfq_factor"].to_numpy(dtype="float64")
    positions = np.searchsorted(event_dates, dates, side="right") - 1
    valid = positions >= 0
    result[valid] = event_values[positions[valid]]
    return result


def discover_forbidden_codes(dataset: pads.Dataset) -> list[str]:
    codes: set[str] = set()
    scanner = dataset.scanner(columns=["code", "name", "is_st"], batch_size=65_536)
    for batch in scanner.to_batches():
        frame = batch.to_pandas()
        forbidden = frame["is_st"].fillna(False) | frame["name"].astype(
            "string"
        ).str.upper().str.contains("ST", regex=False, na=False)
        codes.update(frame.loc[forbidden, "code"].astype(str).str.zfill(6))
    return sorted(codes)


def active_market_mask(frame: pd.DataFrame, normalized: dict[str, np.ndarray]) -> np.ndarray:
    """Return rows with real trading activity, not merely a carried close."""
    volume = frame["volume"].to_numpy(dtype="float64")
    return (
        np.isfinite(volume)
        & (volume > 0)
        & np.isfinite(normalized["open"])
        & np.isfinite(normalized["high"])
        & np.isfinite(normalized["low"])
        & np.isfinite(normalized["close"])
        & (normalized["open"] > 0)
        & (normalized["high"] > 0)
        & (normalized["low"] > 0)
        & (normalized["close"] > 0)
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--raw", type=Path, default=DEFAULT_RAW)
    parser.add_argument("--metadata", type=Path, default=DEFAULT_METADATA)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--codes", nargs="+")
    args = parser.parse_args()
    source, output = args.source.resolve(), args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists: {output}")

    output.mkdir(parents=True)
    raw_dataset = pads.dataset(args.raw.resolve(), format="parquet", partitioning="hive")
    if args.codes:
        codes = [str(code).zfill(6) for code in args.codes]
    else:
        codes = discover_forbidden_codes(raw_dataset)
    for directory in ("calendars", "instruments"):
        shutil.copytree(source / directory, output / directory, copy_function=os.link)
    (output / "features").mkdir()
    affected = {symbol(code).lower() for code in codes}
    for instrument in (source / "features").iterdir():
        target = output / "features" / instrument.name
        target.mkdir()
        for path in instrument.iterdir():
            if instrument.name in affected and path.stem.split(".")[0] in MODIFIED_FIELDS:
                continue
            os.link(path, target / path.name)

    raw = raw_dataset.to_table(
        filter=pads.field("code").isin(codes)
    ).to_pandas()
    raw["code"] = raw["code"].astype(str).str.zfill(6)
    factors = pd.read_parquet(args.metadata.resolve() / "adjustment_factors.parquet")
    factors["code"] = factors["code"].astype(str).str.zfill(6)
    instrument_summary = pd.read_parquet(source / "instrument_summary.parquet")
    summary = []
    for code in codes:
        frame = raw[raw["code"] == code].sort_values("date", kind="stable").copy()
        if frame.empty:
            raise RuntimeError(f"No raw rows for {code}")
        target = output / "features" / symbol(code).lower()
        start, template_close = read_bin(source / "features" / symbol(code).lower() / "close.day.bin")
        expected_dates = np.asarray(
            [int(value.replace("-", "")) for value in (source / "calendars" / "day.txt").read_text().splitlines()[start : start + len(template_close)]],
            dtype="int64",
        )
        date_to_offset = {int(value): index for index, value in enumerate(expected_dates)}
        frame = frame[frame["date"].isin(date_to_offset)].copy()
        dates = frame["date"].to_numpy(dtype="int64")
        offsets = np.asarray([date_to_offset[int(value)] for value in dates], dtype="int64")
        hfq = factor_for_dates(
            factors[factors["code"] == code].sort_values("date", kind="stable"), dates
        )
        adjusted_first_close = float(
            instrument_summary.loc[instrument_summary["symbol"] == symbol(code), "adjusted_first_close"].iloc[0]
        )
        normalized: dict[str, np.ndarray] = {}
        for field in ("open", "high", "low", "close"):
            normalized[field] = frame[field].to_numpy(dtype="float64") * hfq / adjusted_first_close
        raw_volume = frame["volume"].to_numpy(dtype="float64")
        raw_amount = frame["amount"].to_numpy(dtype="float64")
        normalized["vwap"] = raw_amount / raw_volume * hfq / adjusted_first_close
        normalized["volume"] = raw_volume / hfq * adjusted_first_close
        normalized["factor"] = hfq / adjusted_first_close
        normalized["change"] = pd.Series(normalized["close"]).pct_change(fill_method=None).to_numpy()
        normalized["amount"] = raw_amount
        market_active = active_market_mask(frame, normalized)

        restored = 0
        for field in FIELDS:
            bin_start, values = read_bin(source / "features" / symbol(code).lower() / f"{field}.day.bin")
            if bin_start != start or len(values) != len(template_close):
                raise RuntimeError(f"BIN layout mismatch for {code} {field}")
            source_values = normalized[field]
            valid = market_active & np.isfinite(source_values)
            before_missing = ~np.isfinite(values[offsets[valid]])
            restored += int(before_missing.sum()) if field == "close" else 0
            values[offsets[valid]] = source_values[valid].astype("float32")
            write_bin(target / f"{field}.day.bin", start, values)
        limit_start, limit_values = read_bin(
            source / "features" / symbol(code).lower() / "limit_rate.day.bin"
        )
        if limit_start != start or len(limit_values) != len(template_close):
            raise RuntimeError(f"BIN layout mismatch for {code} limit_rate")
        is_st = frame["is_st"].fillna(False).to_numpy(dtype="bool") | frame["name"].astype(
            "string"
        ).str.upper().str.contains("ST", regex=False, na=False).to_numpy()
        qlib_symbol = symbol(code)
        st_rate = 0.295 if qlib_symbol.startswith("BJ") else (
            0.195 if qlib_symbol.startswith(("SH688", "SZ300", "SZ301")) else 0.045
        )
        limit_values[offsets[is_st]] = np.float32(st_rate)
        write_bin(target / "limit_rate.day.bin", start, limit_values)
        paused_start, paused_values = read_bin(
            source / "features" / symbol(code).lower() / "paused.day.bin"
        )
        if paused_start != start or len(paused_values) != len(template_close):
            raise RuntimeError(f"BIN layout mismatch for {code} paused")
        paused_values[offsets[is_st]] = np.float32(1.0)
        write_bin(target / "paused.day.bin", start, paused_values)
        summary.append({"code": code, "symbol": symbol(code), "restored_close_rows": restored})

    os.link(source / "instrument_summary.parquet", output / "instrument_summary.parquet")
    build_summary = {
        "source": str(source),
        "purpose": "restore ST market prices for mark-to-market and sell execution only",
        "affected": summary,
        "hardlinked_unaffected_files": True,
    }
    (output / "overlay_summary.json").write_text(
        json.dumps(build_summary, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(build_summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
