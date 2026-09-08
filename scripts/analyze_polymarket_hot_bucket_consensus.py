#!/usr/bin/env python3
"""Analyze consensus characteristics behind favourite-bucket hits and misses.

Consumes detailed fixed-time hot-bucket CSV exports.  This is an exploratory
diagnostic: it reports the features of the market state at the final selected
hour and whether the favourite persisted from the earlier hours.  It does not
estimate executable trading PnL.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import statistics
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any


def city_slug(city: str) -> str:
    return re.sub(r"\s+", "_", city.strip().casefold())


def mean(values: list[float]) -> float | None:
    return round(statistics.fmean(values), 6) if values else None


def rate(rows: list[dict[str, Any]]) -> float | None:
    return round(sum(row["won"] == "true" for row in rows) / len(rows), 6) if rows else None


def lead_bin(cents: float) -> str:
    if cents < 2:
        return "0-2¢"
    if cents < 5:
        return "2-5¢"
    if cents < 10:
        return "5-10¢"
    return "10¢+"


def load_hour(path: Path) -> dict[str, dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle))
    if not rows or not {"market_date", "selected_bucket", "selected_price_cents", "won", "status"} <= set(rows[0]):
        raise ValueError(f"Unexpected detail CSV format: {path}")
    return {row["market_date"]: row for row in rows if row.get("status") == "ok"}


def write_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fields = list(rows[0]) if rows else []
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def main() -> int:
    parser = argparse.ArgumentParser(description="Analyze market-consensus features of hot-bucket hits and misses.")
    parser.add_argument("--city", required=True)
    parser.add_argument("--start-hour", type=int, default=9)
    parser.add_argument("--end-hour", type=int, default=13)
    parser.add_argument("--days", type=int, default=180)
    parser.add_argument("--input-dir", type=Path, default=Path("output"))
    parser.add_argument("--report", type=Path)
    parser.add_argument("--cases", type=Path)
    args = parser.parse_args()
    if not 0 <= args.start_hour < args.end_hour <= 23 or args.days < 1:
        parser.error("hours must satisfy 0 <= start-hour < end-hour <= 23; days must be positive")

    slug = city_slug(args.city)
    hour_rows: dict[int, dict[str, dict[str, str]]] = {}
    for hour in range(args.start_hour, args.end_hour + 1):
        path = args.input_dir / f"polymarket_{slug}_hot_bucket_{hour:02d}00_last_{args.days}_days.csv"
        hour_rows[hour] = load_hour(path)
    common_dates = set.intersection(*(set(rows) for rows in hour_rows.values()))
    final_rows = hour_rows[args.end_hour]
    cases: list[dict[str, Any]] = []
    for day in sorted(common_dates):
        final = final_rows[day]
        try:
            p1 = float(final["selected_price_cents"])
            p2 = float(final["runner_up_price_cents"])
            lead = float(final["favourite_lead_cents"])
            winner_rank = int(final["winner_rank_at_cutoff"])
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(
                f"{args.end_hour:02d}:00 input lacks consensus fields; rerun its detailed backtest first"
            ) from exc
        leaders = [hour_rows[hour][day]["selected_bucket"] for hour in range(args.start_hour, args.end_hour + 1)]
        start_price = float(hour_rows[args.start_hour][day]["selected_price_cents"])
        cases.append(
            {
                "market_date": day,
                "won": final["won"],
                "favourite_bucket": final["selected_bucket"],
                "winning_bucket": final["winning_bucket"],
                "favourite_price_cents": p1,
                "runner_up_bucket": final["runner_up_bucket"],
                "runner_up_price_cents": p2,
                "favourite_lead_cents": lead,
                "winner_rank_at_cutoff": winner_rank,
                "favourite_stable_from_start": len(set(leaders)) == 1,
                "favourite_changes": sum(a != b for a, b in zip(leaders, leaders[1:])),
                "favourite_price_change_cents": round(p1 - start_price, 4),
            }
        )

    hits = [case for case in cases if case["won"] == "true"]
    misses = [case for case in cases if case["won"] == "false"]
    by_lead: dict[str, list[dict[str, Any]]] = defaultdict(list)
    by_stability: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for case in cases:
        by_lead[lead_bin(float(case["favourite_lead_cents"]))].append(case)
        by_stability["stable" if case["favourite_stable_from_start"] else "changed"].append(case)
    report = {
        "study": f"{args.city} favourite-bucket consensus diagnostic",
        "hours": {"start": f"{args.start_hour:02d}:00", "end": f"{args.end_hour:02d}:00"},
        "common_complete_days": len(cases),
        "headline_hit_rate": rate(cases),
        "hit_vs_miss": {
            "hit": {
                "n": len(hits),
                "mean_favourite_price_cents": mean([float(case["favourite_price_cents"]) for case in hits]),
                "mean_favourite_lead_cents": mean([float(case["favourite_lead_cents"]) for case in hits]),
                "stable_from_start_rate": rate([{**case, "won": "true" if case["favourite_stable_from_start"] else "false"} for case in hits]),
            },
            "miss": {
                "n": len(misses),
                "mean_favourite_price_cents": mean([float(case["favourite_price_cents"]) for case in misses]),
                "mean_favourite_lead_cents": mean([float(case["favourite_lead_cents"]) for case in misses]),
                "stable_from_start_rate": rate([{**case, "won": "true" if case["favourite_stable_from_start"] else "false"} for case in misses]),
            },
        },
        "hit_rate_by_favourite_lead": {
            key: {"n": len(group), "hit_rate": rate(group)} for key, group in sorted(by_lead.items())
        },
        "hit_rate_by_favourite_stability": {
            key: {"n": len(group), "hit_rate": rate(group)} for key, group in sorted(by_stability.items())
        },
        "winner_rank_on_miss": dict(sorted(Counter(int(case["winner_rank_at_cutoff"]) for case in misses).items())),
        "important_limit": "Features use historical display-price series, not historical executable asks, bid-ask spreads, or order-book depth.",
    }
    report_path = args.report or args.input_dir / f"polymarket_{slug}_consensus_{args.start_hour:02d}00_{args.end_hour:02d}00_last_{args.days}_days.json"
    cases_path = args.cases or args.input_dir / f"polymarket_{slug}_consensus_{args.start_hour:02d}00_{args.end_hour:02d}00_last_{args.days}_days.csv"
    write_csv(cases_path, cases)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({**report, "report_output": str(report_path.resolve()), "cases_output": str(cases_path.resolve())}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
