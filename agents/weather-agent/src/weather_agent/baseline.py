"""Seasonal airport heating-path baseline from historical METAR observations."""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from statistics import median
from zoneinfo import ZoneInfo

from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.ncei_history import HistoricalMetar, NceiMetarHistoryStore
from weather_agent.profiles import StationProfile


class HistoricalHeatingBaselineEnricher:
    """Compare today's accumulated rise with similar calendar days in prior years."""

    def __init__(
        self,
        store: NceiMetarHistoryStore,
        *,
        season_window_days: int = 21,
        anchor_local_hour: int | None = None,
        minimum_sample_days: int = 20,
    ) -> None:
        self.store = store
        self.season_window_days = season_window_days
        self.anchor_local_hour = anchor_local_hour
        self.minimum_sample_days = minimum_sample_days

    def enrich(
        self, package: EvidencePackage, profile: StationProfile
    ) -> list[EvidenceItem]:
        timezone = ZoneInfo(profile.timezone)
        as_of_local = package.as_of.astimezone(timezone)
        anchor_local_hour = (
            self.anchor_local_hour
            if self.anchor_local_hour is not None
            else profile.baseline_anchor_local_hour
        )
        current = _current_metars(package, timezone)
        current_pair = _anchor_and_target(
            current, as_of_local, anchor_local_hour
        )
        if current_pair is None:
            return []
        current_anchor, current_target = current_pair
        comparison_local_time = current_target[0]
        observed_rise = current_target[1] - current_anchor[1]

        history = self.store.fetch_before(profile.station, package.as_of)
        by_day: dict[date, list[tuple[datetime, float]]] = defaultdict(list)
        for record in history:
            local_at = record.observed_at.astimezone(timezone)
            if _season_distance(local_at.date(), as_of_local.date()) <= self.season_window_days:
                by_day[local_at.date()].append((local_at, record.temperature_c))

        samples: list[tuple[date, float]] = []
        for local_date, observations in by_day.items():
            target = datetime.combine(
                local_date,
                time(comparison_local_time.hour, comparison_local_time.minute),
                tzinfo=timezone,
            )
            pair = _anchor_and_target(observations, target, anchor_local_hour)
            if pair is not None:
                samples.append((local_date, pair[1][1] - pair[0][1]))
        if len(samples) < self.minimum_sample_days:
            return []

        rises = sorted(value for _, value in samples)
        baseline_median = median(rises)
        anomaly = observed_rise - baseline_median
        percentile_rank = 100 * sum(value <= observed_rise for value in rises) / len(rises)
        available_at = max(
            item.available_at
            for item in package.items
            if item.source_group == "surface_observation"
        )
        return [
            EvidenceItem(
                evidence_id=(
                    f"ncei-heating-baseline:{profile.station}:"
                    f"{package.as_of.strftime('%Y%m%dT%H%M%S%z')}"
                ),
                source="NOAA NCEI Global Hourly / weather-agent baseline-v1",
                source_group="baseline_comparison",
                observed_at=current_target[0],
                available_at=available_at,
                summary=(
                    f"{profile.station} accumulated rise {observed_rise:+.1f} C versus "
                    f"seasonal median {baseline_median:+.1f} C; anomaly {anomaly:+.1f} C "
                    f"from {len(rises)} historical airport-days."
                ),
                values={
                    "station": profile.station,
                    "baseline_version": "ncei-metar-seasonal-v1",
                    "anchor_local_hour": anchor_local_hour,
                    "target_local_time": comparison_local_time.strftime("%H:%M"),
                    "season_window_days": self.season_window_days,
                    "sample_days": len(rises),
                    "sample_years": sorted({day.year for day, _ in samples}),
                    "observed_accumulated_rise_c": round(observed_rise, 2),
                    "baseline_median_rise_c": round(baseline_median, 2),
                    "baseline_p10_rise_c": _percentile(rises, 0.10),
                    "baseline_p25_rise_c": _percentile(rises, 0.25),
                    "baseline_p75_rise_c": _percentile(rises, 0.75),
                    "baseline_p90_rise_c": _percentile(rises, 0.90),
                    "rise_anomaly_c": round(anomaly, 2),
                    "observed_percentile_rank": round(percentile_rank, 1),
                    "current_anchor_at": current_anchor[0].isoformat(),
                    "current_target_at": current_target[0].isoformat(),
                },
            )
        ]


def _current_metars(
    package: EvidencePackage, timezone: ZoneInfo
) -> list[tuple[datetime, float]]:
    local_date = package.as_of.astimezone(timezone).date()
    return sorted(
        [
            (item.observed_at.astimezone(timezone), float(item.values["temperature_c"]))
            for item in package.items
            if item.source_group == "surface_observation"
            and isinstance(item.values.get("temperature_c"), (int, float))
            and item.observed_at.astimezone(timezone).date() == local_date
        ]
    )


def _anchor_and_target(
    observations: list[tuple[datetime, float]],
    target: datetime,
    anchor_hour: int,
) -> tuple[tuple[datetime, float], tuple[datetime, float]] | None:
    if not observations or target.hour < anchor_hour + 1:
        return None
    anchor_start = datetime.combine(
        target.date(), time(anchor_hour, 0), tzinfo=target.tzinfo
    )
    anchor_end = anchor_start + timedelta(minutes=90)
    anchors = [item for item in observations if anchor_start <= item[0] <= anchor_end]
    targets = [item for item in observations if item[0] <= target]
    if not anchors or not targets:
        return None
    anchor = min(anchors, key=lambda item: abs((item[0] - anchor_start).total_seconds()))
    selected_target = max(targets, key=lambda item: item[0])
    if target - selected_target[0] > timedelta(minutes=60):
        return None
    if selected_target[0] <= anchor[0]:
        return None
    return anchor, selected_target


def _season_distance(left: date, right: date) -> int:
    distance = abs(left.timetuple().tm_yday - right.timetuple().tm_yday)
    return min(distance, 366 - distance)


def _percentile(sorted_values: list[float], fraction: float) -> float:
    position = (len(sorted_values) - 1) * fraction
    lower = int(position)
    upper = min(lower + 1, len(sorted_values) - 1)
    weight = position - lower
    return round(
        sorted_values[lower] * (1 - weight) + sorted_values[upper] * weight, 2
    )
