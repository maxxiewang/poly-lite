#!/usr/bin/env python3
"""Compare pre-13:00 ZSQD METAR conditions for Qingdao market hits and misses.

This is an exploratory, descriptive case study.  It deliberately uses only
airport observations timestamped at or before the fixed local cutoff.  The
settled winning temperature bucket is used solely as the outcome label.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import re
import statistics
import sys
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterable
from zoneinfo import ZoneInfo


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ml" / "src"))

from zbaa_tmax.config import load_config  # noqa: E402
from zbaa_tmax.download_iem import fetch_rows  # noqa: E402


LOCAL_ZONE = ZoneInfo("Asia/Shanghai")
CLOUDY_CODES = {"BKN", "OVC", "VV"}
PRECIP_TOKENS = ("RA", "DZ", "SN", "SG", "PL", "GR", "GS")


def as_float(value: str | None) -> float | None:
    try:
        return float(value) if value not in {None, ""} else None
    except ValueError:
        return None


def celsius(value: str | None) -> float | None:
    fahrenheit = as_float(value)
    return None if fahrenheit is None else (fahrenheit - 32) * 5 / 9


def utc(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


def local_cutoff(day: date, hour: int) -> datetime:
    return datetime(day.year, day.month, day.day, hour, tzinfo=LOCAL_ZONE)


def write_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    if not rows:
        raise ValueError("Refusing to write an empty case file")
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def load_common_13h_days(input_dir: Path, days: int) -> dict[date, dict[str, str]]:
    per_hour: list[dict[date, dict[str, str]]] = []
    for hour in range(9, 16):
        path = input_dir / f"polymarket_qingdao_hot_bucket_{hour:02d}00_last_{days}_days.csv"
        with path.open(encoding="utf-8", newline="") as handle:
            rows = list(csv.DictReader(handle))
        selected = {
            date.fromisoformat(row["market_date"]): row
            for row in rows
            if row.get("status") == "ok" and row.get("won") in {"true", "false"}
        }
        per_hour.append(selected)
    common = set.intersection(*(set(rows) for rows in per_hour))
    return {day: per_hour[4][day] for day in sorted(common)}  # 13:00 entry


def read_cache(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def download_metar(start: datetime, end: datetime, cache: Path) -> list[dict[str, str]]:
    if cache.exists():
        return read_cache(cache)
    config = load_config(ROOT / "ml" / "configs" / "zsqd.json")
    rows: list[dict[str, str]] = []
    # IEM's routine and special reports are distinct query streams.
    for report_type in (3, 4):
        rows.extend(fetch_rows(config, start, end, report_type))
    unique = {(row["observed_at_utc"], row.get("metar", "")): row for row in rows}
    ordered = [unique[key] for key in sorted(unique)]
    write_csv(cache, ordered)
    return ordered


def cloudy(row: dict[str, str]) -> bool:
    return any((row.get(f"skyc{i}") or "").upper() in CLOUDY_CODES for i in range(1, 5))


def precipitation(row: dict[str, str]) -> bool:
    weather = (row.get("wxcodes") or "").upper()
    return any(token in weather for token in PRECIP_TOKENS)


def sector(direction: float | None, low: float, high: float) -> bool:
    return direction is not None and low <= direction <= high


def bucket_anchor(bucket: str) -> int | None:
    """Return the displayed Celsius threshold for a simple temperature bucket."""
    match = re.search(r"(-?\d+)\s*°C", bucket)
    return int(match.group(1)) if match else None


def miss_direction(favourite: str, winner: str, won: str) -> str:
    if won == "true":
        return "hit"
    selected, settled = bucket_anchor(favourite), bucket_anchor(winner)
    if selected is None or settled is None:
        return "unclassified"
    if selected > settled:
        return "favourite_too_hot"
    if selected < settled:
        return "favourite_too_cool"
    return "different_range_same_anchor"


def slope_c_per_hour(rows: list[dict[str, str]]) -> float | None:
    points = [(utc(row["observed_at_utc"]), celsius(row.get("tmpf"))) for row in rows]
    points = [(moment, temp) for moment, temp in points if temp is not None]
    if len(points) < 2:
        return None
    origin = points[0][0]
    x = [(moment - origin).total_seconds() / 3600 for moment, _ in points]
    y = [temp for _, temp in points]
    xbar, ybar = statistics.fmean(x), statistics.fmean(y)
    denominator = sum((item - xbar) ** 2 for item in x)
    return None if denominator == 0 else sum((a - xbar) * (b - ybar) for a, b in zip(x, y)) / denominator


def feature_case(day: date, market: dict[str, str], observations: list[dict[str, str]], hour: int) -> dict[str, Any] | None:
    cutoff = local_cutoff(day, hour).astimezone(timezone.utc)
    start = local_cutoff(day, 0).astimezone(timezone.utc)
    today = [row for row in observations if start <= utc(row["observed_at_utc"]) <= cutoff and celsius(row.get("tmpf")) is not None]
    if not today:
        return None
    today.sort(key=lambda row: row["observed_at_utc"])
    latest = today[-1]
    latest_at = utc(latest["observed_at_utc"])
    latest_temp = celsius(latest.get("tmpf"))
    latest_dewpoint = celsius(latest.get("dwpf"))
    direction = as_float(latest.get("drct"))
    recent = [row for row in today if utc(row["observed_at_utc"]) >= cutoff - timedelta(hours=3)]
    temperatures = [celsius(row.get("tmpf")) for row in today]
    temperatures = [value for value in temperatures if value is not None]
    age_minutes = (cutoff - latest_at).total_seconds() / 60
    # The thresholds below are descriptive flags, not a fitted prediction model.
    return {
        "market_date": day.isoformat(),
        "won": market["won"],
        "favourite_bucket": market["selected_bucket"],
        "winning_bucket": market["winning_bucket"],
        "miss_direction": miss_direction(market["selected_bucket"], market["winning_bucket"], market["won"]),
        "favourite_price_cents": float(market["selected_price_cents"]),
        "favourite_lead_cents": float(market["favourite_lead_cents"]),
        "latest_metar_utc": latest["observed_at_utc"],
        "latest_metar_age_minutes": round(age_minutes, 1),
        "latest_metar": latest.get("metar", ""),
        "observation_count_before_cutoff": len(today),
        "latest_temperature_c": round(latest_temp, 2) if latest_temp is not None else None,
        "max_temperature_c_so_far": round(max(temperatures), 2),
        "net_warming_c": round(temperatures[-1] - temperatures[0], 2),
        "warming_slope_last_3h_c_per_hour": round(slope_c_per_hour(recent), 3) if slope_c_per_hour(recent) is not None else None,
        "dewpoint_depression_c": round(latest_temp - latest_dewpoint, 2) if latest_temp is not None and latest_dewpoint is not None else None,
        "wind_direction_degrees": direction,
        "wind_speed_kt": as_float(latest.get("sknt")),
        "cloudy_latest": cloudy(latest),
        "precipitation_seen_before_cutoff": any(precipitation(row) for row in today),
        "low_visibility_latest": (as_float(latest.get("vsby")) or math.inf) < 3.11,
        "e_se_wind_latest": sector(direction, 80, 170),
        "w_nw_wind_latest": sector(direction, 270, 350),
        "humid_latest": latest_temp is not None and latest_dewpoint is not None and latest_temp - latest_dewpoint <= 2,
        "weak_warming_last_3h": (slope_c_per_hour(recent) is not None and slope_c_per_hour(recent) <= 0.3),
    }


def mean(rows: Iterable[dict[str, Any]], field: str) -> float | None:
    values = [row[field] for row in rows if isinstance(row.get(field), (int, float)) and not isinstance(row[field], bool)]
    return round(statistics.fmean(values), 3) if values else None


def binary_summary(cases: list[dict[str, Any]], field: str) -> dict[str, Any]:
    groups: dict[bool, list[dict[str, Any]]] = defaultdict(list)
    for case in cases:
        groups[bool(case[field])].append(case)
    response: dict[str, Any] = {}
    for value, group in groups.items():
        hits = sum(case["won"] == "true" for case in group)
        response[str(value).lower()] = {"n": len(group), "hits": hits, "hit_rate": round(hits / len(group), 4)}
    return response


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input-dir", type=Path, default=Path("output"))
    parser.add_argument("--days", type=int, default=180)
    parser.add_argument("--hour", type=int, default=13)
    parser.add_argument("--cache", type=Path, default=Path("output/polymarket_qingdao_zsqd_metar_2026.csv"))
    parser.add_argument("--cases", type=Path, default=Path("output/polymarket_qingdao_1300_metar_cases_last_180_days.csv"))
    parser.add_argument("--report", type=Path, default=Path("output/polymarket_qingdao_1300_metar_failure_analysis_last_180_days.json"))
    args = parser.parse_args()
    market_days = load_common_13h_days(args.input_dir, args.days)
    first, last = min(market_days), max(market_days)
    start = local_cutoff(first, 0).astimezone(timezone.utc)
    end = local_cutoff(last, args.hour).astimezone(timezone.utc) + timedelta(minutes=1)
    observations = download_metar(start, end, args.cache)
    cases = [feature_case(day, market, observations, args.hour) for day, market in market_days.items()]
    cases = [case for case in cases if case is not None and case["latest_metar_age_minutes"] <= 90]
    write_csv(args.cases, cases)
    hits = [case for case in cases if case["won"] == "true"]
    misses = [case for case in cases if case["won"] == "false"]
    numeric_fields = [
        "latest_temperature_c", "max_temperature_c_so_far", "net_warming_c",
        "warming_slope_last_3h_c_per_hour", "dewpoint_depression_c", "wind_speed_kt",
    ]
    binary_fields = [
        "cloudy_latest", "precipitation_seen_before_cutoff", "low_visibility_latest",
        "e_se_wind_latest", "w_nw_wind_latest", "humid_latest", "weak_warming_last_3h",
    ]
    report = {
        "study": "Qingdao 13:00 favourite-bucket METAR diagnostic",
        "market_sample": {"common_complete_days": len(market_days), "metar_covered_days": len(cases), "excluded_for_stale_or_missing_metar": len(market_days) - len(cases)},
        "cutoff": "13:00 Asia/Shanghai; METAR observation time <= cutoff; latest report must be no more than 90 minutes old",
        "outcome": {"hits": len(hits), "misses": len(misses), "hit_rate": round(len(hits) / len(cases), 4)},
        "miss_direction": {
            label: sum(case["miss_direction"] == label for case in cases)
            for label in ("favourite_too_hot", "favourite_too_cool", "different_range_same_anchor")
        },
        "mean_features": {field: {"hit": mean(hits, field), "miss": mean(misses, field)} for field in numeric_fields},
        "hit_rate_by_observed_condition": {field: binary_summary(cases, field) for field in binary_fields},
        "interpretation_guardrails": [
            "Descriptive association only: this small, seasonally concentrated sample cannot establish that a METAR condition caused a market miss.",
            "The final daily temperature/settled bucket is used only as the hit-or-miss label, never as a feature.",
            "IEM is a historical METAR archive. It supplies observation time but not the original public-dissemination timestamp, so observed_at <= cutoff avoids weather-value look-ahead but cannot prove exact market availability at 13:00.",
            "The analysis uses ZSQD (Qingdao Jiaodong) only; it must match Polymarket's resolution station before using it for a trading decision.",
        ],
        "outputs": {"cases": str(args.cases.resolve()), "raw_metar_cache": str(args.cache.resolve())},
    }
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
