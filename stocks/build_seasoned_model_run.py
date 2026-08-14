#!/usr/bin/env python3
"""Filter a walk-forward model run by a point-in-time seasoning date.

Prediction parts are processed one at a time so the full prediction history is
never materialized in memory.  Model metadata is hard-linked when possible.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
from pathlib import Path

import pandas as pd


def link_or_copy(source: Path, target: Path) -> None:
    try:
        os.link(source, target)
    except OSError:
        shutil.copy2(source, target)


def filter_prediction_part(source: Path, target: Path, seasoning: pd.Series) -> dict[str, int]:
    frame = pd.read_parquet(source)
    required = {"date", "symbol", "score", "label"}
    missing = required.difference(frame.columns)
    if missing:
        raise ValueError(f"{source} is missing columns: {sorted(missing)}")
    if frame.duplicated(["date", "symbol"]).any():
        raise ValueError(f"{source} contains duplicate date/symbol rows")

    seasoned_date = frame["symbol"].map(seasoning)
    missing_symbol = seasoned_date.isna()
    keep = ~missing_symbol & frame["date"].ge(seasoned_date)
    filtered = frame.loc[keep].copy()
    filtered.to_parquet(target, index=False, compression="zstd")
    return {
        "source_rows": int(len(frame)),
        "filtered_rows": int(len(filtered)),
        "removed_pre_seasoning_rows": int((~missing_symbol & ~keep).sum()),
        "removed_missing_symbol_rows": int(missing_symbol.sum()),
    }


def build_seasoned_run(model_run: Path, seasoning_path: Path, output: Path) -> dict:
    if output.exists():
        raise FileExistsError(f"Output already exists: {output}")
    prediction_root = model_run / "prediction_parts"
    parts = sorted(prediction_root.glob("*.parquet"))
    if not parts:
        raise FileNotFoundError(f"No prediction parts found under {prediction_root}")

    seasoning_frame = pd.read_parquet(
        seasoning_path, columns=["symbol", "seasoned_date"]
    )
    if seasoning_frame["symbol"].duplicated().any():
        raise ValueError("Seasoning table contains duplicate symbols")
    seasoning_frame["seasoned_date"] = pd.to_datetime(
        seasoning_frame["seasoned_date"]
    ).dt.strftime("%Y%m%d").astype("int32")
    seasoning = seasoning_frame.set_index("symbol")["seasoned_date"]

    output.mkdir(parents=True)
    output_predictions = output / "prediction_parts"
    output_predictions.mkdir()
    for name in ("config.json", "metrics.json"):
        source = model_run / name
        if not source.exists():
            raise FileNotFoundError(f"Required model metadata does not exist: {source}")
        link_or_copy(source, output / name)

    part_audits = []
    for source in parts:
        result = filter_prediction_part(
            source, output_predictions / source.name, seasoning
        )
        part_audits.append({"part": source.name, **result})

    audit = {
        "status": "complete",
        "source_model_run": str(model_run.resolve()),
        "seasoning_table": str(seasoning_path.resolve()),
        "point_in_time_minimum_observations": 120,
        "processing": "one prediction part at a time",
        "source_prediction_rows": sum(item["source_rows"] for item in part_audits),
        "filtered_prediction_rows": sum(item["filtered_rows"] for item in part_audits),
        "removed_pre_seasoning_rows": sum(
            item["removed_pre_seasoning_rows"] for item in part_audits
        ),
        "removed_missing_symbol_rows": sum(
            item["removed_missing_symbol_rows"] for item in part_audits
        ),
        "parts": part_audits,
    }
    (output / "seasoning_audit.json").write_text(
        json.dumps(audit, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return audit


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-run", type=Path, required=True)
    parser.add_argument("--seasoning", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    audit = build_seasoned_run(
        args.model_run.resolve(), args.seasoning.resolve(), args.output.resolve()
    )
    print(json.dumps(audit, ensure_ascii=False, indent=2), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
