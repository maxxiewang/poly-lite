#!/usr/bin/env python3
"""Verify that Qlib can read the generated local BIN provider data."""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pandas as pd


SCRIPT_DIR = Path(__file__).resolve().parent


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Read and reconcile local Qlib BIN data")
    parser.add_argument("--qlib-dir", type=Path, default=SCRIPT_DIR / "data" / "qlib_bin")
    parser.add_argument("--clean-dir", type=Path, default=SCRIPT_DIR / "data" / "alpha158_clean")
    parser.add_argument("--symbol", default="SH600028")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    import qlib
    from qlib.config import REG_CN
    from qlib.contrib.data.handler import Alpha158
    from qlib.data import D

    qlib_root = args.qlib_dir.resolve()
    qlib.init(provider_uri=str(qlib_root), region=REG_CN, kernels=1)
    all_symbols = D.list_instruments(D.instruments("all"), as_list=True)
    trainable_symbols = D.list_instruments(D.instruments("trainable"), as_list=True)

    fields = ["$open", "$high", "$low", "$close", "$vwap", "$volume", "$factor", "$paused"]
    sample = D.features(
        [args.symbol], fields, start_time="2026-08-03", end_time="2026-08-07", freq="day"
    )
    source_path = args.clean_dir.resolve() / "daily" / f"{args.symbol.lower()}.parquet"
    source = pd.read_parquet(source_path).set_index("date")
    qlib_close = D.features(
        [args.symbol], ["$close"], start_time=source.index.min(), end_time=source.index.max(), freq="day"
    )
    source_close = source.loc[qlib_close.index.get_level_values("datetime"), "close"].to_numpy()
    max_error = float(np.nanmax(np.abs(qlib_close["$close"].to_numpy() - source_close)))

    expected_all = len(pd.read_parquet(args.clean_dir / "instruments_all.parquet"))
    expected_trainable = len(pd.read_parquet(args.clean_dir / "instruments_trainable.parquet"))
    if len(all_symbols) != expected_all:
        raise AssertionError(f"all universe: expected {expected_all}, got {len(all_symbols)}")
    if len(trainable_symbols) != expected_trainable:
        raise AssertionError(
            f"trainable universe: expected {expected_trainable}, got {len(trainable_symbols)}"
        )
    if sample.empty or sample[fields].isna().all().any():
        raise AssertionError("Qlib sample read returned empty or entirely missing fields")
    if max_error >= 1e-6:
        raise AssertionError(f"close reconciliation error is too large: {max_error}")

    handler = Alpha158(
        instruments=[args.symbol],
        start_time="2025-01-01",
        end_time="2026-08-07",
        fit_start_time="2025-01-01",
        fit_end_time="2025-12-31",
        infer_processors=[],
        learn_processors=[],
    )
    alpha158_features = handler.fetch(col_set="feature")
    if alpha158_features.shape[1] != 158 or alpha158_features.empty:
        raise AssertionError(f"Alpha158 shape is invalid: {alpha158_features.shape}")

    print(f"Qlib {qlib.__version__}")
    print(f"all instruments: {len(all_symbols)}")
    print(f"trainable instruments: {len(trainable_symbols)}")
    print(f"sample shape: {sample.shape}")
    print(f"Alpha158 sample shape: {alpha158_features.shape}")
    print(f"max close absolute error: {max_error:.3g}")
    print("verification: PASS")


if __name__ == "__main__":
    main()
