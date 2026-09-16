#!/usr/bin/env python3
"""Download the remaining dashboard America-region temperature archives.

Buenos Aires (SAEZ) and Toronto (CYYZ) are deliberately excluded because their
complete settled-market archives already exist locally. The command is
sequential and resumable; it downloads public historical data only.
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


# Dashboard America display order, excluding the two already archived cities.
AMERICA_CITIES = (
    CityPlan("Sao Paulo", "2026-02-11"),
    CityPlan("NYC", "2025-01-22"),
    CityPlan("Miami", "2025-12-04"),
    CityPlan("Panama City", "2026-04-03"),
    CityPlan("Atlanta", "2025-12-05"),
    CityPlan("Chicago", "2025-12-04"),
    CityPlan("Austin", "2026-03-24"),
    CityPlan("Dallas", "2025-12-04"),
    CityPlan("Houston", "2026-03-24"),
    CityPlan("Mexico City", "2026-03-30"),
    CityPlan("Denver", "2025-12-04"),
    CityPlan("Los Angeles", "2025-12-04"),
    CityPlan("San Francisco", "2026-03-24"),
    CityPlan("Seattle", "2025-12-05"),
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
        for plan in AMERICA_CITIES
    ]
    print(json.dumps({
        "end_date": args.end_date.isoformat(),
        "excluded_complete": ["Buenos Aires (SAEZ)", "Toronto (CYYZ)"],
        "cities": status,
    }, ensure_ascii=False, indent=2), flush=True)
    if args.dry_run:
        return 0

    failures: list[str] = []
    for index, plan in enumerate(AMERICA_CITIES, start=1):
        if archive_is_complete(args.output_dir, plan, args.end_date):
            print(f"[{index}/{len(AMERICA_CITIES)}] {plan.city}: complete; skipping", flush=True)
            continue
        print(f"[{index}/{len(AMERICA_CITIES)}] {plan.city}: downloading", flush=True)
        command = [
            sys.executable, str(ARCHIVER), "--city", plan.city,
            "--start-date", plan.first_market_date, "--end-date", args.end_date.isoformat(),
            "--fidelity", "1", "--request-delay", str(args.request_delay),
            "--output-dir", str(args.output_dir), "--archive-suffix", "closed_time",
        ]
        result = subprocess.run(command, cwd=ROOT, check=False)
        if result.returncode:
            failures.append(plan.city)
            print(f"[{index}/{len(AMERICA_CITIES)}] {plan.city}: failed with exit {result.returncode}", flush=True)
    print(json.dumps({"complete": len(AMERICA_CITIES) - len(failures), "failed": failures}, ensure_ascii=False), flush=True)
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
