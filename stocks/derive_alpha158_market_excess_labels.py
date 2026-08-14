#!/usr/bin/env python3
"""Derive an H5 market-excess label store without copying Alpha158 features."""

from __future__ import annotations

import argparse
import json
import os
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd


DEFAULT_SOURCE = Path(r"D:\CODE\stockdb\feature_store\alpha158_h5_full_no_st")
DEFAULT_OUTPUT = Path(
    r"D:\CODE\stockdb\feature_store\alpha158_h5_market_excess_equal_weight_no_st"
)
LABEL_KINDS = ("market_excess_equal_weight", "cross_sectional_percentile_rank")


def atomic_json(value: dict[str, Any], path: Path) -> None:
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(temporary, path)


def atomic_npy(value: np.ndarray, path: Path) -> None:
    temporary = path.with_suffix(path.suffix + ".tmp")
    with temporary.open("wb") as handle:
        np.save(handle, value)
    os.replace(temporary, path)


def transform_market_excess(
    labels: np.ndarray, dates: np.ndarray, daily_dates: np.ndarray, daily_means: np.ndarray
) -> np.ndarray:
    """Subtract the same-date eligible-universe equal-weight forward return."""
    positions = np.searchsorted(daily_dates, dates)
    clipped = np.minimum(positions, max(len(daily_dates) - 1, 0))
    matches = (positions < len(daily_dates)) & (daily_dates[clipped] == dates)
    result = np.full(len(labels), np.nan, dtype="float32")
    valid = matches & np.isfinite(labels) & np.isfinite(daily_means[clipped])
    result[valid] = (
        labels[valid].astype("float64") - daily_means[positions[valid]].astype("float64")
    ).astype("float32")
    return result


def percentile_rank_labels(labels: np.ndarray, dates: np.ndarray) -> np.ndarray:
    """Return same-date percentile ranks in [0, 1], preserving missing labels."""
    result = np.full(len(labels), np.nan, dtype="float32")
    frame = pd.DataFrame(
        {
            "position": np.arange(len(labels), dtype="int64"),
            "date": dates,
            "label": labels,
        }
    )
    valid = frame[np.isfinite(frame["label"].to_numpy(dtype="float64"))].copy()
    if valid.empty:
        return result
    ranked = valid.groupby("date", sort=False, observed=True)["label"].rank(
        method="average", pct=True
    )
    result[valid["position"].to_numpy(dtype="int64")] = ranked.to_numpy(dtype="float32")
    return result


def build_daily_label_distributions(source: Path, segment: str) -> dict[int, np.ndarray]:
    """Collect and sort full-universe labels one segment at a time."""
    fragments: dict[int, list[np.ndarray]] = {}
    for shard in sorted((source / "shards" / segment).glob("part-*")):
        dates = np.load(shard / "dates.npy", mmap_mode="r")
        labels = np.load(shard / "label_raw.npy", mmap_mode="r")
        for date in np.unique(dates):
            values = np.asarray(labels[dates == date], dtype="float32")
            values = values[np.isfinite(values)]
            if len(values):
                fragments.setdefault(int(date), []).append(values)
    return {
        date: np.sort(np.concatenate(values).astype("float32", copy=False))
        for date, values in fragments.items()
    }


def percentile_rank_from_distributions(
    labels: np.ndarray, dates: np.ndarray, distributions: dict[int, np.ndarray]
) -> np.ndarray:
    """Map shard labels to tie-aware ranks using full-universe daily distributions."""
    result = np.full(len(labels), np.nan, dtype="float32")
    for date in np.unique(dates):
        mask = (dates == date) & np.isfinite(labels)
        if not mask.any():
            continue
        distribution = distributions.get(int(date))
        if distribution is None or not len(distribution):
            continue
        values = np.asarray(labels[mask], dtype="float32")
        left = np.searchsorted(distribution, values, side="left")
        right = np.searchsorted(distribution, values, side="right")
        result[mask] = ((left + right + 1.0) / (2.0 * len(distribution))).astype("float32")
    return result


def build_label_stats(root: Path, segment: str) -> dict[str, Any]:
    shards = sorted((root / "shards" / segment).glob("part-*"))
    dates = np.unique(
        np.concatenate([np.asarray(np.load(shard / "dates.npy", mmap_mode="r")) for shard in shards])
    ).astype("int32")
    count = np.zeros(len(dates), dtype="int64")
    sums = np.zeros(len(dates), dtype="float64")
    sum_squares = np.zeros(len(dates), dtype="float64")
    for shard in shards:
        shard_dates = np.load(shard / "dates.npy", mmap_mode="r")
        labels = np.load(shard / "label_raw.npy", mmap_mode="r")
        valid = np.isfinite(labels)
        positions = np.searchsorted(dates, shard_dates[valid])
        values = np.asarray(labels[valid], dtype="float64")
        count += np.bincount(positions, minlength=len(dates))
        sums += np.bincount(positions, weights=values, minlength=len(dates))
        sum_squares += np.bincount(positions, weights=values * values, minlength=len(dates))
    means = np.divide(sums, count, out=np.full(len(dates), np.nan), where=count > 0)
    numerator = sum_squares - np.divide(
        sums * sums, count, out=np.zeros(len(dates)), where=count > 0
    )
    stds = np.sqrt(
        np.divide(
            np.maximum(numerator, 0),
            count - 1,
            out=np.full(len(dates), np.nan),
            where=count > 1,
        )
    )
    frame = pd.DataFrame({"date": dates, "count": count, "mean": means, "std": stds})
    frame.to_parquet(root / f"label_stats_{segment}.parquet", index=False, compression="zstd")
    return {
        "segment": segment,
        "dates": int(len(dates)),
        "valid_labels": int(count.sum()),
        "min_cross_section": int(count[count > 0].min()) if (count > 0).any() else 0,
        "max_cross_section": int(count.max()) if len(count) else 0,
        "maximum_absolute_daily_mean": float(np.nanmax(np.abs(means))),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--label-kind", choices=LABEL_KINDS, default="market_excess_equal_weight")
    args = parser.parse_args()
    source = args.source.resolve()
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists: {output}")
    manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("status") != "complete" or int(manifest.get("horizon", 0)) != 5:
        raise SystemExit("Source must be a complete H5 feature store")
    if not str(manifest.get("eligibility_rule", "")).startswith("paused == 0"):
        raise SystemExit("Source does not enforce the mandatory non-ST eligibility rule")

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
            "label_id": (
                "h5_market_excess_equal_weight_trainable_non_st"
                if args.label_kind == "market_excess_equal_weight"
                else "h5_cross_sectional_percentile_rank_trainable_non_st"
            ),
            "label_definition": (
                "stock H5 return from T+1 close to T+6 close minus the same-date equal-weight "
                "mean H5 return of all eligible dynamic non-ST trainable stocks"
                if args.label_kind == "market_excess_equal_weight"
                else "same-date percentile rank in [0, 1] of stock H5 return from T+1 close "
                "to T+6 close among all eligible dynamic non-ST trainable stocks"
            ),
            "label_benchmark": (
                "same-date dynamic eligible trainable universe, equal weighted"
                if args.label_kind == "market_excess_equal_weight"
                else "same-date dynamic eligible trainable universe rank"
            ),
            "label_training_transform": "raw (must not apply same-date z-score)",
            "source_label_expression": manifest.get("label_expression"),
            "label_expression": (
                "source_label - same_date_eligible_universe_mean(source_label)"
                if args.label_kind == "market_excess_equal_weight"
                else "same_date_percentile_rank(source_label)"
            ),
            "storage": "hard-linked Alpha158 features; transformed labels only",
        }
    )
    atomic_json(new_manifest, output / "manifest.json")

    for segment in ("train", "valid", "test"):
        source_stats = pd.read_parquet(source / f"label_stats_{segment}.parquet").sort_values("date")
        daily_dates = source_stats["date"].to_numpy(dtype="int32")
        daily_means = source_stats["mean"].to_numpy(dtype="float64")
        rank_distributions = (
            build_daily_label_distributions(source, segment)
            if args.label_kind == "cross_sectional_percentile_rank"
            else None
        )
        for source_shard in sorted((source / "shards" / segment).glob("part-*")):
            target_shard = output / "shards" / segment / source_shard.name
            target_shard.mkdir(parents=True)
            for filename in ("features.npy", "dates.npy", "symbol_ids.npy"):
                os.link(source_shard / filename, target_shard / filename)
            dates = np.load(source_shard / "dates.npy", mmap_mode="r")
            labels = np.load(source_shard / "label_raw.npy", mmap_mode="r")
            transformed = (
                transform_market_excess(
                    np.asarray(labels), np.asarray(dates), daily_dates, daily_means
                )
                if args.label_kind == "market_excess_equal_weight"
                else percentile_rank_from_distributions(
                    np.asarray(labels), np.asarray(dates), rank_distributions
                )
            )
            atomic_npy(transformed, target_shard / "label_raw.npy")
            print(
                json.dumps(
                    {
                        "segment": segment,
                        "part": source_shard.name,
                        "rows": len(transformed),
                        "valid_labels": int(np.isfinite(transformed).sum()),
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
    tolerance = 5e-8
    if args.label_kind == "market_excess_equal_weight" and any(
        item["maximum_absolute_daily_mean"] > tolerance for item in stats
    ):
        raise RuntimeError(f"Market-excess labels failed daily mean audit: {stats}")
    if args.label_kind == "cross_sectional_percentile_rank":
        for segment in ("train", "valid", "test"):
            for shard in (output / "shards" / segment).glob("part-*"):
                values = np.load(shard / "label_raw.npy", mmap_mode="r")
                finite = np.asarray(values[np.isfinite(values)])
                if len(finite) and (finite.min() <= 0 or finite.max() > 1):
                    raise RuntimeError(f"Rank labels outside (0, 1]: {shard}")
    new_manifest.update(
        {
            "status": "complete",
            "completed_at": datetime.now().astimezone().isoformat(),
            "completed_chunks": len(list((output / "checkpoints").glob("part-*.json"))),
            "label_stats": stats,
            "daily_mean_audit_tolerance": (
                tolerance if args.label_kind == "market_excess_equal_weight" else None
            ),
        }
    )
    atomic_json(new_manifest, output / "manifest.json")
    print(json.dumps({"status": "complete", "label_stats": stats}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
