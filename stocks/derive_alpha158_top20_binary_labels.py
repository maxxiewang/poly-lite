#!/usr/bin/env python3
"""Derive a binary H5 top-20% label store without copying Alpha158 features."""

from __future__ import annotations

import argparse
import json
import os
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd

from derive_alpha158_market_excess_labels import atomic_json, atomic_npy, build_label_stats


DEFAULT_SOURCE = Path(
    r"D:\CODE\stockdb\feature_store\alpha158_h5_cross_sectional_percentile_rank_no_st"
)
DEFAULT_OUTPUT = Path(
    r"D:\CODE\stockdb\feature_store\alpha158_h5_cross_sectional_top20_binary_no_st"
)
DEFAULT_THRESHOLD = 0.8


def top_quantile_binary(ranks: np.ndarray, threshold: float = DEFAULT_THRESHOLD) -> np.ndarray:
    """Map finite percentile ranks at or above threshold to one and the rest to zero."""
    if not 0.0 < threshold < 1.0:
        raise ValueError("threshold must be in (0, 1)")
    values = np.asarray(ranks)
    result = np.full(len(values), np.nan, dtype="float32")
    finite = np.isfinite(values)
    result[finite] = (values[finite] >= threshold).astype("float32")
    return result


def segment_positive_rate(root: Path, segment: str) -> dict:
    positives = 0
    valid = 0
    for shard in sorted((root / "shards" / segment).glob("part-*")):
        values = np.load(shard / "label_raw.npy", mmap_mode="r")
        finite = np.isfinite(values)
        valid += int(finite.sum())
        positives += int(np.asarray(values[finite]).sum())
    return {
        "segment": segment,
        "valid_labels": valid,
        "positive_labels": positives,
        "positive_rate": positives / valid if valid else None,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--threshold", type=float, default=DEFAULT_THRESHOLD)
    args = parser.parse_args()
    if not 0.0 < args.threshold < 1.0:
        raise SystemExit("threshold must be in (0, 1)")

    source = args.source.resolve()
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists: {output}")
    manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("status") != "complete" or int(manifest.get("horizon", 0)) != 5:
        raise SystemExit("Source must be a complete H5 feature store")
    if manifest.get("label_id") != "h5_cross_sectional_percentile_rank_trainable_non_st":
        raise SystemExit("Source must contain the frozen H5 cross-sectional rank label")

    output.mkdir(parents=True)
    (output / "shards").mkdir()
    (output / "checkpoints").mkdir()
    os.link(source / "symbols.parquet", output / "symbols.parquet")
    new_manifest = dict(manifest)
    new_manifest.update(
        {
            "created_at": datetime.now().astimezone().isoformat(),
            "completed_at": None,
            "status": "building",
            "derived_from": str(source),
            "label_id": "h5_cross_sectional_top20_binary_trainable_non_st",
            "label_definition": (
                "1 if same-date percentile rank of stock H5 return from T+1 close to "
                f"T+6 close is >= {args.threshold:.1f}; otherwise 0"
            ),
            "label_expression": f"source_percentile_rank >= {args.threshold:.1f}",
            "label_threshold": args.threshold,
            "label_training_transform": "raw",
            "storage": "hard-linked Alpha158 features; binary labels only",
        }
    )
    atomic_json(new_manifest, output / "manifest.json")

    for segment in ("train", "valid", "test"):
        for source_shard in sorted((source / "shards" / segment).glob("part-*")):
            target_shard = output / "shards" / segment / source_shard.name
            target_shard.mkdir(parents=True)
            for filename in ("features.npy", "dates.npy", "symbol_ids.npy"):
                os.link(source_shard / filename, target_shard / filename)
            ranks = np.load(source_shard / "label_raw.npy", mmap_mode="r")
            labels = top_quantile_binary(np.asarray(ranks), args.threshold)
            atomic_npy(labels, target_shard / "label_raw.npy")
            print(
                json.dumps(
                    {
                        "segment": segment,
                        "part": source_shard.name,
                        "rows": len(labels),
                        "valid_labels": int(np.isfinite(labels).sum()),
                        "positives": int(np.nansum(labels)),
                    },
                    ensure_ascii=False,
                ),
                flush=True,
            )

    for checkpoint in sorted((source / "checkpoints").glob("part-*.json")):
        event = json.loads(checkpoint.read_text(encoding="utf-8"))
        event["label_id"] = new_manifest["label_id"]
        atomic_json(event, output / "checkpoints" / checkpoint.name)

    stats = [build_label_stats(output, segment) for segment in ("train", "valid", "test")]
    positive_rates = [
        segment_positive_rate(output, segment) for segment in ("train", "valid", "test")
    ]
    for segment in ("train", "valid", "test"):
        for shard in (output / "shards" / segment).glob("part-*"):
            values = np.load(shard / "label_raw.npy", mmap_mode="r")
            finite = np.asarray(values[np.isfinite(values)])
            if len(finite) and not np.isin(finite, [0.0, 1.0]).all():
                raise RuntimeError(f"Non-binary label in {shard}")

    new_manifest.update(
        {
            "status": "complete",
            "completed_at": datetime.now().astimezone().isoformat(),
            "completed_chunks": len(list((output / "checkpoints").glob("part-*.json"))),
            "label_stats": stats,
            "positive_rate_audit": positive_rates,
        }
    )
    atomic_json(new_manifest, output / "manifest.json")
    print(json.dumps({"status": "complete", "positive_rate_audit": positive_rates}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
