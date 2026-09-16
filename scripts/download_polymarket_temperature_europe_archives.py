#!/usr/bin/env python3
"""Download every dashboard Europe-region city's settled temperature archives.

Runs the single-city archiver sequentially and writes a ``closed_time`` archive
for each city. A valid existing archive is skipped, so the command is safe to
resume after an interruption. This downloads public historical data only.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from dataclasses import dataclass
from datetime import date
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
ARCHIVER = ROOT / "scripts" / "download_polymarket_temperature_city_history.py"


@dataclass(frozen=True)
class CityPlan:
    city: str
    first_market_date: str


# Kept in dashboard Europe display order. Dates are the earliest discoverable
# highest-temperature market dates from the audited city catalogue.
EUROPE_CITIES = (
    CityPlan("Moscow", "2026-03-30"),
    CityPlan("Ankara", "2026-01-22"),
    CityPlan("Istanbul", "2026-03-30"),
    CityPlan("Jeddah", "2026-04-09"),
    CityPlan("Tel Aviv", "2026-03-10"),
    CityPlan("Helsinki", "2026-04-03"),
    CityPlan("Cape Town", "2026-04-09"),
    CityPlan("Warsaw", "2026-03-16"),
    CityPlan("Paris", "2026-02-11"),
    CityPlan("Milan", "2026-03-16"),
    CityPlan("Munich", "2026-03-05"),
    CityPlan("Madrid", "2026-03-16"),
    CityPlan("Amsterdam", "2026-04-03"),
    CityPlan("London", "2025-01-22"),
)


def city_slug(city: str) -> str:
    return re.sub(r"\s+", "_", city.casefold().strip())


def archive_is_complete(output_dir: Path, plan: CityPlan, end_date: date) -> bool:
    slug = city_slug(plan.city)
    manifest_path = output_dir / f"polymarket_{slug}_temperature_history_closed_time_full.manifest.json"
    markets_path = output_dir / f"polymarket_{slug}_temperature_markets_closed_time_full.csv"
    prices_path = output_dir / f"polymarket_{slug}_temperature_price_history_1m_closed_time_full.csv"
    if not manifest_path.is_file() or not markets_path.is_file() or not prices_path.is_file():
        return False
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        requested = manifest["requested_market_date_range"]
        return (
            manifest.get("city", "").casefold() == plan.city.casefold()
            and manifest.get("fidelity_minutes") == 1
            and str(manifest.get("price_history_stop_basis", "")).startswith("event.closedTime")
            and date.fromisoformat(str(requested["start"])) <= date.fromisoformat(plan.first_market_date)
            and date.fromisoformat(str(requested["end"])) >= end_date
            and markets_path.stat().st_size > 0
            and prices_path.stat().st_size > 0
        )
    except (KeyError, OSError, TypeError, ValueError, json.JSONDecodeError):
        return False


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--end-date", required=True, type=date.fromisoformat)
    parser.add_argument("--output-dir", type=Path, default=ROOT / "output" / "weather")
    parser.add_argument("--request-delay", type=float, default=0.4)
    parser.add_argument("--cities", help="Optional comma-separated subset, e.g. Paris,London")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    requested = {name.strip().casefold() for name in args.cities.split(",")} if args.cities else None
    plans = tuple(plan for plan in EUROPE_CITIES if requested is None or plan.city.casefold() in requested)
    unknown = requested - {plan.city.casefold() for plan in EUROPE_CITIES} if requested else set()
    if unknown:
        parser.error(f"unknown Europe cities: {', '.join(sorted(unknown))}")
    status = [
        {
            "city": plan.city,
            "first_market_date": plan.first_market_date,
            "action": "skip_complete" if archive_is_complete(args.output_dir, plan, args.end_date) else "download",
        }
        for plan in plans
    ]
    print(json.dumps({"end_date": args.end_date.isoformat(), "cities": status}, ensure_ascii=False, indent=2), flush=True)
    if args.dry_run:
        return 0

    failures: list[str] = []
    for index, plan in enumerate(plans, start=1):
        if archive_is_complete(args.output_dir, plan, args.end_date):
            print(f"[{index}/{len(plans)}] {plan.city}: complete; skipping", flush=True)
            continue
        print(f"[{index}/{len(plans)}] {plan.city}: downloading", flush=True)
        command = [
            sys.executable, str(ARCHIVER), "--city", plan.city,
            "--start-date", plan.first_market_date, "--end-date", args.end_date.isoformat(),
            "--fidelity", "1", "--request-delay", str(args.request_delay),
            "--output-dir", str(args.output_dir), "--archive-suffix", "closed_time",
        ]
        result = subprocess.run(command, cwd=ROOT, check=False)
        if result.returncode:
            failures.append(plan.city)
            print(f"[{index}/{len(plans)}] {plan.city}: failed with exit {result.returncode}", flush=True)
    print(json.dumps({"complete": len(plans) - len(failures), "failed": failures}, ensure_ascii=False), flush=True)
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
