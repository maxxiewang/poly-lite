"""Settlement-driven, shadow-only station learning memory."""

from __future__ import annotations

import sqlite3
from collections import defaultdict
from datetime import date, datetime, timezone
from enum import Enum
from pathlib import Path
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field

from weather_agent.models import (
    PathTendency,
    SignalTransition,
    WeatherSignal,
)
from weather_agent.profiles import StationProfileRepository
from weather_agent.replay import ReplayRepository, VerifiedSettlement
from weather_agent.repository import SQLiteWeatherRepository


class LearningDeploymentStatus(str, Enum):
    SHADOW_ONLY = "SHADOW_ONLY"
    REVIEW_CANDIDATE = "REVIEW_CANDIDATE"


class EvidenceRole(str, Enum):
    SUPPORTING = "SUPPORTING"
    COUNTER = "COUNTER"


class InformationIncrement(BaseModel):
    model_config = ConfigDict(extra="forbid")

    from_as_of: datetime
    to_as_of: datetime
    elapsed_minutes: float = Field(ge=0)
    material_changed_groups: list[str] = Field(default_factory=list)
    forecast_revision_c: float | None = None
    absolute_forecast_revision_c: float | None = Field(default=None, ge=0)
    error_before_c: float | None = Field(default=None, ge=0)
    error_after_c: float | None = Field(default=None, ge=0)
    error_improvement_c: float | None = None
    persisted_path_changed: bool
    proposed_path_changed: bool
    both_evidence_snapshots_archived: bool
    attribution_confounded: bool


class SettledSignalEvaluation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station: str
    local_date: date
    as_of: datetime
    local_hour_band: str
    season: str
    mechanism_family: str
    settled_high_temperature_c: float
    forecast_high_temperature_c: float | None = None
    absolute_error_c: float | None = Field(default=None, ge=0)
    interval_hit: bool | None = None
    realized_path_tendency: PathTendency | None = None
    persisted_path_tendency: PathTendency
    proposed_path_tendency: PathTendency
    persisted_path_correct: bool | None = None
    proposed_path_correct: bool | None = None
    signal_eligible: bool
    transition_status: SignalTransition
    supporting_evidence_groups: list[str] = Field(default_factory=list)
    counter_evidence_groups: list[str] = Field(default_factory=list)
    material_new_evidence_groups: list[str] = Field(default_factory=list)
    evidence_snapshot_archived: bool = False
    information_increment_from_previous: InformationIncrement | None = None


class StationDayLearningTrace(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station: str
    local_date: date
    settlement: VerifiedSettlement
    evaluated_signals: int = Field(ge=0)
    eligible_signals: int = Field(ge=0)
    pending_path_changes: int = Field(ge=0)
    confirmed_path_changes: int = Field(ge=0)
    effective_path_flips: int = Field(ge=0)
    proposed_path_flips: int = Field(ge=0)
    archived_evidence_snapshots: int = Field(ge=0)
    information_increments: int = Field(ge=0)
    evaluations: list[SettledSignalEvaluation] = Field(default_factory=list)


class EvidenceGroupReliability(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_group: str
    role: EvidenceRole
    signal_appearances: int = Field(ge=0)
    settled_days: int = Field(ge=0)
    evaluable_path_signals: int = Field(ge=0)
    path_correct_rate: float | None = Field(default=None, ge=0, le=1)
    mean_absolute_error_c: float | None = Field(default=None, ge=0)


class EvidenceIncrementReliability(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_group: str
    increment_episodes: int = Field(ge=0)
    isolated_change_episodes: int = Field(ge=0)
    confounded_change_episodes: int = Field(ge=0)
    positive_error_improvement_rate: float | None = Field(default=None, ge=0, le=1)
    mean_error_improvement_c: float | None = None
    mean_absolute_forecast_revision_c: float | None = Field(default=None, ge=0)
    causal_claim_allowed: bool = False


class StationRegimeMemory(BaseModel):
    model_config = ConfigDict(extra="forbid")

    memory_key: str
    station: str
    season: str
    local_hour_band: str
    mechanism_family: str
    deployment_status: LearningDeploymentStatus
    deployment_allowed: bool = False
    settled_days: int = Field(ge=0)
    signal_count: int = Field(ge=0)
    eligible_signal_count: int = Field(ge=0)
    evaluable_path_signals: int = Field(ge=0)
    persisted_path_accuracy: float | None = Field(default=None, ge=0, le=1)
    proposed_path_accuracy: float | None = Field(default=None, ge=0, le=1)
    mean_absolute_error_c: float | None = Field(default=None, ge=0)
    interval_coverage: float | None = Field(default=None, ge=0, le=1)
    pending_path_changes: int = Field(ge=0)
    confirmed_path_changes: int = Field(ge=0)
    evidence_group_reliability: list[EvidenceGroupReliability] = Field(
        default_factory=list
    )
    evidence_increment_reliability: list[EvidenceIncrementReliability] = Field(
        default_factory=list
    )
    archived_evidence_snapshot_rate: float | None = Field(default=None, ge=0, le=1)
    updated_at: datetime
    limitations: list[str] = Field(default_factory=list)


class LearningRebuildResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station: str
    settled_days: int = Field(ge=0)
    evaluated_signals: int = Field(ge=0)
    day_traces: int = Field(ge=0)
    regime_memories: int = Field(ge=0)
    review_candidates: int = Field(ge=0)
    deployment_allowed: bool = False


class EvidenceAblationCase(BaseModel):
    model_config = ConfigDict(extra="forbid")

    case_id: str
    snapshot_as_of: datetime
    withheld_source_group: str
    removed_evidence_items: int = Field(ge=1)
    remaining_evidence_items: int = Field(ge=0)
    station_policy_requirement_removed: bool
    formal_signal_requirements_preserved: bool


class EvidenceAblationManifest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station: str
    local_date: date
    archived_snapshots: int = Field(ge=0)
    ablation_cases: list[EvidenceAblationCase] = Field(default_factory=list)
    llm_rerun_required: bool = True
    causal_claim_allowed: bool = False
    limitations: list[str] = Field(default_factory=list)


class StationLearningRepository:
    """Derived learning artifacts; source signals and settlements stay immutable."""

    def __init__(self, database_path: str | Path) -> None:
        self.database_path = str(database_path)
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(self.database_path)

    def _initialize(self) -> None:
        with self._connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS station_learning_day_traces (
                    station TEXT NOT NULL,
                    local_date TEXT NOT NULL,
                    trace_json TEXT NOT NULL,
                    PRIMARY KEY (station, local_date)
                );
                CREATE TABLE IF NOT EXISTS station_regime_memories (
                    station TEXT NOT NULL,
                    memory_key TEXT NOT NULL,
                    memory_json TEXT NOT NULL,
                    PRIMARY KEY (station, memory_key)
                );
                """
            )

    def replace_station(
        self,
        station: str,
        traces: list[StationDayLearningTrace],
        memories: list[StationRegimeMemory],
    ) -> None:
        """Atomically rebuild derived memory from immutable source records."""
        with self._connect() as connection:
            connection.execute(
                "DELETE FROM station_learning_day_traces WHERE station = ?",
                (station,),
            )
            connection.execute(
                "DELETE FROM station_regime_memories WHERE station = ?",
                (station,),
            )
            connection.executemany(
                """
                INSERT INTO station_learning_day_traces (
                    station, local_date, trace_json
                ) VALUES (?, ?, ?)
                """,
                [
                    (
                        trace.station,
                        trace.local_date.isoformat(),
                        trace.model_dump_json(),
                    )
                    for trace in traces
                ],
            )
            connection.executemany(
                """
                INSERT INTO station_regime_memories (
                    station, memory_key, memory_json
                ) VALUES (?, ?, ?)
                """,
                [
                    (memory.station, memory.memory_key, memory.model_dump_json())
                    for memory in memories
                ],
            )

    def list_memories(self, station: str) -> list[StationRegimeMemory]:
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT memory_json FROM station_regime_memories
                WHERE station = ? ORDER BY memory_key
                """,
                (station,),
            ).fetchall()
        return [StationRegimeMemory.model_validate_json(row[0]) for row in rows]

    def list_day_traces(self, station: str) -> list[StationDayLearningTrace]:
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT trace_json FROM station_learning_day_traces
                WHERE station = ? ORDER BY local_date
                """,
                (station,),
            ).fetchall()
        return [StationDayLearningTrace.model_validate_json(row[0]) for row in rows]


class StationLearningService:
    def __init__(
        self,
        database_path: str | Path,
        *,
        minimum_review_days: int = 20,
        minimum_review_signals: int = 50,
    ) -> None:
        if minimum_review_days < 1 or minimum_review_signals < 1:
            raise ValueError("review thresholds must be positive")
        self.database_path = str(database_path)
        self.minimum_review_days = minimum_review_days
        self.minimum_review_signals = minimum_review_signals
        self.learning_repository = StationLearningRepository(database_path)

    def rebuild(self, station: str) -> LearningRebuildResult:
        profile = StationProfileRepository().load(station)
        timezone_name = profile.timezone
        signals = SQLiteWeatherRepository(self.database_path).list_signals(
            profile.station
        )
        settlements = ReplayRepository(self.database_path).list_settlements(
            profile.station
        )
        evidence_snapshots = SQLiteWeatherRepository(
            self.database_path
        ).list_evidence_snapshots(profile.station)
        signals_by_day: dict[date, list[WeatherSignal]] = defaultdict(list)
        snapshots_by_day: dict[date, set[datetime]] = defaultdict(set)
        timezone = ZoneInfo(timezone_name)
        for signal in signals:
            signals_by_day[signal.as_of.astimezone(timezone).date()].append(signal)
        for snapshot in evidence_snapshots:
            snapshots_by_day[snapshot.as_of.astimezone(timezone).date()].add(
                snapshot.as_of
            )

        traces = [
            _build_day_trace(
                settlement,
                sorted(signals_by_day.get(settlement.local_date, []), key=lambda x: x.as_of),
                timezone_name,
                snapshots_by_day.get(settlement.local_date, set()),
            )
            for settlement in settlements
        ]
        evaluations = [item for trace in traces for item in trace.evaluations]
        memories = _build_regime_memories(
            evaluations,
            minimum_review_days=self.minimum_review_days,
            minimum_review_signals=self.minimum_review_signals,
        )
        self.learning_repository.replace_station(profile.station, traces, memories)
        return LearningRebuildResult(
            station=profile.station,
            settled_days=len(traces),
            evaluated_signals=len(evaluations),
            day_traces=len(traces),
            regime_memories=len(memories),
            review_candidates=sum(
                memory.deployment_status
                is LearningDeploymentStatus.REVIEW_CANDIDATE
                for memory in memories
            ),
            deployment_allowed=False,
        )


def build_evidence_ablation_manifest(
    database_path: str | Path, station: str, local_date: date
) -> EvidenceAblationManifest:
    """Create reproducible leave-one-source-group-out cases without running an LLM."""
    profile = StationProfileRepository().load(station)
    timezone = ZoneInfo(profile.timezone)
    snapshots = [
        snapshot
        for snapshot in SQLiteWeatherRepository(
            database_path
        ).list_evidence_snapshots(profile.station)
        if snapshot.as_of.astimezone(timezone).date() == local_date
    ]
    policy_required_groups = (
        set(profile.minimum_evidence_groups)
        | set(profile.minimum_evidence_products)
        | set(profile.minimum_semantic_success_groups)
        | set(profile.conditional_semantic_success_groups)
    )
    cases = []
    for snapshot in snapshots:
        groups = sorted({item.source_group for item in snapshot.items})
        for source_group in groups:
            removed = sum(
                item.source_group == source_group for item in snapshot.items
            )
            policy_required = source_group in policy_required_groups
            cases.append(
                EvidenceAblationCase(
                    case_id=(
                        f"{profile.station}:{snapshot.as_of.strftime('%Y%m%dT%H%M%SZ')}:"
                        f"without:{source_group}"
                    ),
                    snapshot_as_of=snapshot.as_of,
                    withheld_source_group=source_group,
                    removed_evidence_items=removed,
                    remaining_evidence_items=len(snapshot.items) - removed,
                    station_policy_requirement_removed=policy_required,
                    formal_signal_requirements_preserved=not policy_required,
                )
            )
    return EvidenceAblationManifest(
        station=profile.station,
        local_date=local_date,
        archived_snapshots=len(snapshots),
        ablation_cases=cases,
        llm_rerun_required=True,
        causal_claim_allowed=False,
        limitations=[
            "This manifest defines frozen leave-one-group-out inputs but does not infer a counterfactual result.",
            "A comparable ablation requires rerunning the same analyst version and probability mapper on every case.",
            "Removing a station-policy requirement intentionally makes that shadow result formally ineligible.",
        ],
    )


def _build_day_trace(
    settlement: VerifiedSettlement,
    signals: list[WeatherSignal],
    timezone_name: str,
    archived_snapshot_times: set[datetime],
) -> StationDayLearningTrace:
    evaluations: list[SettledSignalEvaluation] = []
    for signal in signals:
        evaluation = _evaluate_signal(
            signal,
            settlement,
            timezone_name,
            snapshot_archived=signal.as_of in archived_snapshot_times,
        )
        if evaluations:
            evaluation = evaluation.model_copy(
                update={
                    "information_increment_from_previous": _information_increment(
                        evaluations[-1], evaluation
                    )
                }
            )
        evaluations.append(evaluation)
    return StationDayLearningTrace(
        station=settlement.station,
        local_date=settlement.local_date,
        settlement=settlement,
        evaluated_signals=len(evaluations),
        eligible_signals=sum(item.signal_eligible for item in evaluations),
        pending_path_changes=sum(
            item.transition_status is SignalTransition.PATH_CHANGE_PENDING
            for item in evaluations
        ),
        confirmed_path_changes=sum(
            item.transition_status is SignalTransition.PATH_CHANGE_CONFIRMED
            for item in evaluations
        ),
        effective_path_flips=_path_flips(
            [item.persisted_path_tendency for item in evaluations]
        ),
        proposed_path_flips=_path_flips(
            [item.proposed_path_tendency for item in evaluations]
        ),
        archived_evidence_snapshots=sum(
            item.evidence_snapshot_archived for item in evaluations
        ),
        information_increments=sum(
            item.information_increment_from_previous is not None
            for item in evaluations
        ),
        evaluations=evaluations,
    )


def _evaluate_signal(
    signal: WeatherSignal,
    settlement: VerifiedSettlement,
    timezone_name: str,
    *,
    snapshot_archived: bool,
) -> SettledSignalEvaluation:
    lower = signal.forecast_high_temperature_lower_c
    center = signal.forecast_high_temperature_c
    upper = signal.forecast_high_temperature_upper_c
    realized_path = None
    interval_hit = None
    absolute_error = None
    if lower is not None and center is not None and upper is not None:
        if settlement.high_temperature_c < lower:
            realized_path = PathTendency.COLD
        elif settlement.high_temperature_c > upper:
            realized_path = PathTendency.HOT
        else:
            realized_path = PathTendency.BASELINE
        interval_hit = lower <= settlement.high_temperature_c <= upper
        absolute_error = abs(settlement.high_temperature_c - center)
    proposed = signal.proposed_path_tendency or signal.path_tendency
    local_at = signal.as_of.astimezone(ZoneInfo(timezone_name))
    return SettledSignalEvaluation(
        station=signal.station,
        local_date=settlement.local_date,
        as_of=signal.as_of,
        local_hour_band=_local_hour_band(local_at.hour),
        season=_season(local_at.month),
        mechanism_family=_mechanism_family(signal.dominant_mechanism),
        settled_high_temperature_c=settlement.high_temperature_c,
        forecast_high_temperature_c=center,
        absolute_error_c=(round(absolute_error, 4) if absolute_error is not None else None),
        interval_hit=interval_hit,
        realized_path_tendency=realized_path,
        persisted_path_tendency=signal.path_tendency,
        proposed_path_tendency=proposed,
        persisted_path_correct=(
            signal.path_tendency is realized_path if realized_path is not None else None
        ),
        proposed_path_correct=(
            proposed is realized_path if realized_path is not None else None
        ),
        signal_eligible=signal.signal_eligible,
        transition_status=signal.transition_status,
        supporting_evidence_groups=signal.supporting_evidence_groups,
        counter_evidence_groups=signal.counter_evidence_groups,
        material_new_evidence_groups=signal.material_new_evidence_groups,
        evidence_snapshot_archived=snapshot_archived,
    )


def _build_regime_memories(
    evaluations: list[SettledSignalEvaluation],
    *,
    minimum_review_days: int,
    minimum_review_signals: int,
) -> list[StationRegimeMemory]:
    grouped: dict[tuple[str, str, str, str], list[SettledSignalEvaluation]] = (
        defaultdict(list)
    )
    for item in evaluations:
        grouped[
            (item.station, item.season, item.local_hour_band, item.mechanism_family)
        ].append(item)
    updated_at = datetime.now(timezone.utc)
    memories = []
    for key, items in sorted(grouped.items()):
        station, season, hour_band, mechanism = key
        settled_days = len({item.local_date for item in items})
        evaluable = [item for item in items if item.realized_path_tendency is not None]
        review_ready = (
            settled_days >= minimum_review_days
            and len(items) >= minimum_review_signals
        )
        memories.append(
            StationRegimeMemory(
                memory_key="|".join(key),
                station=station,
                season=season,
                local_hour_band=hour_band,
                mechanism_family=mechanism,
                deployment_status=(
                    LearningDeploymentStatus.REVIEW_CANDIDATE
                    if review_ready
                    else LearningDeploymentStatus.SHADOW_ONLY
                ),
                deployment_allowed=False,
                settled_days=settled_days,
                signal_count=len(items),
                eligible_signal_count=sum(item.signal_eligible for item in items),
                evaluable_path_signals=len(evaluable),
                persisted_path_accuracy=_mean_bool(
                    [item.persisted_path_correct for item in evaluable]
                ),
                proposed_path_accuracy=_mean_bool(
                    [item.proposed_path_correct for item in evaluable]
                ),
                mean_absolute_error_c=_mean(
                    [
                        item.absolute_error_c
                        for item in items
                        if item.absolute_error_c is not None
                    ]
                ),
                interval_coverage=_mean_bool(
                    [item.interval_hit for item in items if item.interval_hit is not None]
                ),
                pending_path_changes=sum(
                    item.transition_status is SignalTransition.PATH_CHANGE_PENDING
                    for item in items
                ),
                confirmed_path_changes=sum(
                    item.transition_status is SignalTransition.PATH_CHANGE_CONFIRMED
                    for item in items
                ),
                evidence_group_reliability=_evidence_group_reliability(items),
                evidence_increment_reliability=_evidence_increment_reliability(items),
                archived_evidence_snapshot_rate=_mean_bool(
                    [item.evidence_snapshot_archived for item in items]
                ),
                updated_at=updated_at,
                limitations=[
                    "Evidence-group reliability is observational association, not causal attribution.",
                    "This memory is settlement-only and cannot access facts published after each signal time.",
                    "SHADOW_ONLY and REVIEW_CANDIDATE memories never modify production probabilities automatically.",
                ],
            )
        )
    return memories


def _evidence_group_reliability(
    items: list[SettledSignalEvaluation],
) -> list[EvidenceGroupReliability]:
    grouped: dict[tuple[str, EvidenceRole], list[SettledSignalEvaluation]] = defaultdict(list)
    for item in items:
        for source_group in item.supporting_evidence_groups:
            grouped[(source_group, EvidenceRole.SUPPORTING)].append(item)
        for source_group in item.counter_evidence_groups:
            grouped[(source_group, EvidenceRole.COUNTER)].append(item)
    reliability = []
    for (source_group, role), observations in sorted(
        grouped.items(), key=lambda value: (value[0][0], value[0][1].value)
    ):
        evaluable = [
            item for item in observations if item.persisted_path_correct is not None
        ]
        reliability.append(
            EvidenceGroupReliability(
                source_group=source_group,
                role=role,
                signal_appearances=len(observations),
                settled_days=len({item.local_date for item in observations}),
                evaluable_path_signals=len(evaluable),
                path_correct_rate=_mean_bool(
                    [item.persisted_path_correct for item in evaluable]
                ),
                mean_absolute_error_c=_mean(
                    [
                        item.absolute_error_c
                        for item in observations
                        if item.absolute_error_c is not None
                    ]
                ),
            )
        )
    return reliability


def _evidence_increment_reliability(
    items: list[SettledSignalEvaluation],
) -> list[EvidenceIncrementReliability]:
    grouped: dict[str, list[InformationIncrement]] = defaultdict(list)
    for item in items:
        increment = item.information_increment_from_previous
        if increment is None or not increment.both_evidence_snapshots_archived:
            continue
        for source_group in increment.material_changed_groups:
            grouped[source_group].append(increment)
    output = []
    for source_group, increments in sorted(grouped.items()):
        improvements = [
            item.error_improvement_c
            for item in increments
            if item.error_improvement_c is not None
        ]
        revisions = [
            item.absolute_forecast_revision_c
            for item in increments
            if item.absolute_forecast_revision_c is not None
        ]
        output.append(
            EvidenceIncrementReliability(
                source_group=source_group,
                increment_episodes=len(increments),
                isolated_change_episodes=sum(
                    len(item.material_changed_groups) == 1 for item in increments
                ),
                confounded_change_episodes=sum(
                    item.attribution_confounded for item in increments
                ),
                positive_error_improvement_rate=_mean_bool(
                    [value > 0 for value in improvements]
                ),
                mean_error_improvement_c=_mean(improvements),
                mean_absolute_forecast_revision_c=_mean(revisions),
                causal_claim_allowed=False,
            )
        )
    return output


def _information_increment(
    previous: SettledSignalEvaluation,
    current: SettledSignalEvaluation,
) -> InformationIncrement:
    revision = None
    if (
        previous.forecast_high_temperature_c is not None
        and current.forecast_high_temperature_c is not None
    ):
        revision = (
            current.forecast_high_temperature_c
            - previous.forecast_high_temperature_c
        )
    improvement = None
    if previous.absolute_error_c is not None and current.absolute_error_c is not None:
        improvement = previous.absolute_error_c - current.absolute_error_c
    return InformationIncrement(
        from_as_of=previous.as_of,
        to_as_of=current.as_of,
        elapsed_minutes=max(
            0.0, (current.as_of - previous.as_of).total_seconds() / 60
        ),
        material_changed_groups=current.material_new_evidence_groups,
        forecast_revision_c=(round(revision, 6) if revision is not None else None),
        absolute_forecast_revision_c=(
            round(abs(revision), 6) if revision is not None else None
        ),
        error_before_c=previous.absolute_error_c,
        error_after_c=current.absolute_error_c,
        error_improvement_c=(
            round(improvement, 6) if improvement is not None else None
        ),
        persisted_path_changed=(
            previous.persisted_path_tendency is not current.persisted_path_tendency
        ),
        proposed_path_changed=(
            previous.proposed_path_tendency is not current.proposed_path_tendency
        ),
        both_evidence_snapshots_archived=(
            previous.evidence_snapshot_archived and current.evidence_snapshot_archived
        ),
        attribution_confounded=len(current.material_new_evidence_groups) != 1,
    )


def _season(month: int) -> str:
    if month in {12, 1, 2}:
        return "DJF"
    if month in {3, 4, 5}:
        return "MAM"
    if month in {6, 7, 8}:
        return "JJA"
    return "SON"


def _local_hour_band(hour: int) -> str:
    if hour < 9:
        return "PRE_HEATING"
    if hour < 12:
        return "MORNING_HEATING"
    if hour < 15:
        return "PEAK_APPROACH"
    if hour < 18:
        return "LATE_PEAK"
    return "POST_PEAK"


def _mechanism_family(mechanism: str | None) -> str:
    text = (mechanism or "").lower()
    if any(token in text for token in ("convection", "outflow", "thunder", "radar")):
        return "CONVECTION_OUTFLOW"
    if any(token in text for token in ("cloud", "shortwave", "swr", "radiation")):
        return "CLOUD_RADIATION"
    if any(
        token in text
        for token in ("advection", "boundary", "wind shift", "upstream")
    ):
        return "ADVECTION_BOUNDARY"
    if any(token in text for token in ("mixing", "dry", "dewpoint")):
        return "MIXING_DRY"
    return "BASELINE_OTHER"


def _path_flips(paths: list[PathTendency]) -> int:
    return sum(left is not right for left, right in zip(paths, paths[1:]))


def _mean(values: list[float]) -> float | None:
    return round(sum(values) / len(values), 6) if values else None


def _mean_bool(values: list[bool | None]) -> float | None:
    concrete = [bool(value) for value in values if value is not None]
    return _mean([float(value) for value in concrete])
