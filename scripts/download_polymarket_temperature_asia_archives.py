#!/usr/bin/env python3
"""Download the remaining dashboard Asia-region temperature archives.

Tokyo, Qingdao, and Karachi already have complete archives. Jinan and
Zhengzhou are intentionally excluded at the user's request. The remaining
16 cities are downloaded sequentially from public historical APIs only.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from datetime import date
from pathlib import Path

from download_polymarket_temperature_europe_archives import (
    ARCHIVER,
    ROOT,
    CityPlan,
    archive_is_complete,
)


ASIA_CITIES = (
    CityPlan("Wellington", "2026-01-22"),
    CityPlan("Seoul", "2025-12-06"),
    CityPlan("Busan", "2026-04-03"),
    CityPlan("Beijing", "2026-03-20"),
    CityPlan("Chengdu", "2026-03-20"),
    CityPlan("Chongqing", "2026-03-20"),
    CityPlan("Shanghai", "2026-03-13"),
    CityPlan("Shenzhen", "2026-03-20"),
    CityPlan("Guangzhou", "2026-04-15"),
    CityPlan("Taipei", "2026-03-16"),
    CityPlan("Wuhan", "2026-03-20"),
    CityPlan("Hong Kong", "2026-03-13"),
    CityPlan("Singapore", "2026-03-13"),
    CityPlan("Kuala Lumpur", "2026-04-03"),
    CityPlan("Manila", "2026-04-15"),
    CityPlan("Lucknow", "2026-03-05"),
)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--end-date", required=True, type=date.fromisoformat)
    parser.add_argument("--output-dir", type=Path, default=ROOT / "output" / "weather")
    parser.add_argument("--request-delay", type=float, default=0.4)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    status = [
        {
            "city": plan.city,
            "first_market_date": plan.first_market_date,
            "action": "skip_complete" if archive_is_complete(args.output_dir, plan, args.end_date) else "download",
        }
        for plan in ASIA_CITIES
    ]
    print(json.dumps({
        "end_date": args.end_date.isoformat(),
        "excluded_complete": ["Tokyo", "Qingdao", "Karachi"],
        "excluded_by_request": ["Jinan", "Zhengzhou"],
        "cities": status,
    }, ensure_ascii=False, indent=2), flush=True)
    if args.dry_run:
        return 0

    failures: list[str] = []
    for index, plan in enumerate(ASIA_CITIES, start=1):
        if archive_is_complete(args.output_dir, plan, args.end_date):
            print(f"[{index}/{len(ASIA_CITIES)}] {plan.city}: complete; skipping", flush=True)
            continue
        print(f"[{index}/{len(ASIA_CITIES)}] {plan.city}: downloading", flush=True)
        command = [
            sys.executable, str(ARCHIVER), "--city", plan.city,
            "--start-date", plan.first_market_date, "--end-date", args.end_date.isoformat(),
            "--fidelity", "1", "--request-delay", str(args.request_delay),
            "--output-dir", str(args.output_dir), "--archive-suffix", "closed_time",
        ]
        result = subprocess.run(command, cwd=ROOT, check=False)
        if result.returncode:
            failures.append(plan.city)
            print(f"[{index}/{len(ASIA_CITIES)}] {plan.city}: failed with exit {result.returncode}", flush=True)
    print(json.dumps({"complete": len(ASIA_CITIES) - len(failures), "failed": failures}, ensure_ascii=False), flush=True)
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
