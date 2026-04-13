#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import re
import subprocess
from pathlib import Path


ROOT = Path("/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data")
POLY_SCRIPT = ROOT / "temp/weather/polymarket_beijing_april_settlement_experiment.py"
METAR_SCRIPT = ROOT / "temp/weather/zbaa_metar_daily_max_experiment.py"


def run(cmd: list[str]) -> str:
    result = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, check=True)
    return result.stdout


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Compare Polymarket weather settlement buckets with METAR daily max temperatures."
    )
    parser.add_argument("--city", default="beijing", help="Polymarket city slug, e.g. beijing or chengdu")
    parser.add_argument("--station", default="ZBAA", help="METAR ICAO station id, e.g. ZBAA or ZUUU")
    parser.add_argument("--start", default="2026-04-01", help="Start date in YYYY-MM-DD")
    parser.add_argument("--end", default="2026-04-12", help="End date in YYYY-MM-DD")
    parser.add_argument("--month", default="2026-04", help="Month filter passed to the METAR script, format YYYY-MM")
    parser.add_argument("--hours", default="720", help="Lookback hours passed to the METAR script")
    return parser.parse_args()


def parse_metar(stdout: str) -> dict[str, float]:
    rows: dict[str, float] = {}
    in_table = False
    for line in stdout.splitlines():
        if line.strip() == "daily_max_temp_c":
            in_table = True
            continue
        if not in_table:
            continue
        parts = line.strip().split()
        if len(parts) != 2:
            continue
        day, temp = parts
        rows[day] = float(temp)
    return rows


def parse_polymarket(stdout: str) -> dict[str, dict[str, str]]:
    rows: dict[str, dict[str, str]] = {}
    for line in stdout.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        item = json.loads(line)
        rows[item["day"]] = item
    return rows


def classify(bucket: str | None, metar_temp: float | None) -> str:
    if bucket is None:
        return "no_bucket"
    if metar_temp is None:
        return "metar_missing"

    exact = re.fullmatch(r"(-?\d+)°C", bucket)
    if exact:
        return "exact_match" if float(exact.group(1)) == metar_temp else "mismatch"

    upper = re.fullmatch(r"(-?\d+)°C or below", bucket)
    if upper:
        return "range_match" if metar_temp <= float(upper.group(1)) else "range_mismatch"

    lower = re.fullmatch(r"(-?\d+)°C or higher", bucket)
    if lower:
        return "range_match" if metar_temp >= float(lower.group(1)) else "range_mismatch"

    return "unparsed_bucket"


def main() -> int:
    args = parse_args()
    poly_stdout = run(
        [
            "python3",
            str(POLY_SCRIPT),
            "--city",
            args.city,
            "--start",
            args.start,
            "--end",
            args.end,
            "--timeout",
            "10",
            "--retries",
            "1",
        ]
    )
    metar_stdout = run(
        [
            "python3",
            str(METAR_SCRIPT),
            "--station",
            args.station,
            "--month",
            args.month,
            "--hours",
            args.hours,
        ]
    )

    poly = parse_polymarket(poly_stdout)
    metar = parse_metar(metar_stdout)

    print("day,polymarket_bucket,metar_daily_max_c,status")
    for day in sorted(poly):
        bucket = poly[day].get("winning_bucket")
        metar_temp = metar.get(day)
        status = classify(bucket, metar_temp)
        metar_value = "" if metar_temp is None else f"{metar_temp:.1f}"
        print(f"{day},{bucket or ''},{metar_value},{status}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
