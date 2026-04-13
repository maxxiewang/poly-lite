#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import time
import sys
import urllib.parse
import urllib.request
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone
from urllib.error import URLError
from zoneinfo import ZoneInfo


API_URL = "https://aviationweather.gov/api/data/metar"
DEFAULT_STATION = "ZBAA"
DEFAULT_TIMEZONE = "Asia/Shanghai"


@dataclass
class MetarPoint:
    observed_at_utc: datetime
    observed_at_local: datetime
    temp_c: float | None
    raw_text: str


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Experiment: fetch METAR history from AviationWeather and aggregate daily max temperatures."
    )
    parser.add_argument("--station", default=DEFAULT_STATION, help="ICAO station id, default: ZBAA")
    parser.add_argument("--timezone", default=DEFAULT_TIMEZONE, help="IANA timezone, default: Asia/Shanghai")
    parser.add_argument("--month", default=None, help="Month filter in YYYY-MM format, e.g. 2026-04")
    parser.add_argument("--hours", type=int, default=720, help="Requested lookback window in hours, default: 720")
    return parser.parse_args()


def normalize_obs_time(value: object) -> datetime | None:
    if value is None or value == "":
        return None

    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)
        except ValueError:
            return None

    if isinstance(value, (int, float)):
        raw = float(value)
        if raw < 1_000_000_000_000:
            raw *= 1000
        return datetime.fromtimestamp(raw / 1000, tz=timezone.utc)

    return None


def fetch_metars(station: str, hours: int, tz_name: str) -> list[MetarPoint]:
    query = urllib.parse.urlencode(
        {
            "ids": station,
            "format": "json",
            "hours": hours,
        }
    )
    url = f"{API_URL}?{query}"
    request = urllib.request.Request(url, headers={"User-Agent": "poly-lite-metar-experiment/0.1"})
    last_error: Exception | None = None
    payload = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                payload = json.load(response)
            break
        except URLError as exc:
            last_error = exc
            if attempt == 2:
                raise
            time.sleep(2 * (attempt + 1))

    if payload is None:
        raise RuntimeError(f"Failed to fetch METAR payload: {last_error}")

    zone = ZoneInfo(tz_name)
    rows: list[MetarPoint] = []
    for item in payload:
        if str(item.get("icaoId", "")) != station:
            continue
        observed_at_utc = normalize_obs_time(item.get("obsTime"))
        if observed_at_utc is None:
            continue
        temp_raw = item.get("temp")
        temp_c = float(temp_raw) if isinstance(temp_raw, (int, float)) else None
        rows.append(
            MetarPoint(
                observed_at_utc=observed_at_utc,
                observed_at_local=observed_at_utc.astimezone(zone),
                temp_c=temp_c,
                raw_text=str(item.get("rawOb", "") or ""),
            )
        )

    rows.sort(key=lambda row: row.observed_at_utc)
    return rows


def aggregate_daily_max(rows: list[MetarPoint], month: str | None) -> dict[str, float]:
    daily: dict[str, list[float]] = defaultdict(list)
    for row in rows:
        if row.temp_c is None:
            continue
        day_key = row.observed_at_local.strftime("%Y-%m-%d")
        if month and not day_key.startswith(month):
            continue
        daily[day_key].append(row.temp_c)

    return {day: max(values) for day, values in sorted(daily.items())}


def main() -> int:
    args = parse_args()
    rows = fetch_metars(args.station.upper(), args.hours, args.timezone)
    if not rows:
        print("No METAR rows returned.", file=sys.stderr)
        return 1

    daily_max = aggregate_daily_max(rows, args.month)
    first_local = rows[0].observed_at_local.strftime("%Y-%m-%d %H:%M:%S %Z")
    last_local = rows[-1].observed_at_local.strftime("%Y-%m-%d %H:%M:%S %Z")

    print(f"station={args.station.upper()}")
    print(f"requested_hours={args.hours}")
    print(f"returned_rows={len(rows)}")
    print(f"coverage_local={first_local} -> {last_local}")
    if len(rows) >= 400:
        print("warning=API returned 400 rows, which is the documented maximum per query; history is likely truncated")
    if args.month:
        print(f"month_filter={args.month}")
    print()
    print("daily_max_temp_c")
    for day, temp in daily_max.items():
        print(f"{day} {temp:.1f}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
