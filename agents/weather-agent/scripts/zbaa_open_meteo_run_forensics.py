#!/usr/bin/env python3
"""Freeze and compare Open-Meteo ECMWF response versions for ZBAA.

This is a local diagnostic utility only. It does not publish a Weather Agent
decision. The normal ``/v1/ecmwf`` response has no ECMWF run identifier, so
this script saves the complete response, request URL, retrieval time and
SHA-256. It also tries explicitly pinned Single Runs candidates and records
their success or failure; a 400 is evidence that the provider did not expose
that requested run through that endpoint at the freeze time.

Example:
  .venv/bin/python scripts/zbaa_open_meteo_run_forensics.py \
    --output /tmp/zbaa-open-meteo-run-forensics.json
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx


LATITUDE = 40.082
LONGITUDE = 116.603
TIMEZONE_NAME = "Asia/Shanghai"
GENERIC_ENDPOINT = "https://api.open-meteo.com/v1/ecmwf"
SINGLE_RUNS_ENDPOINT = "https://single-runs-api.open-meteo.com/v1/forecast"
FIELDS = "temperature_2m,cloud_cover,wind_speed_10m,wind_direction_10m,precipitation"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path, help="Local JSON snapshot to create.")
    return parser.parse_args()


def canonical_json(payload: Any) -> bytes:
    return json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


async def fetch(client: httpx.AsyncClient, endpoint: str, params: dict[str, str]) -> dict[str, Any]:
    response = await client.get(endpoint, params=params)
    try:
        payload: Any = response.json()
    except ValueError:
        payload = {"non_json_body": response.text}
    return {
        "status_code": response.status_code,
        "request_url": str(response.url),
        "response_sha256": hashlib.sha256(canonical_json(payload)).hexdigest(),
        "response": payload,
    }


def rows(payload: dict[str, Any]) -> dict[str, dict[str, Any]]:
    hourly = payload.get("hourly")
    if not isinstance(hourly, dict) or not isinstance(hourly.get("time"), list):
        return {}
    result: dict[str, dict[str, Any]] = {}
    for index, valid_at in enumerate(hourly["time"]):
        result[str(valid_at)] = {
            field: values[index]
            for field in FIELDS.split(",")
            if isinstance((values := hourly.get(field)), list) and index < len(values)
        }
    return result


def compare(generic: dict[str, Any], candidate: dict[str, Any]) -> dict[str, Any] | None:
    if generic["status_code"] != 200 or candidate["status_code"] != 200:
        return None
    generic_rows = rows(generic["response"])
    candidate_rows = rows(candidate["response"])
    common = sorted(set(generic_rows) & set(candidate_rows))
    if not common:
        return {"common_hour_count": 0}
    per_field = {}
    for field in FIELDS.split(","):
        pairs = [(generic_rows[time].get(field), candidate_rows[time].get(field)) for time in common]
        comparable = [(left, right) for left, right in pairs if left is not None and right is not None]
        per_field[field] = {
            "comparable_count": len(comparable),
            "equal_count": sum(left == right for left, right in comparable),
        }
    return {
        "common_hour_count": len(common),
        "first_common_local_time": common[0],
        "last_common_local_time": common[-1],
        "per_field": per_field,
        "first_three_differences": [
            {
                "local_time": time,
                "generic": generic_rows[time],
                "candidate": candidate_rows[time],
            }
            for time in common
            if generic_rows[time] != candidate_rows[time]
        ][:3],
    }


async def run() -> dict[str, Any]:
    frozen_at = datetime.now(timezone.utc)
    previous_12z = (frozen_at - timedelta(days=1)).replace(hour=12, minute=0, second=0, microsecond=0)
    current_00z = frozen_at.replace(hour=0, minute=0, second=0, microsecond=0)
    current_06z = frozen_at.replace(hour=6, minute=0, second=0, microsecond=0)
    base = {
        "latitude": str(LATITUDE),
        "longitude": str(LONGITUDE),
        "timezone": TIMEZONE_NAME,
        "hourly": FIELDS,
        "forecast_hours": "48",
    }
    generic_params = {key: value for key, value in base.items() if key != "forecast_hours"}
    generic_params["forecast_days"] = "2"
    candidates = [
        ("ecmwf_ifs025_previous_12z", "ecmwf_ifs025", previous_12z),
        ("ecmwf_ifs025_current_00z", "ecmwf_ifs025", current_00z),
        ("ecmwf_ifs025_current_06z", "ecmwf_ifs025", current_06z),
        ("ecmwf_ifs_hres_current_00z", "ecmwf_ifs", current_00z),
        ("ecmwf_ifs_hres_current_06z", "ecmwf_ifs", current_06z),
    ]
    async with httpx.AsyncClient(timeout=30) as client:
        generic = await fetch(client, GENERIC_ENDPOINT, generic_params)
        pinned = {}
        for label, model, run_at in candidates:
            pinned[label] = await fetch(
                client,
                SINGLE_RUNS_ENDPOINT,
                {
                    **base,
                    "models": model,
                    "run": run_at.strftime("%Y-%m-%dT%H:%M"),
                },
            )
    return {
        "report_type": "LOCAL_DIAGNOSTIC_ONLY",
        "station": "ZBAA",
        "frozen_at_utc": frozen_at.isoformat(),
        "generic_latest": generic,
        "pinned_single_runs": pinned,
        "comparisons_with_generic": {
            label: compare(generic, response) for label, response in pinned.items()
        },
        "conclusion_limit": (
            "The generic endpoint does not expose run metadata. A mismatch with a pinned "
            "candidate rules out byte-for-byte/path equality with that candidate, but cannot "
            "by itself identify another run. Confirming a specific 0.25-degree run requires "
            "the corresponding ECMWF Open Data GRIB or a successful pinned ecmwf_ifs025 response."
        ),
    }


def main() -> None:
    args = parse_args()
    report = asyncio.run(run())
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote Open-Meteo ECMWF forensic snapshot: {args.output}")


if __name__ == "__main__":
    main()
