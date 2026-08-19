#!/usr/bin/env python3
"""Aggregate Polymarket adjacent-lower temperature reversals by city."""

from __future__ import annotations

import argparse
import csv
import json
from collections import defaultdict
from pathlib import Path
from typing import Any


REQUIRED_FIELDS = {
    "city",
    "status",
    "reversal_70",
    "reversal_80",
    "reversal_90",
}

OUTPUT_FIELDS = [
    "rank_70",
    "rank_80",
    "rank_90",
    "city",
    "valid_days",
    "excluded_days",
    "reversal_70_count",
    "reversal_70_rate",
    "reversal_80_count",
    "reversal_80_rate",
    "reversal_90_count",
    "reversal_90_rate",
    "sample_status",
]

POSITIVE_EV_FIELDS = [
    "ev_rank",
    "city",
    "yes_threshold_cents",
    "no_entry_cents",
    "valid_days",
    "reversal_count",
    "reversal_rate",
    "gross_ev_per_share",
    "gross_ev_cents",
    "gross_roi",
]


def parse_bool(value: str, *, field: str, row_number: int) -> bool:
    normalized = value.strip().casefold()
    if normalized == "true":
        return True
    if normalized == "false":
        return False
    raise ValueError(f"row {row_number}: {field} must be true or false, received {value!r}")


def load_city_stats(path: Path) -> dict[str, dict[str, int]]:
    stats: dict[str, dict[str, int]] = defaultdict(
        lambda: {
            "valid_days": 0,
            "excluded_days": 0,
            "reversal_70_count": 0,
            "reversal_80_count": 0,
            "reversal_90_count": 0,
        }
    )
    with path.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        missing = REQUIRED_FIELDS.difference(reader.fieldnames or [])
        if missing:
            raise ValueError(f"missing required columns: {', '.join(sorted(missing))}")
        for row_number, row in enumerate(reader, start=2):
            city = row["city"].strip()
            if not city:
                raise ValueError(f"row {row_number}: city is empty")
            city_stats = stats[city]
            if row["status"].strip().casefold() != "ok":
                city_stats["excluded_days"] += 1
                continue
            city_stats["valid_days"] += 1
            for threshold in (70, 80, 90):
                field = f"reversal_{threshold}"
                if parse_bool(row[field], field=field, row_number=row_number):
                    city_stats[f"{field}_count"] += 1
    return dict(stats)


def build_rows(stats: dict[str, dict[str, int]], min_valid_days: int) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for city, counts in stats.items():
        valid_days = counts["valid_days"]
        row: dict[str, Any] = {"city": city, **counts}
        for threshold in (70, 80, 90):
            count = counts[f"reversal_{threshold}_count"]
            row[f"reversal_{threshold}_rate"] = round(count / valid_days, 6) if valid_days else 0.0
        row["sample_status"] = "eligible" if valid_days >= min_valid_days else f"insufficient(<{min_valid_days})"
        for threshold in (70, 80, 90):
            row[f"rank_{threshold}"] = ""
        rows.append(row)

    eligible = [row for row in rows if row["sample_status"] == "eligible"]
    for threshold in (70, 80, 90):
        ranked = sorted(
            eligible,
            key=lambda row: (
                -row[f"reversal_{threshold}_rate"],
                -row[f"reversal_{threshold}_count"],
                -row["valid_days"],
                row["city"].casefold(),
            ),
        )
        for rank, row in enumerate(ranked, start=1):
            row[f"rank_{threshold}"] = rank

    eligible.sort(key=lambda row: int(row["rank_90"]))

    ineligible = [row for row in rows if row["sample_status"] != "eligible"]
    ineligible.sort(key=lambda row: (-row["reversal_90_rate"], row["city"].casefold()))
    return [*eligible, *ineligible]


def build_positive_ev_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    positive: list[dict[str, Any]] = []
    for row in rows:
        if row["sample_status"] != "eligible":
            continue
        for threshold in (70, 80, 90):
            no_entry = (100 - threshold) / 100
            reversal_rate = float(row[f"reversal_{threshold}_rate"])
            gross_ev = reversal_rate - no_entry
            if gross_ev <= 0:
                continue
            positive.append(
                {
                    "ev_rank": "",
                    "city": row["city"],
                    "yes_threshold_cents": threshold,
                    "no_entry_cents": 100 - threshold,
                    "valid_days": row["valid_days"],
                    "reversal_count": row[f"reversal_{threshold}_count"],
                    "reversal_rate": reversal_rate,
                    "gross_ev_per_share": round(gross_ev, 6),
                    "gross_ev_cents": round(gross_ev * 100, 4),
                    "gross_roi": round(gross_ev / no_entry, 6),
                }
            )
    positive.sort(
        key=lambda row: (
            -row["gross_ev_per_share"],
            -row["valid_days"],
            row["city"].casefold(),
            row["yes_threshold_cents"],
        )
    )
    for rank, row in enumerate(positive, start=1):
        row["ev_rank"] = rank
    return positive


def write_csv(path: Path, rows: list[dict[str, Any]], fieldnames: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows({field: row[field] for field in fieldnames} for row in rows)
    temporary.replace(path)


def main() -> int:
    parser = argparse.ArgumentParser(description="Rank cities by adjacent-lower temperature reversal rate.")
    parser.add_argument(
        "--input",
        type=Path,
        default=Path("output/polymarket_temperature_reversals.csv"),
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("output/polymarket_temperature_city_stats.csv"),
    )
    parser.add_argument(
        "--positive-output",
        type=Path,
        default=Path("output/polymarket_temperature_positive_ev.csv"),
    )
    parser.add_argument("--min-valid-days", type=int, default=30)
    parser.add_argument("--top", type=int, default=10)
    args = parser.parse_args()
    if args.min_valid_days < 1 or args.top < 1:
        parser.error("min-valid-days and top must be positive")
    if not args.input.is_file():
        parser.error(f"input CSV not found: {args.input}")
    resolved_paths = {args.input.resolve(), args.output.resolve(), args.positive_output.resolve()}
    if len(resolved_paths) != 3:
        parser.error("input, output, and positive-output paths must be different")

    rows = build_rows(load_city_stats(args.input), args.min_valid_days)
    positive_ev_rows = build_positive_ev_rows(rows)
    write_csv(args.output, rows, OUTPUT_FIELDS)
    write_csv(args.positive_output, positive_ev_rows, POSITIVE_EV_FIELDS)

    eligible = [row for row in rows if row["sample_status"] == "eligible"]
    for threshold in (70, 80, 90):
        ranked = sorted(eligible, key=lambda row: int(row[f"rank_{threshold}"]))
        print(
            f"TOP_{threshold} "
            + json.dumps(
                [
                    {
                        "rank": row[f"rank_{threshold}"],
                        "city": row["city"],
                        "valid_days": row["valid_days"],
                        "count": row[f"reversal_{threshold}_count"],
                        "rate": row[f"reversal_{threshold}_rate"],
                    }
                    for row in ranked[: args.top]
                ],
                ensure_ascii=False,
            )
        )
    print(
        "RUN_STATS "
        + json.dumps(
            {
                "cities": len(rows),
                "eligible_cities": len(eligible),
                "min_valid_days": args.min_valid_days,
                "valid_days": sum(int(row["valid_days"]) for row in rows),
                "excluded_days": sum(int(row["excluded_days"]) for row in rows),
                "positive_ev_entries": len(positive_ev_rows),
                "output": str(args.output.resolve()),
                "positive_output": str(args.positive_output.resolve()),
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
