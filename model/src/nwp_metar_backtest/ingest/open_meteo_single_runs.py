"""Strict ECMWF single-run adapter.

The `run` parameter represents model initialisation, while availability is
derived separately from a conservative provider delay. This distinction is the
core protection against forecast-version leakage.
"""

import json
from datetime import datetime, timedelta, timezone
from typing import Any, Iterable
from urllib.parse import urlencode

from ..contracts import NwpForecastPoint
from ..storage import save_raw_artifact
from .http import fetch_bytes


ENDPOINT = "https://single-runs-api.open-meteo.com/v1/forecast"
# Open-Meteo's archived native 9 km IFS HRES single-run identifier. Do not use
# the newer `ecmwf_ifs025` label here: it does not expose the older HRES runs.
ECMWF_MODEL = "ecmwf_ifs"
DEFAULT_ECMWF_AVAILABILITY_DELAY = timedelta(hours=5)
HOURLY_FIELDS = "temperature_2m,cloud_cover,precipitation,wind_speed_10m"


def parse_utc(value: str) -> datetime:
    normalized = value.replace("Z", "+00:00")
    parsed = datetime.fromisoformat(normalized)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def build_url(latitude: float, longitude: float, run_initialized_at_utc: datetime) -> str:
    if run_initialized_at_utc.tzinfo is None:
        raise ValueError("run_initialized_at_utc must be timezone-aware")
    run = run_initialized_at_utc.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M")
    params = {
        "latitude": str(latitude),
        "longitude": str(longitude),
        "timezone": "UTC",
        "models": ECMWF_MODEL,
        "run": run,
        "hourly": HOURLY_FIELDS,
    }
    return f"{ENDPOINT}?{urlencode(params)}"


def normalize_payload(
    payload: dict[str, Any],
    station_icao: str,
    run_initialized_at_utc: datetime,
    availability_delay: timedelta = DEFAULT_ECMWF_AVAILABILITY_DELAY,
) -> tuple[NwpForecastPoint, ...]:
    run_at = run_initialized_at_utc.astimezone(timezone.utc)
    available_at = run_at + availability_delay
    hourly = payload.get("hourly")
    if not isinstance(hourly, dict):
        raise ValueError("Open-Meteo response has no hourly block")
    times = hourly.get("time")
    temperatures = hourly.get("temperature_2m")
    if not isinstance(times, list) or not isinstance(temperatures, list):
        raise ValueError("Open-Meteo response has no hourly temperature series")

    def at_index(key: str, index: int) -> float | None:
        values = hourly.get(key)
        if not isinstance(values, list) or index >= len(values):
            return None
        value = values[index]
        return float(value) if value is not None else None

    rows = []
    for index, valid_at in enumerate(times):
        if index >= len(temperatures) or temperatures[index] is None:
            continue
        rows.append(
            NwpForecastPoint(
                provider="open_meteo",
                model="ecmwf_ifs_hres",
                station_icao=station_icao,
                run_initialized_at_utc=run_at,
                run_available_at_utc=available_at,
                valid_at_utc=parse_utc(str(valid_at)),
                temperature_2m_c=float(temperatures[index]),
                cloud_cover_pct=at_index("cloud_cover", index),
                precipitation_mm=at_index("precipitation", index),
                wind_speed_mps=(at_index("wind_speed_10m", index) or 0.0) / 3.6
                if at_index("wind_speed_10m", index) is not None
                else None,
            )
        )
    if not rows:
        raise ValueError("Open-Meteo response contains no usable forecast points")
    return tuple(rows)


def fetch_run(
    station_icao: str,
    latitude: float,
    longitude: float,
    run_initialized_at_utc: datetime,
    availability_delay: timedelta = DEFAULT_ECMWF_AVAILABILITY_DELAY,
) -> tuple[NwpForecastPoint, ...]:
    url = build_url(latitude, longitude, run_initialized_at_utc)
    raw = fetch_bytes(url)
    save_raw_artifact("open_meteo_single_runs", "json", raw, url)
    return normalize_payload(json.loads(raw), station_icao, run_initialized_at_utc, availability_delay)


def as_records(rows: Iterable[NwpForecastPoint]) -> list[dict[str, Any]]:
    return [
        {
            "provider": row.provider,
            "model": row.model,
            "station_icao": row.station_icao,
            "run_initialized_at_utc": row.run_initialized_at_utc.isoformat(),
            "run_available_at_utc": row.run_available_at_utc.isoformat(),
            "valid_at_utc": row.valid_at_utc.isoformat(),
            "temperature_2m_c": row.temperature_2m_c,
            "cloud_cover_pct": row.cloud_cover_pct,
            "precipitation_mm": row.precipitation_mm,
            "wind_speed_mps": row.wind_speed_mps,
        }
        for row in rows
    ]
