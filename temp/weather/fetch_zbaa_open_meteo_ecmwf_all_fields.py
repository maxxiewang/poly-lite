#!/usr/bin/env python3
from __future__ import annotations

import json
import time
from datetime import datetime
from pathlib import Path

import requests


ENDPOINT = "https://api.open-meteo.com/v1/ecmwf"
LATITUDE = 40.0801
LONGITUDE = 116.5846
TIMEZONE = "Asia/Shanghai"
FORECAST_DAYS = 16
OUTPUT_DIR = Path(__file__).resolve().parent

PRESSURE_LEVELS = ["1000", "925", "850", "700", "600", "500", "400", "300", "250", "200", "150", "100", "50"]

HOURLY_BASE = [
    "temperature_2m",
    "relative_humidity_2m",
    "dew_point_2m",
    "apparent_temperature",
    "precipitation",
    "rain",
    "showers",
    "snowfall",
    "runoff",
    "weather_code",
    "pressure_msl",
    "surface_pressure",
    "cloud_cover",
    "cloud_cover_low",
    "cloud_cover_mid",
    "cloud_cover_high",
    "visibility",
    "evapotranspiration",
    "et0_fao_evapotranspiration",
    "vapour_pressure_deficit",
    "wind_speed_10m",
    "wind_speed_100m",
    "wind_speed_200m",
    "wind_direction_10m",
    "wind_direction_100m",
    "wind_direction_200m",
    "wind_gusts_10m",
    "temperature_2m_min",
    "temperature_2m_max",
    "surface_temperature",
    "soil_temperature_7_to_28cm",
    "soil_temperature_28_to_100cm",
    "soil_temperature_100_to_255cm",
    "soil_moisture_0_to_7cm",
    "soil_moisture_7_to_28cm",
    "soil_moisture_28_to_100cm",
    "soil_moisture_100_to_255cm",
    "is_day",
    "cape",
    "convective_inhibition",
    "total_column_integrated_water_vapour",
    "shortwave_radiation",
    "direct_radiation",
    "diffuse_radiation",
    "direct_normal_irradiance",
    "global_tilted_irradiance",
    "terrestrial_radiation",
]

PRESSURE_PREFIXES = [
    "temperature",
    "relative_humidity",
    "cloud_cover",
    "wind_speed",
    "wind_direction",
    "vertical_velocity",
    "geopotential_height",
]

DAILY_FIELDS = [
    "weather_code",
    "temperature_2m_max",
    "temperature_2m_min",
    "temperature_2m_mean",
    "apparent_temperature_max",
    "apparent_temperature_min",
    "apparent_temperature_mean",
    "sunrise",
    "sunset",
    "daylight_duration",
    "sunshine_duration",
    "precipitation_sum",
    "rain_sum",
    "showers_sum",
    "snowfall_sum",
    "precipitation_hours",
    "wind_speed_10m_max",
    "wind_gusts_10m_max",
    "wind_direction_10m_dominant",
    "shortwave_radiation_sum",
    "et0_fao_evapotranspiration",
]


def build_hourly_fields() -> list[str]:
    pressure_vars = [
        f"{prefix}_{level}hPa"
        for prefix in PRESSURE_PREFIXES
        for level in PRESSURE_LEVELS
    ]
    return HOURLY_BASE + pressure_vars


def call_api(params: dict[str, str]) -> tuple[int, dict]:
    last_error: Exception | None = None
    for attempt in range(3):
        try:
            response = requests.get(
                ENDPOINT,
                params=params,
                timeout=30,
                headers={
                    "Accept": "application/json",
                    "User-Agent": "poly-lite-zbaa-ecmwf-python/1.0",
                },
            )
            payload = response.json()
            return response.status_code, payload
        except requests.RequestException as error:
            last_error = error
            if attempt < 2:
                time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"request failed after retries: {last_error}")


def main() -> None:
    hourly_fields = build_hourly_fields()
    daily_fields = DAILY_FIELDS

    params = {
        "latitude": str(LATITUDE),
        "longitude": str(LONGITUDE),
        "timezone": TIMEZONE,
        "forecast_days": str(FORECAST_DAYS),
        "hourly": ",".join(hourly_fields),
        "daily": ",".join(daily_fields),
    }

    status_code, payload = call_api(params)
    if status_code != 200:
        raise RuntimeError(f"Open-Meteo request failed: {status_code} {json.dumps(payload, ensure_ascii=False)}")

    timestamp = datetime.now().strftime("%Y-%m-%dT%H-%M-%S")
    output_path = OUTPUT_DIR / f"zbaa_open_meteo_ecmwf_all_fields_{timestamp}.json"
    output_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print()
    print(f"saved: {output_path}")
    print(f"hourly fields: {len(hourly_fields)}")
    print(f"daily fields: {len(daily_fields)}")


if __name__ == "__main__":
    main()
