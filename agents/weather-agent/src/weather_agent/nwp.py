"""Official numerical forecast guidance exposed as frozen evidence."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable
from zoneinfo import ZoneInfo

import httpx

from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.profiles import StationProfile


NWS_API_BASE_URL = "https://api.weather.gov"
OPEN_METEO_SINGLE_RUNS_URL = "https://single-runs-api.open-meteo.com/v1/forecast"


@dataclass(frozen=True)
class NwpModelSpec:
    model: str
    label: str
    availability_delay: timedelta
    cycle_hours: tuple[int, ...] = (0, 6, 12, 18)


DEFAULT_NWP_MODELS = (
    NwpModelSpec("ecmwf_ifs", "ECMWF IFS", timedelta(hours=5)),
    NwpModelSpec("icon_global", "DWD ICON Global", timedelta(hours=4)),
    NwpModelSpec("gfs_global", "NOAA GFS", timedelta(hours=4)),
)


class NwpConsensusEnricher:
    """Separate a robust model cluster from large same-day high outliers."""

    def __init__(self, *, cluster_radius_c: float = 2.0) -> None:
        if cluster_radius_c <= 0:
            raise ValueError("cluster_radius_c must be positive")
        self.cluster_radius_c = cluster_radius_c

    def enrich(
        self, package: EvidencePackage, profile: StationProfile
    ) -> list[EvidenceItem]:
        target_date = package.as_of.astimezone(ZoneInfo(profile.timezone)).date()
        by_model: dict[str, EvidenceItem] = {}
        for item in package.items:
            if item.source_group != "nwp_guidance":
                continue
            if item.values.get("target_local_date") != target_date.isoformat():
                continue
            high = item.values.get("forecast_high_temperature_c")
            model = item.values.get("model")
            if not isinstance(high, (int, float)) or not isinstance(model, str):
                continue
            current = by_model.get(model)
            if current is None or item.available_at > current.available_at:
                by_model[model] = item
        if not by_model:
            return []

        rows = sorted(
            [
                {
                    "model": model,
                    "model_label": item.values.get("model_label") or model,
                    "forecast_high_temperature_c": float(
                        item.values["forecast_high_temperature_c"]
                    ),
                    "run_initialized_at": item.values.get("run_initialized_at"),
                    "run_available_at": item.values.get("run_available_at"),
                    "evidence_id": item.evidence_id,
                }
                for model, item in by_model.items()
            ],
            key=lambda row: row["forecast_high_temperature_c"],
        )
        highs = [row["forecast_high_temperature_c"] for row in rows]
        median = _median(highs)
        cluster = [
            row
            for row in rows
            if abs(row["forecast_high_temperature_c"] - median)
            <= self.cluster_radius_c
        ]
        outliers = [row for row in rows if row not in cluster]
        spread = max(highs) - min(highs)
        if len(rows) < 2:
            status = "INSUFFICIENT"
        elif spread <= self.cluster_radius_c:
            status = "CONSENSUS"
        elif len(cluster) >= 2:
            status = "CONSENSUS_WITH_OUTLIER"
        else:
            status = "DISAGREEMENT_HIGH"
        center = (
            _median([row["forecast_high_temperature_c"] for row in cluster])
            if cluster
            else None
        )
        values = {
            "station": package.station,
            "target_local_date": target_date.isoformat(),
            "status": status,
            "guidance_ready": len(cluster) >= 2,
            "model_count": len(rows),
            "consensus_model_count": len(cluster),
            "cluster_radius_c": self.cluster_radius_c,
            "consensus_center_c": round(center, 2) if center is not None else None,
            "minimum_high_c": min(highs),
            "maximum_high_c": max(highs),
            "spread_c": round(spread, 2),
            "consensus_models": [row["model"] for row in cluster],
            "outlier_models": [row["model"] for row in outliers],
            "models": rows,
        }
        available_at = max(item.available_at for item in by_model.values())
        observed_at = max(item.observed_at for item in by_model.values())
        return [
            EvidenceItem(
                evidence_id=(
                    f"nwp-consensus:{package.station}:"
                    f"{package.as_of.strftime('%Y%m%dT%H%M%S%z')}"
                ),
                source="weather-agent/nwp-consensus-v1",
                source_group="nwp_consensus",
                observed_at=observed_at,
                available_at=available_at,
                summary=(
                    f"{package.station} NWP {status}: center "
                    f"{values['consensus_center_c']} C from {len(cluster)}/{len(rows)} "
                    f"models; spread {values['spread_c']} C; outliers="
                    f"{','.join(values['outlier_models']) or 'none'}."
                ),
                values=values,
            )
        ]


@dataclass(frozen=True)
class NwsHourlyForecast:
    update_time: datetime
    generated_at: datetime
    periods: list[dict[str, Any]]
    office: str | None
    grid_x: int | None
    grid_y: int | None
    retrieved_at: datetime


class NwsForecastClient:
    """Small async client for the official NWS point/hourly forecast API."""

    def __init__(
        self,
        http_client: httpx.AsyncClient | None = None,
        *,
        base_url: str = NWS_API_BASE_URL,
        timeout_seconds: float = 20.0,
        clock: Callable[[], datetime] | None = None,
        user_agent: str = "weather-agent/0.1 (https://github.com/openai)",
    ) -> None:
        self._http_client = http_client
        self.base_url = base_url
        self.timeout_seconds = timeout_seconds
        self.clock = clock or (lambda: datetime.now(timezone.utc))
        self.user_agent = user_agent

    async def fetch_hourly(self, latitude: float, longitude: float) -> NwsHourlyForecast:
        points = await self._get(f"/points/{latitude:.5f},{longitude:.5f}")
        properties = _properties(points, "NWS points response")
        hourly_url = properties.get("forecastHourly")
        if not isinstance(hourly_url, str) or not hourly_url:
            raise ValueError("NWS points response is missing forecastHourly")
        hourly = await self._get(hourly_url)
        hourly_properties = _properties(hourly, "NWS hourly response")
        periods = hourly_properties.get("periods")
        if not isinstance(periods, list) or not all(
            isinstance(period, dict) for period in periods
        ):
            raise ValueError("NWS hourly response has invalid periods")
        retrieved_at = self.clock()
        if retrieved_at.tzinfo is None:
            raise ValueError("client clock must return a timezone-aware datetime")
        update_time = _parse_time(hourly_properties.get("updateTime"))
        generated_at = _parse_time(
            hourly_properties.get("generatedAt") or hourly_properties.get("updateTime")
        )
        return NwsHourlyForecast(
            update_time=update_time,
            generated_at=generated_at,
            periods=periods,
            office=_optional_str(properties.get("gridId")),
            grid_x=_optional_int(properties.get("gridX")),
            grid_y=_optional_int(properties.get("gridY")),
            retrieved_at=retrieved_at,
        )

    async def _get(self, url: str) -> dict[str, Any]:
        headers = {
            "Accept": "application/geo+json",
            "User-Agent": self.user_agent,
        }
        if self._http_client is not None:
            response = await self._http_client.get(url, headers=headers)
        else:
            async with httpx.AsyncClient(
                base_url=self.base_url,
                timeout=self.timeout_seconds,
                follow_redirects=True,
            ) as client:
                response = await client.get(url, headers=headers)
        response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, dict):
            raise ValueError("NWS response must be a JSON object")
        return payload


class NwsForecastEvidenceProvider:
    """Normalize a station-local hourly forecast and same-day maximum."""

    async def collect(
        self, station: str, as_of: datetime, profile: StationProfile
    ) -> EvidencePackage:
        if station != profile.station:
            raise ValueError("station and profile must match")
        if as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")
        forecast = await self.client.fetch_hourly(profile.latitude, profile.longitude)
        available_at = max(forecast.update_time, forecast.generated_at)
        if available_at > as_of:
            return EvidencePackage(station=station, as_of=as_of, items=[])

        timezone_name = profile.timezone
        local_date = as_of.astimezone(ZoneInfo(timezone_name)).date()
        periods = [
            normalized
            for period in forecast.periods
            if (normalized := _normalize_period(period, timezone_name)) is not None
            and normalized["local_date"] == local_date.isoformat()
        ]
        temperatures = [
            period["temperature_c"]
            for period in periods
            if period["temperature_c"] is not None
        ]
        if not temperatures:
            return EvidencePackage(station=station, as_of=as_of, items=[])
        item = EvidenceItem(
            evidence_id=(
                f"nws-hourly:{station}:"
                f"{available_at.astimezone(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}"
            ),
            source="api.weather.gov",
            source_group="nwp_guidance",
            observed_at=forecast.update_time,
            available_at=available_at,
            summary=(
                f"NWS hourly point forecast for {station} on {local_date.isoformat()}; "
                f"forecast maximum {max(temperatures):.1f} C from {len(periods)} periods"
            ),
            values={
                "station": station,
                "product": "NWS hourly point forecast",
                "model": "nws_official_hourly",
                "point_in_time_safe": True,
                "target_local_date": local_date.isoformat(),
                "timezone": timezone_name,
                "forecast_high_temperature_c": max(temperatures),
                "period_count": len(periods),
                "future_period_count": sum(
                    _parse_time(period["end"]) > as_of for period in periods
                ),
                "periods": periods,
                "office": forecast.office,
                "grid_x": forecast.grid_x,
                "grid_y": forecast.grid_y,
                "source_update_at": forecast.update_time.isoformat(),
                "source_generated_at": forecast.generated_at.isoformat(),
                "retrieved_at": forecast.retrieved_at.isoformat(),
            },
        )
        return EvidencePackage(station=station, as_of=as_of, items=[item])

    def __init__(self, client: NwsForecastClient) -> None:
        self.client = client


class OpenMeteoSingleRunClient:
    """Fetch explicit model runs so decision-time availability remains auditable."""

    def __init__(
        self,
        http_client: httpx.AsyncClient | None = None,
        *,
        endpoint: str = OPEN_METEO_SINGLE_RUNS_URL,
        timeout_seconds: float = 25.0,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self._http_client = http_client
        self.endpoint = endpoint
        self.timeout_seconds = timeout_seconds
        self.clock = clock or (lambda: datetime.now(timezone.utc))

    async def fetch_run(
        self,
        *,
        latitude: float,
        longitude: float,
        model: str,
        run_initialized_at: datetime,
    ) -> tuple[dict[str, Any], datetime]:
        params = {
            "latitude": str(latitude),
            "longitude": str(longitude),
            "timezone": "UTC",
            "models": model,
            "run": run_initialized_at.astimezone(timezone.utc).strftime(
                "%Y-%m-%dT%H:%M"
            ),
            "hourly": (
                "temperature_2m,relative_humidity_2m,dew_point_2m,"
                "precipitation,cloud_cover,wind_speed_10m,wind_direction_10m"
            ),
        }
        headers = {"User-Agent": "weather-agent/0.1"}
        if self._http_client is not None:
            response = await self._http_client.get(
                self.endpoint, params=params, headers=headers
            )
        else:
            async with httpx.AsyncClient(
                timeout=self.timeout_seconds, follow_redirects=True
            ) as client:
                response = await client.get(self.endpoint, params=params, headers=headers)
        response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, dict):
            raise ValueError("Open-Meteo single-run response must be a JSON object")
        retrieved_at = self.clock()
        if retrieved_at.tzinfo is None:
            raise ValueError("client clock must return a timezone-aware datetime")
        return payload, retrieved_at


class OpenMeteoNwpEvidenceProvider:
    """Collect independent ECMWF, ICON and GFS runs without version leakage."""

    def __init__(
        self,
        client: OpenMeteoSingleRunClient,
        models: tuple[NwpModelSpec, ...] = DEFAULT_NWP_MODELS,
    ) -> None:
        self.client = client
        self.models = models

    async def collect(
        self, station: str, as_of: datetime, profile: StationProfile
    ) -> EvidencePackage:
        if station != profile.station:
            raise ValueError("station and profile must match")
        if as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")
        selected = [
            (spec, _latest_available_run(as_of, spec)) for spec in self.models
        ]
        results = await asyncio.gather(
            *(
                self.client.fetch_run(
                    latitude=profile.latitude,
                    longitude=profile.longitude,
                    model=spec.model,
                    run_initialized_at=run_at,
                )
                for spec, run_at in selected
            ),
            return_exceptions=True,
        )
        items: list[EvidenceItem] = []
        for (spec, run_at), result in zip(selected, results):
            if isinstance(result, Exception):
                continue
            payload, retrieved_at = result
            item = _normalize_open_meteo_run(
                payload=payload,
                station=station,
                profile=profile,
                as_of=as_of,
                spec=spec,
                run_at=run_at,
                retrieved_at=retrieved_at,
            )
            if item is not None:
                items.append(item)
        if not items:
            raise ValueError("all Open-Meteo explicit NWP runs failed")
        return EvidencePackage(station=station, as_of=as_of, items=items)


def nwp_guidance_ready(package: EvidencePackage, target_local_date: date) -> bool:
    """Require two usable independent same-day guidance products."""
    consensus = [
        item
        for item in package.items
        if item.source_group == "nwp_consensus"
        and item.values.get("target_local_date") == target_local_date.isoformat()
    ]
    if consensus:
        latest = max(consensus, key=lambda item: item.available_at)
        return latest.values.get("guidance_ready") is True
    models: set[str] = set()
    for item in package.items:
        if item.source_group != "nwp_guidance":
            continue
        if item.values.get("target_local_date") != target_local_date.isoformat():
            continue
        if not isinstance(item.values.get("forecast_high_temperature_c"), (int, float)):
            continue
        if int(item.values.get("period_count") or 0) < 3:
            continue
        if int(item.values.get("future_period_count") or 0) < 1:
            continue
        model = item.values.get("model")
        if isinstance(model, str) and model:
            models.add(model)
    return len(models) >= 2


def _median(values: list[float]) -> float:
    ordered = sorted(values)
    midpoint = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[midpoint]
    return (ordered[midpoint - 1] + ordered[midpoint]) / 2


def _latest_available_run(as_of: datetime, spec: NwpModelSpec) -> datetime:
    as_of_utc = as_of.astimezone(timezone.utc)
    for day_offset in range(0, 3):
        candidate_date = (as_of_utc - timedelta(days=day_offset)).date()
        for hour in sorted(spec.cycle_hours, reverse=True):
            candidate = datetime.combine(
                candidate_date, datetime.min.time(), tzinfo=timezone.utc
            ).replace(hour=hour)
            if candidate + spec.availability_delay <= as_of_utc:
                return candidate
    raise ValueError(f"no available run found for {spec.model}")


def _normalize_open_meteo_run(
    *,
    payload: dict[str, Any],
    station: str,
    profile: StationProfile,
    as_of: datetime,
    spec: NwpModelSpec,
    run_at: datetime,
    retrieved_at: datetime,
) -> EvidenceItem | None:
    hourly = payload.get("hourly")
    if not isinstance(hourly, dict):
        return None
    times = hourly.get("time")
    temperatures = hourly.get("temperature_2m")
    if not isinstance(times, list) or not isinstance(temperatures, list):
        return None
    target_date = as_of.astimezone(ZoneInfo(profile.timezone)).date()
    periods: list[dict[str, Any]] = []
    for index, raw_time in enumerate(times):
        if index >= len(temperatures) or temperatures[index] is None:
            continue
        valid_at = _parse_open_meteo_time(raw_time)
        if valid_at.astimezone(ZoneInfo(profile.timezone)).date() != target_date:
            continue
        periods.append(
            {
                "valid_at": valid_at.isoformat(),
                "temperature_c": float(temperatures[index]),
                "dewpoint_c": _series_number(hourly, "dew_point_2m", index),
                "relative_humidity_pct": _series_number(
                    hourly, "relative_humidity_2m", index
                ),
                "precipitation_mm": _series_number(hourly, "precipitation", index),
                "cloud_cover_pct": _series_number(hourly, "cloud_cover", index),
                "wind_speed_10m_kmh": _series_number(
                    hourly, "wind_speed_10m", index
                ),
                "wind_direction_10m_deg": _series_number(
                    hourly, "wind_direction_10m", index
                ),
            }
        )
    if not periods:
        return None
    available_at = run_at + spec.availability_delay
    temperatures_c = [period["temperature_c"] for period in periods]
    return EvidenceItem(
        evidence_id=(
            f"open-meteo-nwp:{spec.model}:{station}:"
            f"{run_at.strftime('%Y%m%dT%H%M%SZ')}"
        ),
        source="single-runs-api.open-meteo.com",
        source_group="nwp_guidance",
        observed_at=run_at,
        available_at=available_at,
        summary=(
            f"{spec.label} explicit run {run_at.isoformat()} for {station}; "
            f"same-day maximum {max(temperatures_c):.1f} C"
        ),
        values={
            "station": station,
            "provider": "open_meteo_single_runs",
            "model": spec.model,
            "model_label": spec.label,
            "point_in_time_safe": True,
            "target_local_date": target_date.isoformat(),
            "timezone": profile.timezone,
            "run_initialized_at": run_at.isoformat(),
            "run_available_at": available_at.isoformat(),
            "forecast_high_temperature_c": max(temperatures_c),
            "period_count": len(periods),
            "future_period_count": sum(
                _parse_time(period["valid_at"]) >= as_of for period in periods
            ),
            "periods": periods,
            "retrieved_at": retrieved_at.isoformat(),
        },
    )


def _normalize_period(period: dict[str, Any], timezone_name: str) -> dict[str, Any] | None:
    start_raw = period.get("startTime")
    end_raw = period.get("endTime")
    if not isinstance(start_raw, str) or not isinstance(end_raw, str):
        return None
    start = _parse_time(start_raw)
    end = _parse_time(end_raw)
    temperature = period.get("temperature")
    unit = str(period.get("temperatureUnit") or "").upper()
    temperature_c: float | None = None
    if isinstance(temperature, (int, float)):
        temperature_c = (
            (float(temperature) - 32.0) * 5.0 / 9.0
            if unit == "F"
            else float(temperature)
        )
    local_start = start.astimezone(ZoneInfo(timezone_name))
    return {
        "start": start.isoformat(),
        "end": end.isoformat(),
        "local_date": local_start.date().isoformat(),
        "temperature_c": temperature_c,
        "dewpoint_c": _quantitative_value(period.get("dewpoint")),
        "relative_humidity_pct": _quantitative_value(period.get("relativeHumidity")),
        "precipitation_probability_pct": _quantitative_value(
            period.get("probabilityOfPrecipitation")
        ),
        "wind_speed": period.get("windSpeed"),
        "wind_direction": period.get("windDirection"),
        "short_forecast": period.get("shortForecast"),
    }


def _properties(payload: dict[str, Any], label: str) -> dict[str, Any]:
    properties = payload.get("properties")
    if not isinstance(properties, dict):
        raise ValueError(f"{label} is missing properties")
    return properties


def _parse_time(value: Any) -> datetime:
    if not isinstance(value, str):
        raise ValueError("NWS timestamp must be an ISO string")
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("NWS timestamp must be timezone-aware")
    return parsed


def _quantitative_value(value: Any) -> float | None:
    if not isinstance(value, dict) or not isinstance(value.get("value"), (int, float)):
        return None
    return float(value["value"])


def _parse_open_meteo_time(value: Any) -> datetime:
    if not isinstance(value, str):
        raise ValueError("Open-Meteo time must be a string")
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _series_number(hourly: dict[str, Any], key: str, index: int) -> float | None:
    values = hourly.get(key)
    if not isinstance(values, list) or index >= len(values):
        return None
    value = values[index]
    return float(value) if isinstance(value, (int, float)) else None


def _optional_str(value: Any) -> str | None:
    return str(value) if value is not None else None


def _optional_int(value: Any) -> int | None:
    return int(value) if isinstance(value, (int, float)) else None
