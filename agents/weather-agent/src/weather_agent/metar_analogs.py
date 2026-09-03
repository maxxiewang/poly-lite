"""Leakage-safe recent same-station METAR analogue candidate retrieval."""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from math import isfinite
from statistics import mean, median
from typing import Any
from zoneinfo import ZoneInfo

from weather_agent.aviation_weather import (
    AviationWeatherClient,
    RawWeatherStore,
    normalize_metar,
    normalize_taf,
)
from weather_agent.models import (
    AnalogDayOutcome,
    AnalogDayPreCutoffComparison,
    AnalogDaySelection,
    AnalogDaySelectionStatus,
    AnalogOutcomeContext,
    AnalogTafComparison,
    AnalogTafComparisonStatus,
    AnalogTafSnapshot,
    AnalogTemperatureCorridor,
    EvidenceItem,
    EvidencePackage,
)
from weather_agent.profiles import StationProfile


class RecentMetarAnalogEvidenceProvider:
    """Retrieve recent station-days and expose pre-cutoff candidates only.

    Complete prior days are archived locally, but post-cutoff observations and
    final daily maxima are deliberately omitted from the EvidenceItem returned
    to the model. A later workflow stage may reveal outcomes only after an
    analogue selection has been frozen.
    """

    def __init__(
        self,
        client: AviationWeatherClient,
        raw_store: RawWeatherStore | None = None,
        *,
        lookback_days: int = 10,
        candidate_limit: int = 5,
        chunk_hours: int = 72,
        minimum_observations: int = 3,
    ) -> None:
        if not 2 <= lookback_days <= 30:
            raise ValueError("analogue lookback_days must be between 2 and 30")
        if not 1 <= candidate_limit <= 10:
            raise ValueError("analogue candidate_limit must be between 1 and 10")
        if minimum_observations < 2:
            raise ValueError("analogue minimum_observations must be at least 2")
        self.client = client
        self.raw_store = raw_store
        self.lookback_days = lookback_days
        self.candidate_limit = candidate_limit
        self.chunk_hours = chunk_hours
        self.minimum_observations = minimum_observations

    async def collect(
        self, station: str, as_of: datetime, profile: StationProfile
    ) -> EvidencePackage:
        if station != profile.station:
            raise ValueError("station and profile must match")
        if as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")

        timezone = ZoneInfo(profile.timezone)
        local_as_of = as_of.astimezone(timezone)
        current_date = local_as_of.date()
        start_local = datetime.combine(
            current_date - timedelta(days=self.lookback_days),
            time.min,
            tzinfo=timezone,
        )
        fetch_start = start_local
        cache = self.raw_store
        if cache is not None and all(
            hasattr(cache, name)
            for name in ("latest_covered_end", "load_payloads", "archive_fetch_window")
        ):
            covered_end = cache.latest_covered_end(
                source_type="METAR",
                station=station,
                required_start=start_local,
                requested_end=as_of,
            )
            if covered_end is not None:
                fetch_start = max(start_local, covered_end - timedelta(hours=2))

        fetched = await self.client.fetch_metar_history(
            station,
            start_at=fetch_start,
            end_at=as_of,
            chunk_hours=self.chunk_hours,
        )

        observations: list[EvidenceItem] = []
        for record in fetched.records:
            item = normalize_metar(record, fetched.fetched_at)
            if item.values.get("station") != station:
                continue
            self._archive(item, fetched.fetched_at, record)
        if cache is not None and all(
            hasattr(cache, name)
            for name in ("load_payloads", "archive_fetch_window")
        ):
            cache.archive_fetch_window(
                source_type="METAR",
                station=station,
                window_start=start_local,
                window_end=as_of,
                fetched_at=fetched.fetched_at,
            )
            records = cache.load_payloads(
                source_type="METAR",
                station=station,
                start_at=start_local,
                end_at=as_of,
            )
            observations = [
                normalize_metar(record, fetched.fetched_at)
                for record in records
            ]
        else:
            observations = [
                normalize_metar(record, fetched.fetched_at)
                for record in fetched.records
            ]
        observations = [item for item in observations if item.available_at <= as_of]

        values = build_analog_candidate_pool(
            observations,
            as_of=as_of,
            timezone=timezone,
            lookback_days=self.lookback_days,
            candidate_limit=self.candidate_limit,
            minimum_observations=self.minimum_observations,
        )
        candidate_dates = [item["local_date"] for item in values["candidates"]]
        summary = (
            f"{station} leakage-safe recent METAR analogue pool: "
            f"{len(candidate_dates)} candidates from {self.lookback_days} prior local "
            f"days at the same {values['cutoff_local_time']} cutoff; "
            f"dates={','.join(candidate_dates) if candidate_dates else 'none'}. "
            "Scores are Python pre-filter heuristics; all post-cutoff observations "
            "and final daily maxima are withheld."
        )
        evidence = EvidenceItem(
            evidence_id=(
                f"recent-metar-analog-candidates:{station}:"
                f"{as_of.strftime('%Y%m%dT%H%M%S%z')}"
            ),
            source="weather-agent/recent-metar-analogs-v1",
            source_group="recent_station_analog_candidates",
            observed_at=as_of,
            available_at=as_of,
            summary=summary,
            values=values,
        )
        return EvidencePackage(station=station, as_of=as_of, items=[evidence])

    def _archive(
        self,
        item: EvidenceItem,
        fetched_at: datetime,
        payload: dict[str, Any],
    ) -> None:
        if self.raw_store is None:
            return
        self.raw_store.archive(
            source_type="METAR",
            station=str(item.values["station"]),
            record_key=item.evidence_id,
            observed_at=item.observed_at,
            source_available_at=item.available_at,
            fetched_at=fetched_at,
            payload=payload,
        )


class SelectedMetarAnalogOutcomeRevealer:
    """Reveal full-day outcomes only after the LLM selection is frozen."""

    def __init__(
        self,
        raw_store: RawWeatherStore,
        taf_client: AviationWeatherClient | None = None,
    ) -> None:
        self.raw_store = raw_store
        self.taf_client = taf_client

    async def reveal(
        self,
        evidence: EvidencePackage,
        selection: AnalogDaySelection,
        profile: StationProfile,
    ) -> tuple[EvidencePackage, AnalogOutcomeContext | None]:
        if evidence.station != profile.station:
            raise ValueError("evidence station and profile must match")
        if selection.status is not AnalogDaySelectionStatus.SELECTED:
            return _empty_package(evidence), None

        pool = next(
            (
                item
                for item in evidence.items
                if item.evidence_id == selection.source_evidence_id
                and item.source_group == "recent_station_analog_candidates"
            ),
            None,
        )
        if pool is None:
            raise ValueError("selected analogue candidate pool is unavailable")
        candidates = {
            str(item.get("candidate_id")): item
            for item in pool.values.get("candidates", [])
            if isinstance(item, dict) and item.get("candidate_id")
        }
        timezone = ZoneInfo(profile.timezone)
        cutoff = datetime.strptime(
            str(pool.values["cutoff_local_time"]), "%H:%M"
        ).time()
        outcomes: list[AnalogDayOutcome] = []
        comparisons: list[AnalogDayPreCutoffComparison] = []
        unavailable: list[str] = []
        for candidate_id in selection.selected_candidate_ids:
            candidate = candidates.get(candidate_id)
            if candidate is None:
                raise ValueError(f"unknown selected analogue: {candidate_id}")
            outcome = self._load_outcome(
                profile.station,
                candidate_id,
                candidate,
                cutoff,
                timezone,
                evidence.as_of,
            )
            if outcome is not None:
                outcomes.append(outcome)
                comparisons.append(
                    _build_pre_cutoff_comparison(
                        candidate_id,
                        pool.values.get("current_prefix", {}),
                        candidate,
                    )
                )
            else:
                unavailable.append(candidate_id)
        if not outcomes:
            return _empty_package(evidence), None

        warming = [item.remaining_warming_from_cutoff_c for item in outcomes]
        temperature_corridor = _build_temperature_corridor(
            pool.values.get("current_prefix", {}),
            outcomes,
            warming,
        )
        taf_comparisons: list[AnalogTafComparison] = []
        if self.taf_client is not None:
            current_taf = _latest_taf_available_at(evidence.items, evidence.as_of)
            current_snapshot = (
                _build_taf_snapshot(current_taf, evidence.as_of, timezone)
                if current_taf is not None
                else None
            )
            for outcome in outcomes:
                historical_cutoff = datetime.combine(
                    outcome.local_date,
                    datetime.strptime(outcome.cutoff_local_time, "%H:%M").time(),
                    tzinfo=timezone,
                )
                historical_taf, fetch_limitation = await self._historical_taf_at(
                    profile.station, historical_cutoff
                )
                historical_snapshot = (
                    _build_taf_snapshot(historical_taf, historical_cutoff, timezone)
                    if historical_taf is not None
                    else None
                )
                taf_comparisons.append(
                    _build_taf_comparison(
                        outcome.candidate_id,
                        current_snapshot,
                        historical_snapshot,
                        fetch_limitation,
                    )
                )
        unavailable_historical_dimensions = [
            "historical_cloud_and_satellite_scene",
            "historical_surface_radiation",
        ]
        if not taf_comparisons or any(
            item.status is not AnalogTafComparisonStatus.COMPARABLE
            for item in taf_comparisons
        ):
            unavailable_historical_dimensions.append("historical_taf")
        evidence_id = (
            f"selected-metar-analog-outcomes:{profile.station}:"
            f"{evidence.as_of.strftime('%Y%m%dT%H%M%S%z')}"
        )
        context = AnalogOutcomeContext(
            source_evidence_id=evidence_id,
            candidate_pool_evidence_id=pool.evidence_id,
            selected_candidate_ids=list(selection.selected_candidate_ids),
            outcomes=outcomes,
            pre_cutoff_comparisons=comparisons,
            taf_comparisons=taf_comparisons,
            unavailable_selected_candidate_ids=unavailable,
            current_live_evidence_groups=sorted(
                {
                    item.source_group
                    for item in evidence.items
                    if item.source_group
                    in {
                        "surface_observation",
                        "surface_radiation",
                        "radiation_cloud",
                        "satellite_scene",
                        "radar_scene",
                        "forecast_context",
                        "heating_chain_features",
                        "solar_window",
                    }
                }
            ),
            unavailable_historical_dimensions=unavailable_historical_dimensions,
            minimum_remaining_warming_c=min(warming),
            median_remaining_warming_c=float(median(warming)),
            maximum_remaining_warming_c=max(warming),
            temperature_corridor=temperature_corridor,
            interpretation_limit=(
                "Historical same-station outcomes are conditional analogues, not "
                "direct observations of today's future and not standalone proof of "
                "a strict threshold crossing."
            ),
        )
        item = EvidenceItem(
            evidence_id=evidence_id,
            source="weather-agent/selected-metar-analog-outcomes-v2",
            source_group="selected_station_analog_outcomes",
            observed_at=evidence.as_of,
            available_at=evidence.as_of,
            summary=(
                f"{profile.station} post-selection analogue outcomes: "
                f"{len(outcomes)} of {len(selection.selected_candidate_ids)} selected "
                f"days revealed; remaining warming range "
                f"{min(warming):+.1f} to {max(warming):+.1f} C. Historical context "
                "only, not a live threshold observation."
            ),
            values=context.model_dump(mode="json"),
        )
        return (
            EvidencePackage(
                station=evidence.station,
                as_of=evidence.as_of,
                items=[item],
            ),
            context,
        )

    async def _historical_taf_at(
        self, station: str, cutoff: datetime
    ) -> tuple[EvidenceItem | None, str | None]:
        cached = self._load_cached_tafs(station, cutoff)
        covered = self.raw_store.latest_covered_end(
            source_type="TAF_AS_OF",
            station=station,
            required_start=cutoff,
            requested_end=cutoff,
        )
        if covered is not None:
            return _latest_taf_available_at(cached, cutoff), None
        assert self.taf_client is not None
        fetch_limitation: str | None = None
        fetched_at = datetime.now(tz=cutoff.tzinfo)
        fetch_succeeded = False
        try:
            fetched = await self.taf_client.fetch_tafs_at(station, at=cutoff)
            fetched_at = fetched.fetched_at
            self._archive_taf_records(station, fetched.records, fetched.fetched_at)
            cached = self._load_cached_tafs(station, cutoff)
            selected = _latest_taf_available_at(cached, cutoff)
            if selected is None:
                fallback = await self.taf_client.fetch_tafs_at(
                    station, at=cutoff - timedelta(hours=1)
                )
                fetched_at = max(fetched_at, fallback.fetched_at)
                self._archive_taf_records(
                    station, fallback.records, fallback.fetched_at
                )
            fetch_succeeded = True
        except Exception as error:
            fetch_limitation = f"HISTORICAL_TAF_FETCH_FAILED:{type(error).__name__}"
        if fetch_succeeded:
            self.raw_store.archive_fetch_window(
                source_type="TAF_AS_OF",
                station=station,
                window_start=cutoff,
                window_end=cutoff,
                fetched_at=fetched_at,
            )
        cached = self._load_cached_tafs(station, cutoff)
        return _latest_taf_available_at(cached, cutoff), fetch_limitation

    def _load_cached_tafs(
        self, station: str, cutoff: datetime
    ) -> list[EvidenceItem]:
        payloads = self.raw_store.load_payloads(
            source_type="TAF",
            station=station,
            start_at=cutoff - timedelta(hours=36),
            end_at=cutoff,
        )
        items: list[EvidenceItem] = []
        for payload in payloads:
            try:
                items.append(normalize_taf(payload, cutoff))
            except (TypeError, ValueError):
                continue
        return items

    def _archive_taf_records(
        self,
        station: str,
        records: list[dict[str, Any]],
        fetched_at: datetime,
    ) -> None:
        for payload in records:
            try:
                item = normalize_taf(payload, fetched_at)
            except (TypeError, ValueError):
                continue
            if item.values.get("station") != station:
                continue
            self.raw_store.archive(
                source_type="TAF",
                station=station,
                record_key=item.evidence_id,
                observed_at=item.observed_at,
                source_available_at=item.available_at,
                fetched_at=fetched_at,
                payload=payload,
            )

    def _load_outcome(
        self,
        station: str,
        candidate_id: str,
        candidate: dict[str, Any],
        cutoff: time,
        timezone: ZoneInfo,
        as_of: datetime,
    ) -> AnalogDayOutcome | None:
        local_date = date.fromisoformat(str(candidate["local_date"]))
        start = datetime.combine(local_date, time.min, tzinfo=timezone)
        end = start + timedelta(days=1) - timedelta(microseconds=1)
        payloads = self.raw_store.load_payloads(
            source_type="METAR",
            station=station,
            start_at=start,
            end_at=end,
        )
        observations = sorted(
            (
                normalize_metar(payload, as_of)
                for payload in payloads
            ),
            key=lambda item: item.observed_at,
        )
        observations = [
            item
            for item in observations
            if item.observed_at.astimezone(timezone).date() == local_date
            and _number(item.values.get("temperature_c")) is not None
        ]
        if not observations:
            return None
        cutoff_at = datetime.combine(local_date, cutoff, tzinfo=timezone)
        prefix = [item for item in observations if item.observed_at <= cutoff_at]
        if not prefix:
            return None
        post_cutoff = [item for item in observations if item.observed_at > cutoff_at]
        temperatures = [float(item.values["temperature_c"]) for item in observations]
        final_max = max(temperatures)
        first_peak = next(
            item for item in observations
            if float(item.values["temperature_c"]) == final_max
        )
        prefix_temperatures = [
            float(item.values["temperature_c"]) for item in prefix
        ]
        cutoff_latest = prefix_temperatures[-1]
        warnings: list[str] = []
        last_local = observations[-1].observed_at.astimezone(timezone)
        if last_local.hour < 18:
            warnings.append("NO_OBSERVATION_AT_OR_AFTER_18_LOCAL")
        if not post_cutoff:
            warnings.append("NO_POST_CUTOFF_OBSERVATIONS")
        gaps = [
            (later.observed_at - earlier.observed_at).total_seconds() / 60
            for earlier, later in zip(observations, observations[1:])
        ]
        maximum_gap = max(gaps) if gaps else None
        if maximum_gap is not None and maximum_gap > 120:
            warnings.append("OBSERVATION_GAP_EXCEEDS_120_MINUTES")
        return AnalogDayOutcome(
            candidate_id=candidate_id,
            local_date=local_date,
            cutoff_local_time=cutoff.strftime("%H:%M"),
            cutoff_latest_temperature_c=cutoff_latest,
            prefix_maximum_temperature_c=max(prefix_temperatures),
            final_reported_metar_maximum_c=final_max,
            remaining_warming_from_cutoff_c=round(final_max - cutoff_latest, 2),
            additional_warming_above_prefix_max_c=round(
                final_max - max(prefix_temperatures), 2
            ),
            first_final_max_local_time=first_peak.observed_at.astimezone(
                timezone
            ).strftime("%H:%M"),
            full_day_observation_count=len(observations),
            post_cutoff_observation_count=len(post_cutoff),
            maximum_observation_gap_minutes=(
                round(maximum_gap, 1) if maximum_gap is not None else None
            ),
            temperature_path_after_cutoff=[
                {
                    "local_time": item.observed_at.astimezone(timezone).strftime(
                        "%H:%M"
                    ),
                    "temperature_c": float(item.values["temperature_c"]),
                }
                for item in post_cutoff[:32]
            ],
            completeness_warnings=warnings,
        )


def _latest_taf_available_at(
    items: list[EvidenceItem], cutoff: datetime
) -> EvidenceItem | None:
    eligible = [
        item
        for item in items
        if item.source_group == "forecast_context"
        and item.observed_at <= cutoff
        and item.available_at <= cutoff
    ]
    return max(eligible, key=lambda item: item.available_at) if eligible else None


def _build_taf_snapshot(
    item: EvidenceItem, cutoff: datetime, timezone: ZoneInfo
) -> AnalogTafSnapshot:
    local_date = cutoff.astimezone(timezone).date()
    local_day_end = datetime.combine(
        local_date + timedelta(days=1), time.min, tzinfo=timezone
    )
    remaining_periods: list[dict[str, Any]] = []
    for period in item.values.get("forecast_periods", []):
        if not isinstance(period, dict):
            continue
        start = _iso_datetime(period.get("start"))
        end = _iso_datetime(period.get("end"))
        if start is None or end is None:
            continue
        if end > cutoff and start < local_day_end:
            remaining_periods.append(period)
    hazards = sorted(
        {
            str(code)
            for period in remaining_periods
            for code in period.get("hazard_codes", [])
        }
    )
    local_day_highs: list[dict[str, Any]] = []
    for high in item.values.get("temperature_highs", []):
        if not isinstance(high, dict):
            continue
        valid_at = _iso_datetime(high.get("valid_at"))
        temperature = _number(high.get("temperature_c"))
        if (
            valid_at is not None
            and temperature is not None
            and valid_at.astimezone(timezone).date() == local_date
        ):
            local_day_highs.append(
                {
                    "temperature_c": temperature,
                    "valid_at": valid_at.isoformat(),
                }
            )
    return AnalogTafSnapshot(
        taf_evidence_id=item.evidence_id,
        issued_at=item.observed_at,
        available_at=item.available_at,
        report_type=str(item.values.get("report_type") or "UNKNOWN"),
        raw_report=str(item.values.get("raw_report") or item.summary),
        remaining_local_day_hazard_codes=hazards,
        local_day_temperature_highs=local_day_highs,
        maximum_local_day_forecast_temperature_c=(
            max(high["temperature_c"] for high in local_day_highs)
            if local_day_highs
            else None
        ),
        remaining_local_day_periods=remaining_periods[:12],
    )


def _build_taf_comparison(
    candidate_id: str,
    current: AnalogTafSnapshot | None,
    historical: AnalogTafSnapshot | None,
    fetch_limitation: str | None,
) -> AnalogTafComparison:
    if current is not None and historical is not None:
        status = AnalogTafComparisonStatus.COMPARABLE
    elif current is not None or historical is not None:
        status = AnalogTafComparisonStatus.PARTIAL
    else:
        status = AnalogTafComparisonStatus.UNAVAILABLE
    current_hazards = set(
        current.remaining_local_day_hazard_codes if current is not None else []
    )
    historical_hazards = set(
        historical.remaining_local_day_hazard_codes
        if historical is not None
        else []
    )
    limitations = ["TAF_IS_FORECAST_GUIDANCE_NOT_OBSERVED_CAUSATION"]
    if current is None:
        limitations.append("CURRENT_TAF_UNAVAILABLE_AT_CUTOFF")
    if historical is None:
        limitations.append("HISTORICAL_TAF_UNAVAILABLE_AT_MATCHED_CUTOFF")
    if fetch_limitation:
        limitations.append(fetch_limitation)
    current_max = (
        current.maximum_local_day_forecast_temperature_c
        if current is not None
        else None
    )
    historical_max = (
        historical.maximum_local_day_forecast_temperature_c
        if historical is not None
        else None
    )
    if current_max is None or historical_max is None:
        forecast_max_difference = None
        limitations.append("TAF_TX_GROUP_NOT_COMPARABLE")
    else:
        forecast_max_difference = round(current_max - historical_max, 2)
    return AnalogTafComparison(
        candidate_id=candidate_id,
        status=status,
        current=current,
        historical=historical,
        shared_hazard_codes=sorted(current_hazards & historical_hazards),
        current_only_hazard_codes=sorted(current_hazards - historical_hazards),
        historical_only_hazard_codes=sorted(historical_hazards - current_hazards),
        current_minus_historical_forecast_maximum_c=forecast_max_difference,
        report_type_matches=(
            current.report_type == historical.report_type
            if current is not None and historical is not None
            else None
        ),
        limitations=sorted(set(limitations)),
    )


def _iso_datetime(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return parsed if parsed.tzinfo is not None else None


def _empty_package(evidence: EvidencePackage) -> EvidencePackage:
    return EvidencePackage(station=evidence.station, as_of=evidence.as_of, items=[])


def build_analog_candidate_pool(
    observations: list[EvidenceItem],
    *,
    as_of: datetime,
    timezone: ZoneInfo,
    lookback_days: int = 10,
    candidate_limit: int = 5,
    minimum_observations: int = 3,
) -> dict[str, Any]:
    """Build a same-clock candidate pool without exposing later outcomes."""
    local_as_of = as_of.astimezone(timezone)
    current_date = local_as_of.date()
    cutoff_minute = local_as_of.hour * 60 + local_as_of.minute
    grouped: dict[date, list[EvidenceItem]] = defaultdict(list)
    for item in observations:
        if item.source_group != "surface_observation":
            continue
        if _number(item.values.get("temperature_c")) is None:
            continue
        grouped[item.observed_at.astimezone(timezone).date()].append(item)
    for items in grouped.values():
        items.sort(key=lambda item: item.observed_at)

    current = _prefix_for_cutoff(
        grouped.get(current_date, []),
        local_date=current_date,
        cutoff_minute=cutoff_minute,
        timezone=timezone,
    )
    current_summary = _summarize_prefix(current, timezone)

    ranked: list[tuple[float, dict[str, Any]]] = []
    for days_ago in range(1, lookback_days + 1):
        candidate_date = current_date - timedelta(days=days_ago)
        prefix = _prefix_for_cutoff(
            grouped.get(candidate_date, []),
            local_date=candidate_date,
            cutoff_minute=cutoff_minute,
            timezone=timezone,
        )
        if len(current) < minimum_observations or len(prefix) < minimum_observations:
            continue
        score, comparable_points, temperature_mae = _analogue_score(
            current,
            prefix,
            timezone=timezone,
            cutoff_minute=cutoff_minute,
            days_ago=days_ago,
        )
        if score is None:
            continue
        summary = _summarize_prefix(prefix, timezone)
        summary.update(
            {
                "candidate_id": f"{candidate_date.isoformat()}-same-clock",
                "local_date": candidate_date.isoformat(),
                "days_ago": days_ago,
                "heuristic_score": score,
                "same_clock_temperature_mae_c": temperature_mae,
                "comparable_temperature_checkpoints": comparable_points,
                "outcome_withheld": True,
                "selection_status": "CANDIDATE_ONLY",
            }
        )
        ranked.append((score, summary))

    ranked.sort(key=lambda item: (item[0], item[1]["days_ago"]))
    candidates = [item[1] for item in ranked[:candidate_limit]]
    return {
        "method_version": "recent-metar-analogs-v1",
        "station_local_timezone": str(timezone),
        "as_of_local": local_as_of.isoformat(),
        "cutoff_local_time": local_as_of.strftime("%H:%M"),
        "lookback_days": lookback_days,
        "candidate_limit": candidate_limit,
        "score_direction": "LOWER_IS_MORE_SIMILAR",
        "score_is_calibrated_probability": False,
        "python_prefilter_only": True,
        "llm_selection_pending": True,
        "post_cutoff_outcomes_included": False,
        "current_prefix": current_summary,
        "candidates": candidates,
    }


def _prefix_for_cutoff(
    observations: list[EvidenceItem],
    *,
    local_date: date,
    cutoff_minute: int,
    timezone: ZoneInfo,
) -> list[EvidenceItem]:
    cutoff = datetime.combine(local_date, time.min, tzinfo=timezone) + timedelta(
        minutes=cutoff_minute
    )
    return [
        item
        for item in observations
        if item.observed_at.astimezone(timezone).date() == local_date
        and item.observed_at.astimezone(timezone) <= cutoff
        and item.available_at.astimezone(timezone) <= cutoff
    ]


def _summarize_prefix(
    observations: list[EvidenceItem], timezone: ZoneInfo
) -> dict[str, Any]:
    if not observations:
        return {"observation_count": 0, "temperature_path": []}
    temperatures = [float(item.values["temperature_c"]) for item in observations]
    latest = observations[-1]
    dewpoint = _number(latest.values.get("dewpoint_c"))
    temperature = temperatures[-1]
    return {
        "observation_count": len(observations),
        "first_temperature_c": temperatures[0],
        "latest_temperature_c": temperature,
        "maximum_temperature_c_so_far": max(temperatures),
        "net_temperature_change_c": round(temperature - temperatures[0], 2),
        "recent_temperature_slope_c_per_hour": _temperature_slope(observations[-4:]),
        "recent_temperature_slope_is_projection": False,
        "plateau_minutes": _plateau_minutes(observations),
        "latest_dewpoint_c": dewpoint,
        "latest_dewpoint_depression_c": (
            round(temperature - dewpoint, 2) if dewpoint is not None else None
        ),
        "latest_wind_direction": _number(latest.values.get("wind_direction")),
        "latest_wind_speed": _number(latest.values.get("wind_speed")),
        "latest_weather": latest.values.get("weather"),
        "temperature_path": [
            {
                "local_time": item.observed_at.astimezone(timezone).strftime("%H:%M"),
                "temperature_c": float(item.values["temperature_c"]),
                "dewpoint_c": _number(item.values.get("dewpoint_c")),
                "wind_direction": _number(item.values.get("wind_direction")),
                "wind_speed": _number(item.values.get("wind_speed")),
                "weather": item.values.get("weather"),
            }
            for item in observations[-16:]
        ],
    }


def _analogue_score(
    current: list[EvidenceItem],
    candidate: list[EvidenceItem],
    *,
    timezone: ZoneInfo,
    cutoff_minute: int,
    days_ago: int,
) -> tuple[float | None, int, float | None]:
    checkpoints = range(max(0, cutoff_minute - 360), cutoff_minute + 1, 60)
    temperature_differences: list[float] = []
    for checkpoint in checkpoints:
        current_temperature = _temperature_at_checkpoint(
            current, timezone, checkpoint
        )
        candidate_temperature = _temperature_at_checkpoint(
            candidate, timezone, checkpoint
        )
        if current_temperature is None or candidate_temperature is None:
            continue
        temperature_differences.append(
            abs(current_temperature - candidate_temperature)
        )
    if len(temperature_differences) < 2:
        return None, len(temperature_differences), None

    current_latest = current[-1]
    candidate_latest = candidate[-1]
    score = mean(temperature_differences)
    score += 0.35 * abs(
        float(current_latest.values["temperature_c"])
        - float(candidate_latest.values["temperature_c"])
    )
    current_dewpoint = _number(current_latest.values.get("dewpoint_c"))
    candidate_dewpoint = _number(candidate_latest.values.get("dewpoint_c"))
    if current_dewpoint is not None and candidate_dewpoint is not None:
        score += 0.15 * abs(current_dewpoint - candidate_dewpoint)
    current_speed = _number(current_latest.values.get("wind_speed"))
    candidate_speed = _number(candidate_latest.values.get("wind_speed"))
    if current_speed is not None and candidate_speed is not None:
        score += 0.1 * abs(current_speed - candidate_speed)
    current_direction = _number(current_latest.values.get("wind_direction"))
    candidate_direction = _number(candidate_latest.values.get("wind_direction"))
    if current_direction is not None and candidate_direction is not None:
        angular = abs(current_direction - candidate_direction) % 360
        score += min(angular, 360 - angular) / 180
    if bool(current_latest.values.get("weather")) != bool(
        candidate_latest.values.get("weather")
    ):
        score += 0.75
    score += 0.02 * days_ago
    return (
        round(score, 3),
        len(temperature_differences),
        round(mean(temperature_differences), 3),
    )


def _build_temperature_corridor(
    current: dict[str, Any],
    outcomes: list[AnalogDayOutcome],
    warming: list[float],
) -> AnalogTemperatureCorridor | None:
    """Derive a deterministic today-max corridor from revealed analogues.

    Projections anchor on today's own latest observation and add each analogue's
    observed remaining warming, floored by today's already-achieved maximum (a
    day cannot un-heat). The hot-breakout margin uses half the observed analogue
    spread so that warmer-than-every-analogue scenarios are bounded without
    inventing a numeric rule absent from the frozen outcomes.
    """
    today_latest = current.get("latest_temperature_c")
    today_max = current.get("maximum_temperature_c_so_far")
    if today_latest is None or today_max is None:
        return None
    today_latest = float(today_latest)
    today_max = float(today_max)
    projections = [
        max(today_max, round(today_latest + item.remaining_warming_from_cutoff_c, 2))
        for item in outcomes
    ]
    primary_lower = min(projections)
    primary_upper = max(projections)
    margin = round((max(warming) - min(warming)) / 2, 2)
    limitations = [
        "Derived from selected same-station analogues only; a conditional "
        "historical range, not a calibrated forecast or a guarantee that the "
        "final maximum falls inside it."
    ]
    if len(warming) < 2:
        limitations.append(
            "Single-analogue corridor cannot estimate analogue spread; the "
            "hot-breakout margin is zero."
        )
    return AnalogTemperatureCorridor(
        current_latest_temperature_c=today_latest,
        current_max_temperature_c=today_max,
        per_analog_projected_final_c=projections,
        cold_cap_c=today_max,
        primary_lower_c=primary_lower,
        primary_upper_c=primary_upper,
        hot_breakout_c=round(primary_upper + margin, 2),
        breakout_margin_c=margin,
        sample_size=len(outcomes),
        limitations=limitations,
    )


def _build_pre_cutoff_comparison(
    candidate_id: str,
    current: dict[str, Any],
    candidate: dict[str, Any],
) -> AnalogDayPreCutoffComparison:
    numeric_fields = {
        "latest_temperature": (
            "latest_temperature_c",
            "current_minus_analog_latest_temperature_c",
        ),
        "prefix_maximum": (
            "maximum_temperature_c_so_far",
            "current_minus_analog_prefix_maximum_c",
        ),
        "net_temperature_change": (
            "net_temperature_change_c",
            "current_minus_analog_net_temperature_change_c",
        ),
        "recent_slope": (
            "recent_temperature_slope_c_per_hour",
            "current_minus_analog_recent_slope_c_per_hour",
        ),
        "plateau_duration": (
            "plateau_minutes",
            "current_minus_analog_plateau_minutes",
        ),
        "dewpoint_depression": (
            "latest_dewpoint_depression_c",
            "current_minus_analog_dewpoint_depression_c",
        ),
        "wind_speed": (
            "latest_wind_speed",
            "current_minus_analog_wind_speed",
        ),
    }
    updates: dict[str, Any] = {}
    comparable: list[str] = []
    missing: list[str] = []
    for dimension, (source_key, result_key) in numeric_fields.items():
        current_value = _number(current.get(source_key))
        candidate_value = _number(candidate.get(source_key))
        if current_value is None or candidate_value is None:
            updates[result_key] = None
            missing.append(dimension)
        else:
            updates[result_key] = round(current_value - candidate_value, 3)
            comparable.append(dimension)

    current_direction = _number(current.get("latest_wind_direction"))
    candidate_direction = _number(candidate.get("latest_wind_direction"))
    if current_direction is None or candidate_direction is None:
        separation = None
        missing.append("wind_direction")
    else:
        angular = abs(current_direction - candidate_direction) % 360
        separation = round(min(angular, 360 - angular), 1)
        comparable.append("wind_direction")

    current_weather = current.get("latest_weather")
    candidate_weather = candidate.get("latest_weather")
    weather_matches = str(current_weather or "").upper() == str(
        candidate_weather or ""
    ).upper()
    comparable.append("reported_weather")
    return AnalogDayPreCutoffComparison(
        candidate_id=candidate_id,
        python_prefilter_score=_number(candidate.get("heuristic_score")),
        same_clock_temperature_mae_c=_number(
            candidate.get("same_clock_temperature_mae_c")
        ),
        comparable_temperature_checkpoints=int(
            candidate.get("comparable_temperature_checkpoints") or 0
        ),
        wind_direction_separation_degrees=separation,
        latest_weather_matches=weather_matches,
        comparable_dimensions=sorted(comparable),
        missing_dimensions=sorted(missing),
        **updates,
    )


def _temperature_at_checkpoint(
    observations: list[EvidenceItem], timezone: ZoneInfo, checkpoint_minute: int
) -> float | None:
    eligible: list[tuple[int, float]] = []
    for item in observations:
        local = item.observed_at.astimezone(timezone)
        minute = local.hour * 60 + local.minute
        lag = checkpoint_minute - minute
        if 0 <= lag <= 90:
            eligible.append((lag, float(item.values["temperature_c"])))
    if not eligible:
        return None
    return min(eligible, key=lambda pair: pair[0])[1]


def _temperature_slope(observations: list[EvidenceItem]) -> float | None:
    if len(observations) < 2:
        return None
    origin = observations[0].observed_at.timestamp()
    x = [(item.observed_at.timestamp() - origin) / 3600 for item in observations]
    y = [float(item.values["temperature_c"]) for item in observations]
    x_mean = mean(x)
    y_mean = mean(y)
    denominator = sum((value - x_mean) ** 2 for value in x)
    if not isfinite(denominator) or denominator == 0:
        return None
    slope = sum(
        (x_value - x_mean) * (y_value - y_mean)
        for x_value, y_value in zip(x, y, strict=True)
    ) / denominator
    return round(slope, 3)


def _plateau_minutes(observations: list[EvidenceItem]) -> float:
    latest = observations[-1]
    latest_temperature = float(latest.values["temperature_c"])
    plateau_start = latest.observed_at
    for item in reversed(observations[:-1]):
        if float(item.values["temperature_c"]) != latest_temperature:
            break
        plateau_start = item.observed_at
    return round((latest.observed_at - plateau_start).total_seconds() / 60, 1)


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    return number if isfinite(number) else None
