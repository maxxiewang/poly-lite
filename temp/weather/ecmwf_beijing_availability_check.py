#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import re
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import requests


BASE_URL = "https://data.ecmwf.int/forecasts"
BEIJING_TZ = "Asia/Shanghai"

MODEL_SPECS = [
    {
        "name": "aifs-single",
        "regex": r"-(\d+)h-oper-fc\.grib2",
        "path": "aifs-single/0p25/oper",
    },
    {
        "name": "aifs-ens-cf",
        "regex": r"-(\d+)h-enfo-cf\.grib2",
        "path": "aifs-ens/0p25/enfo",
    },
    {
        "name": "aifs-ens-pf",
        "regex": r"-(\d+)h-enfo-pf\.grib2",
        "path": "aifs-ens/0p25/enfo",
    },
]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Check whether ECMWF open-data files needed for a Beijing local day are available, without downloading GRIB payloads."
    )
    parser.add_argument("--start", default="2026-04-01", help="Start local date YYYY-MM-DD")
    parser.add_argument("--end", default="2026-04-11", help="End local date YYYY-MM-DD")
    parser.add_argument("--timezone", default=BEIJING_TZ, help="Local timezone")
    parser.add_argument("--lookback-days", type=int, default=1, help="How many UTC dates back to scan for matching runs")
    return parser.parse_args()


def daterange(start_day: date, end_day: date):
    cursor = start_day
    while cursor <= end_day:
        yield cursor
        cursor += timedelta(days=1)


def valid_local_datetime(source_date: str, cycle: str, step: int, tz_name: str) -> datetime:
    run_utc = datetime.strptime(f"{source_date}{cycle[:2]}", "%Y%m%d%H").replace(tzinfo=timezone.utc)
    valid_utc = run_utc + timedelta(hours=step)
    return valid_utc.astimezone(ZoneInfo(tz_name))


def list_steps(source_date: str, cycle: str, spec: dict[str, str]) -> list[int]:
    url = f"{BASE_URL}/{source_date}/{cycle}/{spec['path']}/"
    try:
        response = requests.get(url, timeout=20)
    except Exception:
        return []
    if response.status_code != 200:
        return []
    return sorted({int(match) for match in re.findall(spec["regex"], response.text)})


def check_one_day(target_date: str, tz_name: str, lookback_days: int) -> dict[str, object]:
    target = date.fromisoformat(target_date)
    result: dict[str, object] = {"target_date": target_date, "models": {}}

    for spec in MODEL_SPECS:
        matched = []
        missing_slots = []
        found_local_slots = set()

        for day_offset in range(lookback_days, -1, -1):
            source_date = (target - timedelta(days=day_offset)).strftime("%Y%m%d")
            for cycle in ("00z", "06z", "12z", "18z"):
                steps = list_steps(source_date, cycle, spec)
                for step in steps:
                    local_dt = valid_local_datetime(source_date, cycle, step, tz_name)
                    if local_dt.date().isoformat() != target_date:
                        continue
                    slot = local_dt.strftime("%H:%M")
                    found_local_slots.add(slot)
                    matched.append(
                        {
                            "source_date": source_date,
                            "cycle": cycle,
                            "step": step,
                            "local_time": slot,
                        }
                    )

        for slot in ("02:00", "08:00", "14:00", "20:00"):
            if slot not in found_local_slots:
                missing_slots.append(slot)

        result["models"][spec["name"]] = {
            "matched_count": len(matched),
            "slots_found": sorted(found_local_slots),
            "missing_slots": missing_slots,
            "can_pull_all_expected_slots": len(missing_slots) == 0,
        }

    return result


def main() -> int:
    args = parse_args()
    start_day = date.fromisoformat(args.start)
    end_day = date.fromisoformat(args.end)

    print(f"range={args.start}..{args.end}")
    print(f"timezone={args.timezone}")
    print()

    for day in daterange(start_day, end_day):
        summary = check_one_day(day.isoformat(), args.timezone, args.lookback_days)
        print(json.dumps(summary, ensure_ascii=False))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
