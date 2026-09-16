#!/usr/bin/env python3
"""Replay the United States Fahrenheit weather archives with the standard rule.

This is a thin, auditable runner around
``backtest_polymarket_weather_hybrid_threshold_grid.py``.  It deliberately
does not convert Fahrenheit temperature buckets to Celsius: the strategy ranks
YES prices across a market day's mutually exclusive buckets, so the temperature
unit is an archive-integrity property rather than a strategy input.

Every city uses its own IANA timezone.  The runner fixes the shared research
standard at local 10:00--17:00 in five-minute steps, 60--85 cent thresholds,
five-minute panel freshness, one USD nominal displayed-price proxy PnL, and
the earlier of local 17:00 or actual closedTime as monitoring cutoff.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import subprocess
import sys
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_ARCHIVE_DIR = ROOT / "output" / "weather"
GENERIC_RUNNER = ROOT / "scripts" / "backtest_polymarket_weather_hybrid_threshold_grid.py"
CHECKPOINT_TIMES = ",".join(
    [f"{hour:02d}:{minute:02d}" for hour in range(10, 17) for minute in range(0, 60, 5)] + ["17:00"]
)
PRICE_THRESHOLDS_CENTS = ",".join(str(value) for value in range(60, 86))
FAHRENHEIT_MARKER = re.compile(r"°\s*F\b|\bFahrenheit\b", re.IGNORECASE)


@dataclass(frozen=True)
class UsCity:
    city_id: int
    city: str
    slug: str
    timezone: str


US_CITIES: tuple[UsCity, ...] = (
    UsCity(27, "NYC", "nyc", "America/New_York"),
    UsCity(28, "Miami", "miami", "America/New_York"),
    UsCity(29, "Atlanta", "atlanta", "America/New_York"),
    UsCity(30, "Chicago", "chicago", "America/Chicago"),
    UsCity(31, "Austin", "austin", "America/Chicago"),
    UsCity(32, "Dallas", "dallas", "America/Chicago"),
    UsCity(33, "Houston", "houston", "America/Chicago"),
    UsCity(35, "Denver", "denver", "America/Denver"),
    UsCity(36, "Los Angeles", "los_angeles", "America/Los_Angeles"),
    UsCity(37, "San Francisco", "san_francisco", "America/Los_Angeles"),
    UsCity(38, "Seattle", "seattle", "America/Los_Angeles"),
)


def parse_cities(value: str) -> list[UsCity]:
    lookup = {
        key.casefold(): city
        for city in US_CITIES
        for key in (str(city.city_id), city.city, city.slug)
    }
    selected: list[UsCity] = []
    for raw in value.split(","):
        key = raw.strip().casefold()
        if not key:
            continue
        if key == "all":
            selected.extend(US_CITIES)
            continue
        if key not in lookup:
            valid = ", ".join(city.slug for city in US_CITIES)
            raise argparse.ArgumentTypeError(f"unknown US city {raw!r}; use one of: {valid}")
        selected.append(lookup[key])
    if not selected:
        raise argparse.ArgumentTypeError("at least one US city is required")
    return list(dict.fromkeys(selected))


def archive_paths(archive_dir: Path, city: UsCity) -> tuple[Path, Path]:
    prefix = archive_dir / f"polymarket_{city.slug}_temperature"
    return (
        prefix.with_name(prefix.name + "_markets_closed_time_full.csv"),
        prefix.with_name(prefix.name + "_price_history_1m_closed_time_full.csv"),
    )


def fahrenheit_audit(markets_path: Path) -> dict[str, Any]:
    """Verify that every archived bucket label declares Fahrenheit."""
    market_dates: set[str] = set()
    total_rows = 0
    invalid_titles: list[str] = []
    with markets_path.open(encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            total_rows += 1
            market_dates.add(row.get("market_date", ""))
            title = row.get("bucket_title", "")
            if not FAHRENHEIT_MARKER.search(title) and title not in invalid_titles:
                invalid_titles.append(title)
    return {
        "expected_temperature_unit": "F",
        "bucket_rows": total_rows,
        "market_dates": len(market_dates - {""}),
        "invalid_bucket_titles": invalid_titles[:10],
        "valid": not invalid_titles,
    }


def output_paths(output_dir: Path, city: UsCity) -> tuple[Path, Path, Path]:
    base = output_dir / f"polymarket_{city.slug}_5m_threshold_60_85_closed_time_full_archive"
    return base.with_suffix(".csv"), base.with_suffix(".summary.json"), base.with_name(base.name + "_grid.csv")


def run_city(city: UsCity, archive_dir: Path, output_dir: Path, dry_run: bool) -> dict[str, Any]:
    markets_path, prices_path = archive_paths(archive_dir, city)
    result: dict[str, Any] = {"city": asdict(city), "markets_archive": str(markets_path), "price_archive": str(prices_path)}
    if not markets_path.is_file() or not prices_path.is_file():
        result["status"] = "archive_missing"
        result["missing_paths"] = [str(path) for path in (markets_path, prices_path) if not path.is_file()]
        return result

    unit_audit = fahrenheit_audit(markets_path)
    result["fahrenheit_audit"] = unit_audit
    if not unit_audit["valid"]:
        result["status"] = "temperature_unit_mismatch"
        return result

    detail_path, summary_path, grid_path = output_paths(output_dir, city)
    result["outputs"] = {"detail": str(detail_path), "summary": str(summary_path), "grid": str(grid_path)}
    if dry_run:
        result["status"] = "ready"
        return result

    command = [
        sys.executable, str(GENERIC_RUNNER),
        "--city", city.city,
        "--market-archive", str(markets_path),
        "--price-archive", str(prices_path),
        "--timezone", city.timezone,
        "--checkpoint-times", CHECKPOINT_TIMES,
        "--thresholds-cents", PRICE_THRESHOLDS_CENTS,
        "--fidelity", "1",
        "--max-staleness-minutes", "5",
        "--output", str(detail_path),
        "--summary-output", str(summary_path),
        "--grid-output", str(grid_path),
    ]
    subprocess.run(command, check=True)
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    summary["temperature_unit"] = "F"
    summary["temperature_unit_validation"] = unit_audit
    summary["us_fahrenheit_runner"] = {
        "city_id": city.city_id,
        "timezone": city.timezone,
        "checkpoint_local_times": "10:00-17:00 every 5 minutes",
        "threshold_cents": "60-85 step 1",
    }
    summary_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    result["status"] = "completed"
    result["selected"] = summary["selected_by_full_sample_stake_proxy_pnl"]
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cities", type=parse_cities, default=list(US_CITIES), help="Comma-separated city id, name, or slug; default: all US cities")
    parser.add_argument("--archive-dir", type=Path, default=DEFAULT_ARCHIVE_DIR)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_ARCHIVE_DIR)
    parser.add_argument("--dry-run", action="store_true", help="Validate F° archives and print the planned jobs without replaying")
    parser.add_argument("--allow-missing", action="store_true", help="Return success even if a selected archive is missing or not Fahrenheit")
    args = parser.parse_args()

    results = [run_city(city, args.archive_dir, args.output_dir, args.dry_run) for city in args.cities]
    print(json.dumps({"jobs": results}, ensure_ascii=False, indent=2))
    failed = [row for row in results if row["status"] in {"archive_missing", "temperature_unit_mismatch"}]
    return 0 if not failed or args.allow_missing else 1


if __name__ == "__main__":
    raise SystemExit(main())
