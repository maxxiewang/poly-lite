"""Deterministic solar context for supported airports."""

from __future__ import annotations

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from astral import Observer
from astral.sun import elevation, sun
from pydantic import BaseModel, ConfigDict

from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.profiles import StationProfile


class SolarHeatingWindow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    solar_elevation_deg: float
    sunrise_at: datetime
    solar_noon_at: datetime
    sunset_at: datetime
    solar_noon_passed: bool
    remaining_daylight_minutes: int
    remaining_solar_elevation_ge_30_minutes: int
    remaining_solar_elevation_ge_10_minutes: int
    expected_temperature_peak_at: datetime | None = None
    minutes_to_expected_temperature_peak: int | None = None


class SolarHeatingWindowEnricher:
    """Compute remaining solar opportunity from time and airport coordinates."""

    def __init__(
        self, strong_elevation_deg: float = 30, effective_elevation_deg: float = 10
    ) -> None:
        self.strong_elevation_deg = strong_elevation_deg
        self.effective_elevation_deg = effective_elevation_deg

    def enrich(
        self, package: EvidencePackage, profile: StationProfile
    ) -> list[EvidenceItem]:
        local_timezone = ZoneInfo(profile.timezone)
        local_as_of = package.as_of.astimezone(local_timezone)
        observer = Observer(profile.latitude, profile.longitude)
        solar_events = sun(observer, date=local_as_of.date(), tzinfo=local_timezone)
        sunset_at = solar_events["sunset"]
        remaining_daylight = max(
            0, int((sunset_at - local_as_of).total_seconds() // 60)
        )
        strong, effective = _remaining_threshold_minutes(
            observer,
            local_as_of,
            sunset_at,
            self.strong_elevation_deg,
            self.effective_elevation_deg,
        )
        expected_peak_at = (
            local_as_of.replace(
                hour=profile.expected_peak_local_hour_median,
                minute=0,
                second=0,
                microsecond=0,
            )
            if profile.expected_peak_local_hour_median is not None
            else None
        )
        window = SolarHeatingWindow(
            solar_elevation_deg=round(elevation(observer, local_as_of), 2),
            sunrise_at=solar_events["sunrise"],
            solar_noon_at=solar_events["noon"],
            sunset_at=sunset_at,
            solar_noon_passed=local_as_of >= solar_events["noon"],
            remaining_daylight_minutes=remaining_daylight,
            remaining_solar_elevation_ge_30_minutes=strong,
            remaining_solar_elevation_ge_10_minutes=effective,
            expected_temperature_peak_at=expected_peak_at,
            minutes_to_expected_temperature_peak=(
                max(0, int((expected_peak_at - local_as_of).total_seconds() // 60))
                if expected_peak_at is not None
                else None
            ),
        )
        return [
            EvidenceItem(
                evidence_id=(
                    f"solar-window:{profile.station}:"
                    f"{package.as_of.strftime('%Y%m%dT%H%M%S%z')}"
                ),
                source="weather-agent/astral-solar-window-v1",
                source_group="solar_window",
                observed_at=package.as_of,
                available_at=package.as_of,
                summary=(
                    f"{profile.station} solar elevation "
                    f"{window.solar_elevation_deg:.1f} deg; remaining solar-geometry "
                    f"time at elevation >=30/>=10 deg is "
                    f"{window.remaining_solar_elevation_ge_30_minutes}/"
                    f"{window.remaining_solar_elevation_ge_10_minutes} minutes. "
                    "These are not empirical temperature-heating minutes."
                ),
                values=window.model_dump(mode="json"),
            )
        ]


def _remaining_threshold_minutes(
    observer: Observer,
    start: datetime,
    sunset: datetime,
    strong_threshold: float,
    effective_threshold: float,
) -> tuple[int, int]:
    if start >= sunset:
        return 0, 0
    total_minutes = int((sunset - start).total_seconds() // 60)
    strong = 0
    effective = 0
    for offset in range(0, total_minutes, 5):
        sample = start + timedelta(minutes=offset + 2.5)
        solar_elevation = elevation(observer, sample)
        interval = min(5, total_minutes - offset)
        if solar_elevation >= strong_threshold:
            strong += interval
        if solar_elevation >= effective_threshold:
            effective += interval
    return strong, effective
