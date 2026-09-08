#!/usr/bin/env python3
"""Combine the two >=70c consensus diagnostics for Asian temperature cities."""

from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path
from typing import Any


CURRENT_ASIA_CITIES = [
    "Seoul", "Tokyo", "Busan", "Beijing", "Jinan", "Zhengzhou", "Chengdu",
    "Chongqing", "Shanghai", "Shenzhen", "Guangzhou", "Taipei", "Wuhan",
    "Qingdao", "Hong Kong", "Singapore", "Kuala Lumpur", "Manila", "Karachi",
    "Lucknow", "Jeddah", "Tel Aviv", "Ankara", "Istanbul",
]
LEGACY_ASIA_CITIES = ["Jakarta", "Dubai"]
HOURS = ("11:00", "12:00", "13:00", "14:00")
FIRST_TIME_BINS = (
    ("before_09", "before 09:00"),
    ("09_11", "09:00-11:00"),
    ("11_13", "11:00-13:00"),
    ("13_15", "13:00-15:00"),
    ("after_15", "15:00+"),
)


def slug(city: str) -> str:
    return "_".join(city.casefold().split())


def load_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def value(data: dict[str, Any], *keys: str) -> Any:
    current: Any = data
    for key in keys:
        if not isinstance(current, dict):
            return None
        current = current.get(key)
    return current


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input-dir", type=Path, default=Path("output"))
    parser.add_argument("--output", type=Path, default=Path("output/polymarket_asia_high_consensus_comparison_last_180_days.csv"))
    parser.add_argument("--json-output", type=Path, default=Path("output/polymarket_asia_high_consensus_comparison_last_180_days.json"))
    args = parser.parse_args()
    rows: list[dict[str, Any]] = []
    for scope, cities in (("current_enum", CURRENT_ASIA_CITIES), ("legacy_label", LEGACY_ASIA_CITIES)):
        for city in cities:
            name = slug(city)
            fixed = load_json(args.input_dir / f"polymarket_{name}_fixed_time_high_consensus_last_180_days.summary.json")
            first = load_json(args.input_dir / f"polymarket_{name}_first_70_favourite_last_180_days.summary.json")
            row: dict[str, Any] = {
                "scope": scope, "city": city,
                "first_70_events": value(first, "threshold_events", "n"),
                "first_70_flip_rate": value(first, "threshold_events", "flip_rate"),
            }
            for key, label in FIRST_TIME_BINS:
                group = value(first, "first_observed_time_bins", label) or {}
                row[f"first_70_{key}_n"] = group.get("n", 0)
                row[f"first_70_{key}_flip_rate"] = group.get("flip_rate")
            for hour in HOURS:
                result = value(fixed, "results", hour) or {}
                prefix = f"fixed_{hour[:2]}"
                row.update({
                    f"{prefix}_threshold_days": result.get("threshold_days"),
                    f"{prefix}_hit_rate": result.get("hit_rate"),
                    f"{prefix}_mean_proxy_pnl_cents": result.get("mean_proxy_pnl_cents"),
                })
            rows.append(row)
    fields = list(rows[0])
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)
    report = {
        "scope": "Current Polymarket city enum Asian cities, plus separately listed historical-only labels.",
        "fixed_time_rule": "At the stated city-local time, buy only when the current favourite's historical display price is at least 70c; mean_proxy_pnl_cents is settled_yes minus that display price.",
        "first_70_rule": "Across the market lifetime, lock the first historical point where a fully fresh panel has a favourite at least 70c; flip rate is the fraction whose selected favourite did not settle Yes. The first_70_* time-bin columns use the first observed local clock time, including any crossing before the target date.",
        "important_limit": "Historical display price is not a historical executable ask; none of the proxy PnL figures include spread, depth, or fee effects.",
        "rows": rows,
    }
    args.json_output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"rows": len(rows), "output": str(args.output.resolve()), "json_output": str(args.json_output.resolve())}, ensure_ascii=False))


if __name__ == "__main__":
    main()
