#!/usr/bin/env python3
"""
Simple GeoVis China hourly basic forecast probe.

Examples:
  python3 temp/weather/geovis_hourly_basic_test.py --location 116.44355,39.9219
  python3 temp/weather/geovis_hourly_basic_test.py --location 110105 --save-json temp/weather/geovis_hourly_110105.json
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlencode
from urllib.request import Request, urlopen


API_URL = "https://api.open.geovisearth.com/v2/cn/hourly/basic"
DEFAULT_TOKEN = "1773b5754a36d8f057b2d284bd8030e2"
DEFAULT_LOCATION = "116.44355,39.9219"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Probe GeoVis China 24-hour hourly forecast API."
    )
    parser.add_argument(
        "--location",
        default=DEFAULT_LOCATION,
        help="County/district area code, or lon,lat such as 116.44355,39.9219.",
    )
    parser.add_argument(
        "--token",
        default=os.getenv("GEOVIS_TOKEN") or DEFAULT_TOKEN,
        help="GeoVis token. Defaults to GEOVIS_TOKEN env var, then repo fallback token.",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=20,
        help="HTTP timeout in seconds.",
    )
    parser.add_argument(
        "--save-json",
        default="",
        help="Optional path to save raw JSON response.",
    )
    parser.add_argument(
        "--show-all",
        action="store_true",
        help="Print all hourly rows instead of the first 8 only.",
    )
    return parser.parse_args()


def fetch_json(location: str, token: str, timeout: int) -> dict[str, Any]:
    query = urlencode({"location": location, "token": token})
    url = f"{API_URL}?{query}"
    request = Request(
        url,
        headers={
            "User-Agent": "poly-lite-geovis-probe/0.1",
            "Accept": "application/json",
        },
    )

    with urlopen(request, timeout=timeout) as response:
        charset = response.headers.get_content_charset() or "utf-8"
        return json.loads(response.read().decode(charset))


def normalize_rows(payload: dict[str, Any]) -> list[dict[str, Any]]:
    result = payload.get("result")
    if isinstance(result, dict):
        datas = result.get("datas")
        if isinstance(datas, list):
            return [row for row in datas if isinstance(row, dict)]

    datas = payload.get("datas")
    if isinstance(datas, list):
        return [row for row in datas if isinstance(row, dict)]

    return []


def format_fc_time(value: Any) -> str:
    if not isinstance(value, str):
        return str(value)
    if len(value) == 10 and value.isdigit():
        return f"{value[:4]}-{value[4:6]}-{value[6:8]} {value[8:10]}:00"
    return value


def save_json(path_text: str, payload: dict[str, Any]) -> Path:
    path = Path(path_text)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return path


def print_summary(payload: dict[str, Any], show_all: bool) -> None:
    rows = normalize_rows(payload)
    result = payload.get("result") if isinstance(payload.get("result"), dict) else {}
    status = payload.get("status")
    message = payload.get("message")
    request_time = payload.get("time") or payload.get("date", {}).get("time")
    area_code = payload.get("areaCode")
    path_text = payload.get("path")
    start = payload.get("start") or result.get("start")
    end = payload.get("end") or result.get("end")
    size = payload.get("size") or result.get("size")

    print(f"status      : {status}")
    if message:
        print(f"message     : {message}")
    print(f"requestTime : {request_time}")
    if area_code:
        print(f"areaCode    : {area_code}")
    if path_text:
        print(f"path        : {path_text}")
    if start or end:
        print(f"range       : {start} -> {end}")
    if size:
        print(f"size        : {size}")
    print(f"rows        : {len(rows)}")

    if not rows:
        print("\nNo hourly rows were found in the response.")
        return

    preview_rows = rows if show_all else rows[:8]
    print("\nHourly preview:")
    for index, row in enumerate(preview_rows, start=1):
        print(
            f"{index:02d}. fc_time={format_fc_time(row.get('fc_time'))} "
            f"wp={row.get('wp')} "
            f"tem={row.get('tem')}C "
            f"real_tem={row.get('real_tem')}C "
            f"ws={row.get('ws')}m/s "
            f"wd={row.get('wd_desc') or row.get('wd')} "
            f"rh={row.get('rh')}% "
            f"pre={row.get('pre')}mm "
            f"vis={row.get('vis')}m"
        )


def main() -> int:
    args = parse_args()
    try:
        payload = fetch_json(args.location, args.token, args.timeout)
    except Exception as exc:  # noqa: BLE001
        print(f"Request failed: {exc}", file=sys.stderr)
        return 1

    print_summary(payload, show_all=args.show_all)

    if args.save_json:
        output_path = save_json(args.save_json, payload)
        print(f"\nSaved raw JSON to: {output_path}")

    if payload.get("status") not in (0, "0"):
        print("\nAPI returned a non-zero status.", file=sys.stderr)
        return 2

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
