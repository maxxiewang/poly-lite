from datetime import date, datetime, timedelta, timezone

from weather_agent.learning import (
    EvidenceRole,
    LearningDeploymentStatus,
    StationLearningRepository,
    StationLearningService,
    build_evidence_ablation_manifest,
)
from weather_agent.models import (
    EvidenceItem,
    EvidencePackage,
    HeatingPhase,
    PathTendency,
    Predictability,
    SignalTransition,
    WeatherSignal,
    WeatherState,
)
from weather_agent.replay import ReplayRepository, VerifiedSettlement
from weather_agent.repository import SQLiteWeatherRepository


UTC = timezone.utc
DAY = date(2026, 8, 29)


def _signal(
    at: datetime,
    *,
    path: PathTendency,
    lower: float,
    center: float,
    upper: float,
    transition: SignalTransition,
    proposed: PathTendency | None = None,
) -> WeatherSignal:
    return WeatherSignal(
        station="ZBAA",
        as_of=at,
        signal_eligible=transition is not SignalTransition.PATH_CHANGE_PENDING,
        policy_version="zbaa-v4",
        path_tendency=path,
        proposed_path_tendency=proposed or path,
        transition_status=transition,
        heating_phase=HeatingPhase.HEATING,
        dominant_mechanism="Shortwave heating with a nearby cloud band.",
        predictability=Predictability.HIGH,
        supporting_evidence_ids=["metar", "satellite"],
        supporting_evidence_groups=["surface_observation", "satellite_scene"],
        counter_evidence_ids=["upstream"],
        counter_evidence_groups=["upstream_surface_network"],
        material_new_evidence_groups=["surface_observation", "satellite_scene"],
        rationale="Fixture settled signal.",
        forecast_high_temperature_lower_c=lower,
        forecast_high_temperature_c=center,
        forecast_high_temperature_upper_c=upper,
        temperature_outlook_sample_days=59,
        temperature_outlook_version="fixture-v1",
    )


def _save_signal(repository, signal: WeatherSignal) -> None:
    evidence = EvidencePackage(
        station=signal.station,
        as_of=signal.as_of,
        items=[
            EvidenceItem(
                evidence_id=f"snapshot-{signal.as_of:%H%M}-{group}",
                source="fixture",
                source_group=group,
                observed_at=signal.as_of,
                available_at=signal.as_of,
                summary=f"Frozen {group} evidence.",
            )
            for group in signal.material_new_evidence_groups
        ],
    )
    repository.save(
        signal,
        WeatherState(
            station=signal.station,
            local_date=DAY,
            path_tendency=signal.path_tendency,
            heating_phase=signal.heating_phase,
            dominant_mechanism=signal.dominant_mechanism,
            predictability=signal.predictability,
            last_updated_at=signal.as_of,
        ),
        evidence,
    )


def test_learning_memory_rebuilds_from_settled_signals_without_deployment(
    tmp_path,
) -> None:
    database = tmp_path / "weather.sqlite3"
    weather_repository = SQLiteWeatherRepository(database)
    first_at = datetime(2026, 8, 29, 5, 0, tzinfo=UTC)  # 13:00 Beijing
    _save_signal(
        weather_repository,
        _signal(
            first_at,
            path=PathTendency.HOT,
            lower=28.0,
            center=29.0,
            upper=29.0,
            transition=SignalTransition.INITIAL,
        ),
    )
    _save_signal(
        weather_repository,
        _signal(
            first_at + timedelta(hours=1),
            path=PathTendency.BASELINE,
            lower=29.0,
            center=30.0,
            upper=30.0,
            transition=SignalTransition.PATH_CHANGE_CONFIRMED,
        ),
    )
    ReplayRepository(database).save_settlement(
        VerifiedSettlement(
            station="ZBAA",
            local_date=DAY,
            high_temperature_c=30.0,
            source="fixture NOAA settlement",
            verified_at=datetime(2026, 8, 30, 1, 0, tzinfo=UTC),
        )
    )

    service = StationLearningService(
        database, minimum_review_days=1, minimum_review_signals=2
    )
    result = service.rebuild("ZBAA")
    repository = StationLearningRepository(database)
    memories = repository.list_memories("ZBAA")
    traces = repository.list_day_traces("ZBAA")

    assert result.settled_days == 1
    assert result.evaluated_signals == 2
    assert result.review_candidates == 1
    assert result.deployment_allowed is False
    assert len(memories) == 1
    memory = memories[0]
    assert memory.season == "JJA"
    assert memory.local_hour_band == "PEAK_APPROACH"
    assert memory.mechanism_family == "CLOUD_RADIATION"
    assert memory.deployment_status is LearningDeploymentStatus.REVIEW_CANDIDATE
    assert memory.deployment_allowed is False
    assert memory.persisted_path_accuracy == 1.0
    assert memory.mean_absolute_error_c == 0.5
    assert memory.interval_coverage == 0.5
    assert memory.archived_evidence_snapshot_rate == 1.0
    satellite = next(
        item
        for item in memory.evidence_group_reliability
        if item.source_group == "satellite_scene"
        and item.role is EvidenceRole.SUPPORTING
    )
    assert satellite.signal_appearances == 2
    assert satellite.path_correct_rate == 1.0
    satellite_increment = next(
        item
        for item in memory.evidence_increment_reliability
        if item.source_group == "satellite_scene"
    )
    assert satellite_increment.increment_episodes == 1
    assert satellite_increment.isolated_change_episodes == 0
    assert satellite_increment.confounded_change_episodes == 1
    assert satellite_increment.mean_error_improvement_c == 1.0
    assert satellite_increment.causal_claim_allowed is False
    assert traces[0].effective_path_flips == 1
    assert traces[0].confirmed_path_changes == 1
    assert traces[0].archived_evidence_snapshots == 2
    assert traces[0].information_increments == 1

    manifest = build_evidence_ablation_manifest(database, "ZBAA", DAY)
    assert manifest.archived_snapshots == 2
    assert len(manifest.ablation_cases) == 4
    assert all(
        case.station_policy_requirement_removed for case in manifest.ablation_cases
    )
    assert all(
        case.formal_signal_requirements_preserved is False
        for case in manifest.ablation_cases
    )
    assert manifest.llm_rerun_required is True
    assert manifest.causal_claim_allowed is False


def test_learning_rebuild_is_idempotent(tmp_path) -> None:
    database = tmp_path / "weather.sqlite3"
    weather_repository = SQLiteWeatherRepository(database)
    at = datetime(2026, 8, 29, 5, 0, tzinfo=UTC)
    _save_signal(
        weather_repository,
        _signal(
            at,
            path=PathTendency.BASELINE,
            lower=29.0,
            center=30.0,
            upper=31.0,
            transition=SignalTransition.INITIAL,
        ),
    )
    ReplayRepository(database).save_settlement(
        VerifiedSettlement(
            station="ZBAA",
            local_date=DAY,
            high_temperature_c=30.0,
            source="fixture",
            verified_at=datetime(2026, 8, 30, 1, 0, tzinfo=UTC),
        )
    )
    service = StationLearningService(database)

    first = service.rebuild("ZBAA")
    second = service.rebuild("ZBAA")
    repository = StationLearningRepository(database)

    assert first.model_dump(exclude={"review_candidates"}) == second.model_dump(
        exclude={"review_candidates"}
    )
    assert len(repository.list_day_traces("ZBAA")) == 1
    assert len(repository.list_memories("ZBAA")) == 1
