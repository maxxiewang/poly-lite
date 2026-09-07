#!/usr/bin/env python3
"""Inspect today's ZBAA ECMWF path against same-station METAR observations.

This is a local diagnostic script, deliberately outside the formal Weather
Agent workflow: it does not write SQLite state, publish a threshold signal, or
place an order.  It uses Open-Meteo's ECMWF *Single Runs* endpoint, pinning one
HRES run rather than accepting the normal endpoint's mutable latest forecast.

Important: this script records the requested source run and applies a
six-hour availability gate. This covers the public ECMWF dissemination
schedule's roughly T+5:45 first-field delivery, but does not verify the
original file publication time for Open-Meteo's copy. It remains an interactive
inspection rather than a formally publishable Weather Agent decision.

Examples (from agents/weather-agent):

  .venv/bin/python scripts/zbaa_ecmwf_metar_llm_probe.py --no-llm
  .venv/bin/python scripts/zbaa_ecmwf_metar_llm_probe.py --run-llm \
    --config config/weather-agent.local.toml --output /tmp/zbaa-path.json
"""

from __future__ import annotations

import argparse
import asyncio
import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal
from zoneinfo import ZoneInfo

import httpx
from agents import Agent, Runner
from pydantic import BaseModel, ConfigDict, Field

from weather_agent.aviation_weather import AviationWeatherClient
from weather_agent.config import DEFAULT_CONFIG_PATH, load_config
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.structured_output import compatible_agent_output_type


STATION = "ZBAA"
TIMEZONE = ZoneInfo("Asia/Shanghai")
LATITUDE = 40.082
LONGITUDE = 116.603
ECMWF_SINGLE_RUNS_ENDPOINT = "https://single-runs-api.open-meteo.com/v1/forecast"
ECMWF_MODEL = "ecmwf_ifs"
CONSERVATIVE_RUN_AVAILABILITY_DELAY = timedelta(hours=6)

# Request the variables relevant to the ZBAA station profile.  Some Open-Meteo
# ECMWF products return null/undefined for PBL height and soil moisture; the
# report preserves those gaps rather than interpreting them as zero.
HOURLY_FIELDS = (
    "temperature_2m,relative_humidity_2m,dew_point_2m,"
    "precipitation,rain,showers,snowfall,weather_code,"
    "cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,"
    "pressure_msl,surface_pressure,"
    "wind_speed_10m,wind_direction_10m,wind_gusts_10m,"
    "shortwave_radiation,direct_radiation,diffuse_radiation,"
    "cape,boundary_layer_height,soil_moisture_0_to_1cm,"
    "temperature_850hPa,relative_humidity_850hPa,"
    "wind_speed_850hPa,wind_direction_850hPa"
)


class ScriptComparison(BaseModel):
    """The LLM may interpret evidence, but Python owns all numeric alignment."""

    model_config = ConfigDict(extra="forbid")

    path_alignment: Literal[
        "TRACKING",
        "WARMER_THAN_SCRIPT",
        "COOLER_THAN_SCRIPT",
        "MATERIAL_DEPARTURE",
        "INCONCLUSIVE",
    ]
    observed_path: str = Field(min_length=40, max_length=900)
    temperature_comparison: str = Field(min_length=40, max_length=900)
    driver_comparison: str = Field(min_length=40, max_length=900)
    script_status_now: str = Field(min_length=40, max_length=900)
    limitations: list[str] = Field(min_length=2, max_length=5)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--local-date",
        type=date.fromisoformat,
        help="ZBAA local date, YYYY-MM-DD (defaults to today in Asia/Shanghai).",
    )
    parser.add_argument(
        "--config",
        default=str(DEFAULT_CONFIG_PATH),
        help="Weather Agent TOML, used only together with --run-llm.",
    )
    parser.add_argument(
        "--run-utc",
        type=datetime.fromisoformat,
        help=(
            "Pinned ECMWF IFS HRES run in ISO-8601 UTC, for example "
            "2026-09-07T00:00:00+00:00. Defaults to the latest run that is "
            "both queryable and at least six hours old."
        ),
    )
    llm_mode = parser.add_mutually_exclusive_group()
    llm_mode.add_argument(
        "--run-llm",
        action="store_true",
        help="Send the frozen, compact evidence package to the configured text model (a paid call).",
    )
    llm_mode.add_argument(
        "--no-llm",
        dest="run_llm",
        action="store_false",
        help="Fetch and align data only (the default); make no model API call.",
    )
    parser.set_defaults(run_llm=False)
    parser.add_argument(
        "--output",
        type=Path,
        help="Optional JSON report path. Without this flag, write JSON to stdout only.",
    )
    return parser.parse_args()


def local_today() -> date:
    return datetime.now(TIMEZONE).date()


def require_utc(value: datetime, *, field: str) -> datetime:
    if value.tzinfo is None:
        raise ValueError(f"{field} must include a UTC offset")
    return value.astimezone(timezone.utc)


def run_candidates(as_of: datetime) -> list[datetime]:
    """Newest-first IFS cycles, restricted by the conservative delay."""
    rounded = as_of.replace(minute=0, second=0, microsecond=0)
    rounded -= timedelta(hours=rounded.hour % 6)
    return [rounded - timedelta(hours=6 * index) for index in range(6)]


async def fetch_ecmwf_hourly(local_date: date, run_at: datetime) -> dict[str, Any]:
    """Fetch one pinned hourly HRES run and retain response metadata/units."""
    run_at = require_utc(run_at, field="run_at")
    params = {
        "latitude": str(LATITUDE),
        "longitude": str(LONGITUDE),
        "timezone": "Asia/Shanghai",
        "models": ECMWF_MODEL,
        "run": run_at.strftime("%Y-%m-%dT%H:%M"),
        "hourly": HOURLY_FIELDS,
        # The Single Runs endpoint accepts a forecast horizon (not a calendar
        # slice) with a pinned run. Select the requested local date below.
        "forecast_hours": "48",
    }
    async with httpx.AsyncClient(timeout=30) as client:
        response = await client.get(ECMWF_SINGLE_RUNS_ENDPOINT, params=params)
    response.raise_for_status()
    payload = response.json()
    hourly = payload.get("hourly")
    units = payload.get("hourly_units")
    if not isinstance(hourly, dict) or not isinstance(units, dict):
        raise ValueError("Open-Meteo ECMWF response has no hourly data and units")
    times = hourly.get("time")
    if not isinstance(times, list):
        raise ValueError("Open-Meteo ECMWF response has no hourly time axis")

    fields = [name for name in HOURLY_FIELDS.split(",") if isinstance(hourly.get(name), list)]
    rows: list[dict[str, Any]] = []
    for index, local_time in enumerate(times):
        if datetime.fromisoformat(str(local_time)).date() != local_date:
            continue
        row = {"local_time": local_time}
        for field in fields:
            values = hourly[field]
            row[field] = values[index] if index < len(values) else None
        rows.append(row)
    usable = [
        field
        for field in fields
        if str(units.get(field, "")).lower() not in {"", "undefined"}
        and any(row.get(field) is not None for row in rows)
    ]
    unavailable = sorted(set(HOURLY_FIELDS.split(",")) - set(usable))
    if not rows:
        raise ValueError(
            f"ECMWF run {run_at.isoformat()} does not cover requested "
            f"local date {local_date.isoformat()}."
        )
    return {
        "endpoint": str(response.url),
        "retrieved_at_utc": datetime.now(timezone.utc).isoformat(),
        "model": "ECMWF IFS HRES 9 km",
        "run_at_utc": run_at.isoformat(),
        "conservative_available_at_utc": (
            run_at + CONSERVATIVE_RUN_AVAILABILITY_DELAY
        ).isoformat(),
        "response_grid": {
            "latitude": payload.get("latitude"),
            "longitude": payload.get("longitude"),
            "elevation_m": payload.get("elevation"),
            "timezone": payload.get("timezone"),
        },
        "hourly_units": {field: units.get(field) for field in fields},
        "usable_hourly_fields": usable,
        "unavailable_or_undefined_fields": unavailable,
        "hourly_path": rows,
        "audit_limitation": (
            "The requested Open-Meteo Single Runs source run is pinned, but its "
            "availability time is a six-hour gate based on the public ECMWF "
            "delivery schedule rather than an independently verified publication "
            "timestamp for Open-Meteo's copy."
        ),
    }


async def fetch_latest_available_ecmwf_hourly(
    *, local_date: date, as_of: datetime, requested_run: datetime | None
) -> dict[str, Any]:
    """Select a real queryable run without silently falling back to a future run."""
    candidates = [require_utc(requested_run, field="run_utc")] if requested_run else run_candidates(as_of)
    errors: list[str] = []
    for run_at in candidates:
        available_at = run_at + CONSERVATIVE_RUN_AVAILABILITY_DELAY
        if available_at > as_of:
            errors.append(f"{run_at.isoformat()}: conservative availability is {available_at.isoformat()}")
            continue
        try:
            return await fetch_ecmwf_hourly(local_date, run_at)
        except httpx.HTTPStatusError as error:
            errors.append(f"{run_at.isoformat()}: HTTP {error.response.status_code}")
    raise RuntimeError("No eligible ECMWF Single Runs response: " + "; ".join(errors))


async def fetch_metars(local_date: date, as_of: datetime) -> list[dict[str, Any]]:
    """Get only target-station reports known at the frozen local-day cutoff."""
    local_start = datetime.combine(local_date, datetime.min.time(), TIMEZONE)
    hours = min(48, max(1, int((as_of - local_start.astimezone(timezone.utc)).total_seconds() / 3600) + 2))
    records = await AviationWeatherClient().fetch_metars(STATION, hours=hours)
    rows: list[dict[str, Any]] = []
    for record in records.records:
        report_time = record.get("reportTime")
        if not isinstance(report_time, str):
            continue
        observed_at = datetime.fromisoformat(report_time.replace("Z", "+00:00"))
        if observed_at > as_of or observed_at.astimezone(TIMEZONE).date() != local_date:
            continue
        temperature = record.get("temp")
        if not isinstance(temperature, (int, float)):
            continue
        rows.append(
            {
                "observed_at_utc": observed_at.isoformat(),
                "received_at_utc": record.get("receiptTime"),
                "observation_epoch_seconds": record.get("obsTime"),
                "local_time": observed_at.astimezone(TIMEZONE).strftime("%Y-%m-%dT%H:%M"),
                "temperature_c": temperature,
                "dewpoint_c": record.get("dewp"),
                "wind_from_deg": record.get("wdir"),
                "wind_speed_kt": record.get("wspd"),
                "wind_gust_kt": record.get("wgst"),
                "visibility_statute_miles": record.get("visib"),
                "altimeter_hpa": record.get("altim"),
                "cloud_code": record.get("cover"),
                "cloud_layers": record.get("clouds"),
                "weather": record.get("wxString"),
                "flight_category": record.get("fltCat"),
                "metar_type": record.get("metarType"),
                "station_elevation_m": record.get("elev"),
                "raw_metar": record.get("rawOb"),
                # Preserve the original AWC format=json object as auditable
                # source context; the normalized fields above are used by
                # Python alignment and make the LLM input self-describing.
                "awc_json": record,
            }
        )
    return sorted(rows, key=lambda item: item["observed_at_utc"])


def parse_local_time(value: str) -> datetime:
    return datetime.fromisoformat(value).replace(tzinfo=TIMEZONE)


def nearest_metar(metars: list[dict[str, Any]], target: datetime) -> dict[str, Any] | None:
    if not metars:
        return None
    candidate = min(
        metars,
        key=lambda item: abs(
            (datetime.fromisoformat(item["observed_at_utc"]) - target.astimezone(timezone.utc)).total_seconds()
        ),
    )
    age_minutes = abs(
        (datetime.fromisoformat(candidate["observed_at_utc"]) - target.astimezone(timezone.utc)).total_seconds()
    ) / 60
    return candidate if age_minutes <= 45 else None


def align_paths(
    hourly_path: list[dict[str, Any]], metars: list[dict[str, Any]], as_of: datetime
) -> list[dict[str, Any]]:
    """Produce a deterministic same-hour comparison, never inventing an observation."""
    rows: list[dict[str, Any]] = []
    anchor_model: float | None = None
    anchor_metar: float | None = None
    for model in hourly_path:
        model_at = parse_local_time(str(model["local_time"]))
        if model_at.astimezone(timezone.utc) > as_of:
            continue
        metar = nearest_metar(metars, model_at)
        if metar is None or not isinstance(model.get("temperature_2m"), (int, float)):
            continue
        model_temp = float(model["temperature_2m"])
        observed_temp = float(metar["temperature_c"])
        if anchor_model is None:
            anchor_model = model_temp
            anchor_metar = observed_temp
        rows.append(
            {
                "local_hour": model_at.strftime("%H:%M"),
                "ecmwf_temperature_2m_c": model_temp,
                "metar_observed_at_local": metar["local_time"],
                "metar_temperature_c": observed_temp,
                "model_minus_metar_c": round(model_temp - observed_temp, 2),
                "ecmwf_change_from_first_aligned_c": round(model_temp - anchor_model, 2),
                "metar_change_from_first_aligned_c": round(observed_temp - (anchor_metar or 0), 2),
                "ecmwf_cloud_cover_pct": model.get("cloud_cover"),
                "metar_cloud_code": metar.get("cloud_code"),
                "ecmwf_wind_direction_10m_deg": model.get("wind_direction_10m"),
                "metar_wind_from_deg": metar.get("wind_from_deg"),
            }
        )
    return rows


async def analyze_with_llm(
    *,
    config_path: str,
    as_of: datetime,
    ecmwf: dict[str, Any],
    metars: list[dict[str, Any]],
    aligned: list[dict[str, Any]],
) -> ScriptComparison:
    """Send a compact, frozen package; the model does not calculate the path."""
    config = load_config(config_path)
    analyst = OpenAIWeatherAnalyst.from_config(config.llm)
    local_as_of = as_of.astimezone(TIMEZONE)
    past = [
        row
        for row in ecmwf["hourly_path"]
        if parse_local_time(str(row["local_time"])).astimezone(timezone.utc) <= as_of
    ]
    future = [
        row
        for row in ecmwf["hourly_path"]
        if parse_local_time(str(row["local_time"])).astimezone(timezone.utc) > as_of
    ]
    payload = {
        "task": "Explain today's observed ZBAA evolution versus the ECMWF script through the frozen cutoff.",
        "as_of_utc": as_of.isoformat(),
        "as_of_zbaa_local": local_as_of.isoformat(),
        "ecmwf_model": ecmwf["model"],
        "ecmwf_run_at_utc": ecmwf["run_at_utc"],
        "ecmwf_conservative_available_at_utc": ecmwf["conservative_available_at_utc"],
        "ecmwf_hourly_fields_and_units": ecmwf["hourly_units"],
        "ecmwf_observed_part_of_script": past,
        "ecmwf_future_part_of_script": future,
        "same_hour_python_alignment": aligned,
        "same_station_metar_observations": metars,
        "evidence_limits": [
            ecmwf["audit_limitation"],
            "ECMWF is a forecast grid, not an airport observation.",
            "METAR CAVOK, CLR, FEW and SCT plus their reported cloud-layer bases do not quantitatively establish total-column cloud fraction.",
            "All temperature-path arithmetic in same_hour_python_alignment was calculated by Python.",
        ],
    }
    instructions = """Read only the supplied frozen evidence package. Write Chinese prose.
Assess whether the observed same-station temperature *path* is tracking the
ECMWF script, rather than judging absolute forecast error. Cite explicit local
times and values from same_hour_python_alignment. Use the structured METAR
fields where relevant: visibility, altimeter, all reported cloud layers and
bases, wind, dewpoint and flight category. Discuss cloud, radiation, wind,
dewpoint, precipitation, 850 hPa or CAPE only if their supplied fields support
the statement. METAR CAVOK/CLR/FEW/SCT and reported cloud-layer bases do not
quantify total-column cloud, nor do they establish actual surface shortwave
radiation; never state or imply that CAVOK means a cloud-free atmosphere or
that it proves more radiation than the forecast. You may identify a forecast
cloud/radiation scenario as unconfirmed by METAR, but not as disproved by a
METAR cloud code alone. Do not turn future forecast points into observations.
Do not issue a threshold verdict, a trading recommendation, or an exact daily
Tmax forecast.
Return only the required schema object."""
    agent = Agent(
        name="ZBAA ECMWF versus METAR local path probe",
        instructions=instructions,
        model=analyst.model,
        model_settings=analyst.model_settings,
        output_type=compatible_agent_output_type(ScriptComparison, base_url=analyst.base_url),
    )
    result = await Runner.run(agent, input=json.dumps(payload, ensure_ascii=False), max_turns=1)
    if not isinstance(result.final_output, ScriptComparison):
        raise TypeError("LLM returned an unexpected structured output")
    return result.final_output


async def run(args: argparse.Namespace) -> dict[str, Any]:
    target_date = args.local_date or local_today()
    as_of = datetime.now(timezone.utc)
    ecmwf, metars = await asyncio.gather(
        fetch_latest_available_ecmwf_hourly(
            local_date=target_date,
            as_of=as_of,
            requested_run=args.run_utc,
        ),
        fetch_metars(target_date, as_of),
    )
    aligned = align_paths(ecmwf["hourly_path"], metars, as_of)
    report: dict[str, Any] = {
        "report_type": "LOCAL_DIAGNOSTIC_ONLY",
        "station": STATION,
        "local_date": target_date.isoformat(),
        "frozen_as_of_utc": as_of.isoformat(),
        "ecmwf": ecmwf,
        "metar": {
            "provider": "Aviation Weather Center",
            "observation_count": len(metars),
            "observations": metars,
            "limitations": [
                "METAR integer temperatures are reports, not continuous measurements.",
                "METAR cloud codes are not quantitative total-column cloud measurements.",
            ],
        },
        "python_same_hour_alignment": aligned,
        "llm_analysis": {"status": "SKIPPED", "reason": "Pass --run-llm to make a paid configured-model call."},
    }
    if args.run_llm:
        report["llm_analysis"] = {
            "status": "SUCCEEDED",
            "model": load_config(args.config).llm.model,
            "result": (
                await analyze_with_llm(
                    config_path=args.config,
                    as_of=as_of,
                    ecmwf=ecmwf,
                    metars=metars,
                    aligned=aligned,
                )
            ).model_dump(mode="json"),
        }
    return report


def main() -> None:
    args = parse_args()
    report = asyncio.run(run(args))
    text = json.dumps(report, ensure_ascii=False, indent=2)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(text + "\n", encoding="utf-8")
        print(f"Wrote local diagnostic report: {args.output}")
    else:
        print(text)


if __name__ == "__main__":
    main()
