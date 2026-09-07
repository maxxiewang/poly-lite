#!/usr/bin/env python3
"""Return a ZBAA ECMWF Open Data run in an Open-Meteo-like hourly JSON shape.

This is a local diagnostic adapter, not a formal Weather Agent provider.  It
pins one ECMWF IFS 0.25-degree run, downloads only named GRIB messages via the
published index and HTTP byte ranges, and records source provenance.  The JSON
uses Open-Meteo hourly field names so existing path-comparison code can consume
it, while ``_ecmwf_open_data`` preserves facts that Open-Meteo's generic
endpoint does not expose (run, publication time, raw parameters and gaps).

Example (after the requested run is published):

  .venv/bin/python scripts/ecmwf_open_data_open_meteo_adapter.py \
    --run-utc 2026-09-07T06:00:00+00:00 --forecast-hours 12 \
    --output /tmp/zbaa-ecmwf-open-data-06z.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import httpx


STATION = "ZBAA"
LATITUDE = 40.082
LONGITUDE = 116.603
LOCAL_TIMEZONE = ZoneInfo("Asia/Shanghai")
PRIMARY_ROOT = "https://data.ecmwf.int/forecasts"
MIRROR_ROOT = "https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com"


@dataclass(frozen=True)
class RawField:
    parameter: str
    level_type: str | None = None
    level: str | None = None


# The output field names deliberately follow the Open-Meteo API. A value is
# only populated when the original GRIB parameter makes that mapping defensible.
RAW_FIELDS: dict[str, RawField] = {
    "temperature_2m": RawField("2t"),
    "dew_point_2m": RawField("2d"),
    "wind_u_10m": RawField("10u"),
    "wind_v_10m": RawField("10v"),
    "wind_gusts_10m": RawField("10fg"),
    "precipitation_total": RawField("tp"),
    "showers_total": RawField("cp"),
    "snowfall_water_equivalent": RawField("sf"),
    "cloud_cover": RawField("tcc"),
    "cloud_cover_low": RawField("lcc"),
    "cloud_cover_mid": RawField("mcc"),
    "cloud_cover_high": RawField("hcc"),
    "pressure_msl": RawField("msl"),
    "surface_pressure": RawField("sp"),
    "shortwave_energy": RawField("ssrd"),
    "direct_energy": RawField("fdir"),
    "cape": RawField("cape"),
    "boundary_layer_height": RawField("blh"),
    "soil_moisture_layer_1": RawField("swvl1"),
    "temperature_850hPa": RawField("t", "pl", "850"),
    "relative_humidity_850hPa": RawField("r", "pl", "850"),
    "wind_u_850hPa": RawField("u", "pl", "850"),
    "wind_v_850hPa": RawField("v", "pl", "850"),
}

OUTPUT_UNITS = {
    "time": "iso8601",
    "temperature_2m": "°C",
    "relative_humidity_2m": "%",
    "dew_point_2m": "°C",
    "precipitation": "mm",
    "rain": "mm",
    "showers": "mm",
    "snowfall": "cm",
    "weather_code": "wmo code",
    "cloud_cover": "%",
    "cloud_cover_low": "%",
    "cloud_cover_mid": "%",
    "cloud_cover_high": "%",
    "pressure_msl": "hPa",
    "surface_pressure": "hPa",
    "wind_speed_10m": "km/h",
    "wind_direction_10m": "°",
    "wind_gusts_10m": "km/h",
    "shortwave_radiation": "W/m²",
    "direct_radiation": "W/m²",
    "diffuse_radiation": "W/m²",
    "cape": "J/kg",
    "boundary_layer_height": "m",
    "soil_moisture_0_to_1cm": "m³/m³",
    "temperature_850hPa": "°C",
    "relative_humidity_850hPa": "%",
    "wind_speed_850hPa": "km/h",
    "wind_direction_850hPa": "°",
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-utc", required=True, type=datetime.fromisoformat)
    parser.add_argument("--forecast-hours", type=int, default=6)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    if args.run_utc.tzinfo is None:
        parser.error("--run-utc must include a UTC offset, e.g. +00:00")
    if not 0 <= args.forecast_hours <= 90:
        parser.error("--forecast-hours must be between 0 and 90")
    return args


def canonical_run(value: datetime) -> datetime:
    return value.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)


def stem(root: str, run: datetime, step: int) -> str:
    token = run.strftime("%Y%m%d%H")
    return f"{root}/{run:%Y%m%d}/{run:%H}z/ifs/0p25/oper/{token}0000-{step}h-oper-fc"


def parse_publication(value: str | None) -> datetime | None:
    if not value:
        return None
    parsed = parsedate_to_datetime(value)
    return parsed.astimezone(timezone.utc) if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def find_entry(entries: list[dict[str, Any]], wanted: RawField) -> dict[str, Any] | None:
    for entry in entries:
        if str(entry.get("param")) != wanted.parameter:
            continue
        if wanted.level_type is not None and str(entry.get("levtype")) != wanted.level_type:
            continue
        if wanted.level is not None and str(entry.get("levelist")) != wanted.level:
            continue
        return entry
    return None


def wind_speed_and_direction(u: float | None, v: float | None) -> tuple[float | None, int | None]:
    if u is None or v is None:
        return None, None
    speed = math.hypot(u, v) * 3.6
    direction = (math.degrees(math.atan2(-u, -v)) + 360) % 360
    return round(speed, 1), int(round(direction)) % 360


def relative_humidity(temperature_c: float | None, dew_point_c: float | None) -> int | None:
    if temperature_c is None or dew_point_c is None:
        return None
    # Magnus formula, matching the usual meteorological conversion rather than
    # treating an unavailable GRIB RH field as zero.
    numerator = math.exp((17.625 * dew_point_c) / (243.04 + dew_point_c))
    denominator = math.exp((17.625 * temperature_c) / (243.04 + temperature_c))
    return max(0, min(100, int(round(100 * numerator / denominator))))


def kelvin_to_celsius(value: float | None) -> float | None:
    return round(value - 273.15, 1) if value is not None else None


def pressure_to_hpa(value: float | None) -> float | None:
    return round(value / 100, 1) if value is not None else None


def fraction_to_percent(value: float | None) -> int | None:
    return int(round(100 * value)) if value is not None else None


def energy_to_hourly_watts(current: float | None, previous: float | None) -> float | None:
    if current is None or previous is None:
        return None
    # ECMWF ssrd/fdir are accumulated energy from run start. The hourly mean
    # flux is the increment divided by a one-hour interval, never the raw total.
    return round(max(0.0, current - previous) / 3600, 1)


def interpolate_raw_values(
    left: dict[str, Any], right: dict[str, Any], fraction: float
) -> dict[str, Any]:
    """Linearly interpolate state/accumulation values between native 3h fields."""
    result: dict[str, Any] = {}
    for field in RAW_FIELDS:
        first, second = left.get(field), right.get(field)
        result[field] = (
            first + (second - first) * fraction
            if isinstance(first, (int, float)) and isinstance(second, (int, float))
            else None
        )
    return result


class OpenDataClient:
    def __init__(self) -> None:
        self.client = httpx.Client(timeout=45, follow_redirects=False)

    def close(self) -> None:
        self.client.close()

    def get(self, suffix: str, *, headers: dict[str, str] | None = None) -> httpx.Response:
        errors: list[str] = []
        for root in (PRIMARY_ROOT, MIRROR_ROOT):
            response = self.client.get(f"{root}/{suffix}", headers=headers)
            if response.status_code in {429, 503}:
                errors.append(f"{root}: HTTP {response.status_code}")
                continue
            response.raise_for_status()
            return response
        raise RuntimeError("ECMWF Open Data throttled both endpoints: " + "; ".join(errors))


def suffix_for(run: datetime, step: int, extension: str) -> str:
    token = run.strftime("%Y%m%d%H")
    return f"{run:%Y%m%d}/{run:%H}z/ifs/0p25/oper/{token}0000-{step}h-oper-fc{extension}"


def decode_message(data: bytes, *, run: datetime, step: int, expected: RawField) -> dict[str, Any]:
    import eccodes

    handle = eccodes.codes_new_from_message(data)
    try:
        actual_run = f"{int(eccodes.codes_get(handle, 'dataDate')):08d}{int(eccodes.codes_get(handle, 'dataTime')):04d}"
        if actual_run != run.strftime("%Y%m%d%H%M"):
            raise ValueError("GRIB run does not match the pinned run")
        if int(eccodes.codes_get(handle, "endStep")) != step:
            raise ValueError("GRIB lead time does not match the requested step")
        if str(eccodes.codes_get(handle, "shortName")) != expected.parameter:
            raise ValueError("GRIB parameter does not match the requested index entry")
        nearest = eccodes.codes_grib_find_nearest(handle, LATITUDE, LONGITUDE, npoints=1)[0]
        return {
            "value": float(nearest["value"]),
            "units": str(eccodes.codes_get(handle, "units")),
            "grid_latitude": float(nearest["lat"]),
            "grid_longitude": float(nearest["lon"]),
            "distance_km": round(float(nearest["distance"]), 3),
        }
    finally:
        eccodes.codes_release(handle)


def fetch_step(client: OpenDataClient, run: datetime, step: int) -> tuple[dict[str, Any], dict[str, Any]]:
    index_suffix = suffix_for(run, step, ".index")
    index_response = client.get(index_suffix)
    entries = [json.loads(line) for line in index_response.text.splitlines() if line.strip()]
    values: dict[str, Any] = {}
    sources: dict[str, Any] = {}
    for output_name, wanted in RAW_FIELDS.items():
        entry = find_entry(entries, wanted)
        if entry is None:
            values[output_name] = None
            continue
        offset, length = int(entry["_offset"]), int(entry["_length"])
        range_value = f"bytes={offset}-{offset + length - 1}"
        grib_suffix = suffix_for(run, step, ".grib2")
        response = client.get(grib_suffix, headers={"Range": range_value})
        if response.status_code != 206:
            raise ValueError(f"ECMWF Open Data did not honour bounded range for {output_name}")
        decoded = decode_message(response.content, run=run, step=step, expected=wanted)
        values[output_name] = decoded["value"]
        sources[output_name] = {
            "parameter": wanted.parameter,
            "level_type": wanted.level_type,
            "level": wanted.level,
            "url": str(response.url),
            "range": response.headers.get("content-range"),
            "last_modified": response.headers.get("last-modified"),
            "sha256": hashlib.sha256(response.content).hexdigest(),
            **decoded,
        }
    return values, {
        "index_url": str(index_response.url),
        "index_last_modified": index_response.headers.get("last-modified"),
        "fields": sources,
    }


def append_hourly(output: dict[str, list[Any]], values: dict[str, Any], prior: dict[str, Any] | None, valid_at: datetime) -> None:
    temp = kelvin_to_celsius(values["temperature_2m"])
    dew = kelvin_to_celsius(values["dew_point_2m"])
    wind_speed, wind_direction = wind_speed_and_direction(values["wind_u_10m"], values["wind_v_10m"])
    wind850_speed, wind850_direction = wind_speed_and_direction(values["wind_u_850hPa"], values["wind_v_850hPa"])
    prior = prior or {}
    shortwave = energy_to_hourly_watts(values["shortwave_energy"], prior.get("shortwave_energy"))
    direct = energy_to_hourly_watts(values["direct_energy"], prior.get("direct_energy"))
    output["time"].append(valid_at.astimezone(LOCAL_TIMEZONE).strftime("%Y-%m-%dT%H:%M"))
    output["temperature_2m"].append(temp)
    output["relative_humidity_2m"].append(relative_humidity(temp, dew))
    output["dew_point_2m"].append(dew)
    output["precipitation"].append(
        round(max(0.0, values["precipitation_total"] - prior["precipitation_total"]) * 1000, 2)
        if values["precipitation_total"] is not None and prior.get("precipitation_total") is not None else None
    )
    # Open Data does not provide a reliably equivalent rain/snow phase split or
    # WMO weather code in this compact public request. Keep the contract, but
    # preserve the gap instead of inventing a value.
    output["rain"].append(None)
    output["showers"].append(
        round(max(0.0, values["showers_total"] - prior["showers_total"]) * 1000, 2)
        if values["showers_total"] is not None and prior.get("showers_total") is not None else None
    )
    output["snowfall"].append(None)
    output["weather_code"].append(None)
    for field in ("cloud_cover", "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high"):
        output[field].append(fraction_to_percent(values[field]))
    output["pressure_msl"].append(pressure_to_hpa(values["pressure_msl"]))
    output["surface_pressure"].append(pressure_to_hpa(values["surface_pressure"]))
    output["wind_speed_10m"].append(wind_speed)
    output["wind_direction_10m"].append(wind_direction)
    output["wind_gusts_10m"].append(round(values["wind_gusts_10m"] * 3.6, 1) if values["wind_gusts_10m"] is not None else None)
    output["shortwave_radiation"].append(shortwave)
    output["direct_radiation"].append(direct)
    output["diffuse_radiation"].append(round(shortwave - direct, 1) if shortwave is not None and direct is not None else None)
    output["cape"].append(round(values["cape"], 1) if values["cape"] is not None else None)
    output["boundary_layer_height"].append(round(values["boundary_layer_height"], 1) if values["boundary_layer_height"] is not None else None)
    output["soil_moisture_0_to_1cm"].append(None)
    output["temperature_850hPa"].append(kelvin_to_celsius(values["temperature_850hPa"]))
    output["relative_humidity_850hPa"].append(round(values["relative_humidity_850hPa"], 1) if values["relative_humidity_850hPa"] is not None else None)
    output["wind_speed_850hPa"].append(wind850_speed)
    output["wind_direction_850hPa"].append(wind850_direction)


def build_report(run: datetime, forecast_hours: int) -> dict[str, Any]:
    hourly = {field: [] for field in OUTPUT_UNITS}
    source_steps: list[dict[str, Any]] = []
    native_values: dict[int, dict[str, Any]] = {}
    previous: dict[str, Any] | None = None
    # Public 0p25 IFS Open Data files used here are available at 3-hourly
    # steps. Fetch the next native step so the Open-Meteo-compatible hourly
    # output can be interpolated through the requested final hour.
    max_native_step = int(math.ceil(forecast_hours / 3) * 3)
    client = OpenDataClient()
    try:
        for step in range(0, max_native_step + 1, 3):
            values, source = fetch_step(client, run, step)
            native_values[step] = values
            source_steps.append({"lead_hours": step, "valid_at_utc": (run + timedelta(hours=step)).isoformat(), **source})
    finally:
        client.close()
    for hour in range(forecast_hours + 1):
        lower_step = (hour // 3) * 3
        upper_step = min(lower_step + 3, max_native_step)
        if lower_step == upper_step:
            values = native_values[lower_step]
        else:
            values = interpolate_raw_values(
                native_values[lower_step], native_values[upper_step], (hour - lower_step) / 3
            )
        append_hourly(hourly, values, previous, run + timedelta(hours=hour))
        previous = values
    publication_times = [
        parsed
        for source in source_steps
        for raw in [source.get("index_last_modified")] + [item.get("last_modified") for item in source["fields"].values()]
        if (parsed := parse_publication(raw)) is not None
    ]
    first_grid = next((item for step in source_steps for item in step["fields"].values()), None)
    return {
        "latitude": first_grid.get("grid_latitude") if first_grid else None,
        "longitude": first_grid.get("grid_longitude") if first_grid else None,
        "elevation": None,
        "generationtime_ms": None,
        "utc_offset_seconds": 8 * 3600,
        "timezone": "Asia/Shanghai",
        "timezone_abbreviation": "GMT+8",
        "hourly_units": OUTPUT_UNITS,
        "hourly": hourly,
        "_ecmwf_open_data": {
            "station": STATION,
            "requested_coordinates": {"latitude": LATITUDE, "longitude": LONGITUDE},
            "model": "ECMWF IFS Open Data 0.25-degree control forecast",
            "run_at_utc": run.isoformat(),
            "published_at_utc": max(publication_times).isoformat() if publication_times else None,
            "interpolation": "nearest_grid_point",
            "native_forecast_step_hours": 3,
            "output_time_interpolation": (
                "Hourly output is linearly interpolated between native 3-hour GRIB fields; "
                "accumulated precipitation and radiation are consequently apportioned across hours."
            ),
            "field_limitations": {
                "rain": "null: no phase-equivalent Open Data mapping is asserted",
                "snowfall": "null: snow water equivalent cannot be represented as depth without an explicit density convention",
                "weather_code": "null: not an ECMWF Open Data native field in this adapter",
                "soil_moisture_0_to_1cm": "null: swvl1 is not an exact 0-to-1cm layer",
                "radiation": "hourly W/m² is derived from the change in accumulated J/m² since run start",
            },
            "source_steps": source_steps,
        },
    }


def main() -> None:
    args = parse_args()
    run = canonical_run(args.run_utc)
    report = build_report(run, args.forecast_hours)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote ECMWF Open Data adapter response: {args.output}")


if __name__ == "__main__":
    main()
