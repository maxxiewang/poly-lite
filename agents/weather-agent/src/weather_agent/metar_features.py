"""Deterministic same-day heating features derived from METAR observations."""

from __future__ import annotations

from datetime import datetime
from statistics import mean
from typing import Any
from zoneinfo import ZoneInfo

from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.profiles import StationProfile


_CLOUD_FRACTION = {
    "SKC": 0.0,
    "CLR": 0.0,
    "FEW": 0.125,
    "SCT": 0.375,
    "BKN": 0.75,
    "OVC": 1.0,
    "VV": 1.0,
}


class MetarHeatingFeatureEnricher:
    """Measure the observed path without asking the LLM to do arithmetic."""

    def __init__(self, recent_window_minutes: int = 90) -> None:
        if recent_window_minutes < 30:
            raise ValueError("recent window must be at least 30 minutes")
        self.recent_window_minutes = recent_window_minutes

    def enrich(
        self, package: EvidencePackage, profile: StationProfile
    ) -> list[EvidenceItem]:
        timezone = ZoneInfo(profile.timezone)
        local_date = package.as_of.astimezone(timezone).date()
        observations = sorted(
            (
                item
                for item in package.items
                if item.source_group == "surface_observation"
                and item.observed_at.astimezone(timezone).date() == local_date
                and _number(item.values.get("temperature_c")) is not None
            ),
            key=lambda item: item.observed_at,
        )
        if not observations:
            return []

        latest = observations[-1]
        latest_temperature = float(latest.values["temperature_c"])
        earliest = observations[0]
        window_start = latest.observed_at.timestamp() - self.recent_window_minutes * 60
        recent = [
            item for item in observations if item.observed_at.timestamp() >= window_start
        ]
        temperatures = [float(item.values["temperature_c"]) for item in observations]
        recent_slope = _temperature_slope_per_hour(recent)
        plateau_minutes = _plateau_minutes(observations)
        latest_cloud = _cloud_metrics(latest.values.get("clouds") or [])
        earliest_recent_cloud = _cloud_metrics(
            recent[0].values.get("clouds") or []
        )
        latest_weather = str(latest.values.get("weather") or "")
        precipitation = _has_precipitation(latest_weather)
        observation_gaps = _observation_gaps_minutes(observations)
        latest_dewpoint = _number(latest.values.get("dewpoint_c"))
        recent_dewpoints = [
            _number(item.values.get("dewpoint_c")) for item in recent
        ]
        recent_dewpoints = [value for value in recent_dewpoints if value is not None]
        latest_wind_direction = _number(latest.values.get("wind_direction"))
        recent_wind_directions = [
            _number(item.values.get("wind_direction")) for item in recent
        ]
        recent_wind_directions = [
            value for value in recent_wind_directions if value is not None
        ]
        latest_wind_speed = _number(latest.values.get("wind_speed"))
        recent_wind_speeds = [
            _number(item.values.get("wind_speed")) for item in recent
        ]
        recent_wind_speeds = [
            value for value in recent_wind_speeds if value is not None
        ]

        total_cloud_change = _metric_change(
            latest_cloud["total"], earliest_recent_cloud["total"]
        )
        elevated_cloud_change = _metric_change(
            latest_cloud["elevated"], earliest_recent_cloud["elevated"]
        )
        values: dict[str, Any] = {
            "station": package.station,
            "observation_count_today": len(observations),
            "first_observation_at": earliest.observed_at.isoformat(),
            "latest_observation_at": latest.observed_at.isoformat(),
            "first_temperature_c": float(earliest.values["temperature_c"]),
            "latest_temperature_c": latest_temperature,
            "maximum_temperature_c_so_far": max(temperatures),
            "minimum_temperature_c_so_far": min(temperatures),
            "net_temperature_change_c": round(
                latest_temperature - float(earliest.values["temperature_c"]), 2
            ),
            "recent_window_minutes": self.recent_window_minutes,
            "recent_temperature_slope_c_per_hour": recent_slope,
            "recent_temperature_slope_is_projection": False,
            "recent_temperature_slope_usage": (
                "descriptive_only; do not linearly extrapolate to the daily maximum"
            ),
            "plateau_minutes": plateau_minutes,
            "latest_total_cloud_fraction_proxy": latest_cloud["total"],
            "latest_low_cloud_fraction_proxy": latest_cloud["low"],
            "latest_elevated_cloud_fraction_proxy": latest_cloud["elevated"],
            "recent_total_cloud_fraction_change": total_cloud_change,
            "recent_elevated_cloud_fraction_change": elevated_cloud_change,
            "latest_precipitation_reported": precipitation,
            "latest_weather": latest_weather or None,
            "latest_dewpoint_c": latest_dewpoint,
            "latest_dewpoint_depression_c": (
                round(latest_temperature - latest_dewpoint, 2)
                if latest_dewpoint is not None
                else None
            ),
            "recent_dewpoint_change_c": (
                round(recent_dewpoints[-1] - recent_dewpoints[0], 2)
                if len(recent_dewpoints) >= 2
                else None
            ),
            "latest_wind_direction": latest_wind_direction,
            "latest_wind_speed": latest_wind_speed,
            "recent_wind_direction_change_degrees": (
                _angular_difference(
                    recent_wind_directions[-1], recent_wind_directions[0]
                )
                if len(recent_wind_directions) >= 2
                else None
            ),
            "recent_wind_speed_change": (
                round(recent_wind_speeds[-1] - recent_wind_speeds[0], 2)
                if len(recent_wind_speeds) >= 2
                else None
            ),
            "maximum_observation_gap_minutes": max(observation_gaps, default=0.0),
            "input_evidence_ids": [item.evidence_id for item in observations],
        }
        slope_text = (
            "unavailable"
            if recent_slope is None
            else f"{recent_slope:+.2f} C/hour"
        )
        cloud_text = (
            "unknown"
            if latest_cloud["total"] is None
            else f"{latest_cloud['total']:.3f}"
        )
        summary = (
            f"{package.station} deterministic METAR heating features: "
            f"latest {latest_temperature:g} C, recent slope {slope_text}, "
            f"plateau {plateau_minutes:.0f} minutes, "
            f"cloud proxy {cloud_text}, "
            f"dewpoint depression="
            f"{values['latest_dewpoint_depression_c']!s} C, "
            f"precipitation={precipitation}."
        )
        return [
            EvidenceItem(
                evidence_id=(
                    f"derived-metar-heating:{package.station}:"
                    f"{package.as_of.strftime('%Y%m%dT%H%M%S%z')}"
                ),
                source="weather-agent/metar-features-v1",
                source_group="heating_chain_features",
                observed_at=latest.observed_at,
                available_at=max(item.available_at for item in observations),
                summary=summary,
                values=values,
            )
        ]


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def _temperature_slope_per_hour(items: list[EvidenceItem]) -> float | None:
    if len(items) < 2:
        return None
    origin = items[0].observed_at.timestamp()
    x = [(item.observed_at.timestamp() - origin) / 3600 for item in items]
    y = [float(item.values["temperature_c"]) for item in items]
    x_mean = mean(x)
    y_mean = mean(y)
    denominator = sum((value - x_mean) ** 2 for value in x)
    if denominator == 0:
        return None
    slope = sum(
        (x_value - x_mean) * (y_value - y_mean)
        for x_value, y_value in zip(x, y)
    ) / denominator
    return round(slope, 3)


def _plateau_minutes(items: list[EvidenceItem]) -> float:
    latest = items[-1]
    latest_temperature = float(latest.values["temperature_c"])
    plateau_start: datetime = latest.observed_at
    for item in reversed(items[:-1]):
        if float(item.values["temperature_c"]) != latest_temperature:
            break
        plateau_start = item.observed_at
    return round((latest.observed_at - plateau_start).total_seconds() / 60, 1)


def _cloud_metrics(clouds: list[dict[str, Any]]) -> dict[str, float | None]:
    fractions: list[float] = []
    low_fractions: list[float] = []
    elevated_fractions: list[float] = []
    for layer in clouds:
        fraction = _CLOUD_FRACTION.get(str(layer.get("cover") or "").upper())
        if fraction is None:
            continue
        fractions.append(fraction)
        base = _number(layer.get("base"))
        if base is not None and base <= 6500:
            low_fractions.append(fraction)
        elif base is not None:
            elevated_fractions.append(fraction)
    return {
        "total": max(fractions) if fractions else None,
        "low": max(low_fractions, default=0.0) if fractions else None,
        "elevated": max(elevated_fractions, default=0.0) if fractions else None,
    }


def _metric_change(latest: float | None, earliest: float | None) -> float | None:
    if latest is None or earliest is None:
        return None
    return round(latest - earliest, 3)


def _angular_difference(left: float, right: float) -> float:
    return round(abs((left - right + 180) % 360 - 180), 1)


def _has_precipitation(weather: str) -> bool:
    weather = weather.upper()
    return any(code in weather for code in ("RA", "DZ", "SN", "SG", "PL", "GR"))


def _observation_gaps_minutes(items: list[EvidenceItem]) -> list[float]:
    return [
        round((current.observed_at - previous.observed_at).total_seconds() / 60, 1)
        for previous, current in zip(items, items[1:])
    ]
