"""Deterministic same-day maximum-temperature outlook from NCEI history."""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field

from weather_agent.baseline import _percentile, _season_distance
from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.ncei_history import NceiMetarHistoryStore
from weather_agent.profiles import StationProfile


OUTLOOK_VERSION = "ncei-seasonal-remaining-warming-v1"


class SameDayHighTemperatureOutlook(BaseModel):
    model_config = ConfigDict(extra="forbid")

    latest_temperature_c: float
    maximum_temperature_c_so_far: float
    forecast_high_temperature_c: float
    forecast_high_temperature_lower_c: float
    forecast_high_temperature_upper_c: float
    historical_remaining_warming_median_c: float
    historical_remaining_warming_p25_c: float
    historical_remaining_warming_p75_c: float
    forecast_sample_highs_c: list[float]
    sample_days: int = Field(ge=1)
    sample_years: list[int]
    target_local_time: str
    season_window_days: int
    outlook_version: str = OUTLOOK_VERSION


class SameDayHighTemperatureOutlookEnricher:
    """Estimate today's high from historical warming remaining at this clock time.

    The interval is the historical interquartile range. It is deliberately a
    deterministic baseline, not an LLM-generated point forecast.
    """

    def __init__(
        self,
        store: NceiMetarHistoryStore,
        *,
        season_window_days: int = 21,
        observation_tolerance_minutes: int = 75,
        minimum_sample_days: int = 20,
    ) -> None:
        self.store = store
        self.season_window_days = season_window_days
        self.observation_tolerance_minutes = observation_tolerance_minutes
        self.minimum_sample_days = minimum_sample_days

    def enrich(
        self, package: EvidencePackage, profile: StationProfile
    ) -> list[EvidenceItem]:
        features = _latest_group(package, "heating_chain_features")
        if features is None:
            return []

        timezone = ZoneInfo(profile.timezone)
        as_of_local = package.as_of.astimezone(timezone)
        latest_at = datetime.fromisoformat(
            str(features.values["latest_observation_at"])
        ).astimezone(timezone)
        latest_temperature = float(features.values["latest_temperature_c"])
        maximum_so_far = float(features.values["maximum_temperature_c_so_far"])
        target_minute = latest_at.hour * 60 + latest_at.minute

        history = self.store.fetch_before(profile.station, package.as_of)
        by_day: dict[date, list[tuple[datetime, float]]] = defaultdict(list)
        for record in history:
            local_at = record.observed_at.astimezone(timezone)
            if (
                local_at.date() != as_of_local.date()
                and _season_distance(local_at.date(), as_of_local.date())
                <= self.season_window_days
            ):
                by_day[local_at.date()].append((local_at, record.temperature_c))

        samples: list[tuple[date, float]] = []
        peak_hour = profile.expected_peak_local_hour_median
        for local_day, observations in by_day.items():
            observations.sort()
            target = min(
                observations,
                key=lambda item: abs(_minute_of_day(item[0]) - target_minute),
            )
            if (
                abs(_minute_of_day(target[0]) - target_minute)
                > self.observation_tolerance_minutes
            ):
                continue
            if peak_hour is not None and not any(
                item_at.hour >= min(23, peak_hour + 2)
                for item_at, _ in observations
            ):
                continue
            daily_maximum = max(value for _, value in observations)
            samples.append((local_day, max(0.0, daily_maximum - target[1])))

        if len(samples) < self.minimum_sample_days:
            return []

        remaining = sorted(value for _, value in samples)
        remaining_p25 = _percentile(remaining, 0.25)
        remaining_median = _percentile(remaining, 0.50)
        remaining_p75 = _percentile(remaining, 0.75)
        lower = max(maximum_so_far, latest_temperature + remaining_p25)
        central = max(maximum_so_far, latest_temperature + remaining_median)
        upper = max(maximum_so_far, latest_temperature + remaining_p75)
        outlook = SameDayHighTemperatureOutlook(
            latest_temperature_c=round(latest_temperature, 1),
            maximum_temperature_c_so_far=round(maximum_so_far, 1),
            forecast_high_temperature_c=round(central, 1),
            forecast_high_temperature_lower_c=round(lower, 1),
            forecast_high_temperature_upper_c=round(upper, 1),
            historical_remaining_warming_median_c=round(remaining_median, 1),
            historical_remaining_warming_p25_c=round(remaining_p25, 1),
            historical_remaining_warming_p75_c=round(remaining_p75, 1),
            forecast_sample_highs_c=[
                round(max(maximum_so_far, latest_temperature + value), 1)
                for value in remaining
            ],
            sample_days=len(samples),
            sample_years=sorted({sample_day.year for sample_day, _ in samples}),
            target_local_time=latest_at.strftime("%H:%M"),
            season_window_days=self.season_window_days,
        )
        return [
            EvidenceItem(
                evidence_id=(
                    f"temperature-outlook:{profile.station}:"
                    f"{package.as_of.strftime('%Y%m%dT%H%M%S%z')}"
                ),
                source="NOAA NCEI Global Hourly / weather-agent temperature-outlook-v1",
                source_group="temperature_outlook",
                observed_at=features.observed_at,
                available_at=features.available_at,
                summary=(
                    f"{profile.station} same-day high baseline "
                    f"{outlook.forecast_high_temperature_c:.1f} C, central 50% interval "
                    f"{outlook.forecast_high_temperature_lower_c:.1f}-"
                    f"{outlook.forecast_high_temperature_upper_c:.1f} C from "
                    f"{outlook.sample_days} historical airport-days."
                ),
                values=outlook.model_dump(mode="json"),
            )
        ]


def _latest_group(package: EvidencePackage, source_group: str) -> EvidenceItem | None:
    items = [item for item in package.items if item.source_group == source_group]
    return max(items, key=lambda item: item.available_at) if items else None


def _minute_of_day(value: datetime) -> int:
    return value.hour * 60 + value.minute
