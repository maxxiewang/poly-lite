#!/usr/bin/env python3
from __future__ import annotations

import json
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import URLError


API_URL = "https://aviationweather.gov/api/data/metar"
STATIONS = ["ZBTJ", "ZBSN"]
LOOKBACK_HOURS = 48
OUTPUT_DIR = Path(__file__).resolve().parent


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


def fetch_payload() -> list[dict]:
    query = urllib.parse.urlencode(
        {
            "ids": ",".join(STATIONS),
            "format": "json",
            "hours": LOOKBACK_HOURS,
        }
    )
    url = f"{API_URL}?{query}"
    request = urllib.request.Request(url, headers={"User-Agent": "poly-lite-recent-metar/0.1"})

    last_error: Exception | None = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                payload = json.load(response)
            if not isinstance(payload, list):
                raise RuntimeError(f"Unexpected payload type: {type(payload).__name__}")
            return payload
        except (URLError, TimeoutError, RuntimeError) as error:
            last_error = error
            if attempt < 2:
                time.sleep(2 * (attempt + 1))

    raise RuntimeError(f"Failed to fetch METAR payload: {last_error}")


def build_output(payload: list[dict]) -> dict[str, list[dict[str, str]]]:
    grouped: dict[str, list[dict[str, str]]] = {station: [] for station in STATIONS}

    for item in payload:
        station = str(item.get("icaoId", "") or "").upper()
        if station not in grouped:
            continue

        observed_at = normalize_obs_time(item.get("obsTime") or item.get("reportTime"))
        if observed_at is None:
            continue

        raw_text = str(item.get("rawOb", "") or "").strip()
        if not raw_text:
            continue

        grouped[station].append(
            {
                "observed_at_utc": observed_at.isoformat(),
                "raw_text": raw_text,
            }
        )

    for station, rows in grouped.items():
        rows.sort(key=lambda row: row["observed_at_utc"], reverse=True)
        grouped[station] = rows[:8]

    return grouped


def main() -> None:
    payload = fetch_payload()
    grouped = build_output(payload)
    timestamp = datetime.now().strftime("%Y-%m-%dT%H-%M-%S")
    output_path = OUTPUT_DIR / f"zbtj_zbsn_recent_metars_{timestamp}.txt"

    lines: list[str] = []
    lines.append(f"generated_at_utc: {datetime.now(timezone.utc).isoformat()}")
    lines.append(f"source: {API_URL}")
    lines.append("")

    for station in STATIONS:
        lines.append(station)
        if grouped[station]:
            for row in grouped[station]:
                lines.append(row["raw_text"])
        else:
            lines.append("(no METAR returned)")
        lines.append("")

    output_path.write_text("\n".join(lines).rstrip() + "\n", encoding="utf-8")

    print(f"saved: {output_path}")
    for station in STATIONS:
        print(f"{station}: {len(grouped[station])} rows")


if __name__ == "__main__":
    main()
