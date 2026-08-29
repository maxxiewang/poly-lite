from datetime import date, datetime, timedelta, timezone

from weather_agent.models import (
    EvidenceItem,
    EvidencePackage,
    HeatingPhase,
    PathTendency,
    Predictability,
    SignalTransition,
    WeatherSignal,
)
from weather_agent.sequential import (
    build_observation_context,
    stabilize_weather_signal,
)


UTC = timezone.utc
DAY = date(2026, 8, 29)


def _evidence(at: datetime, temperature_c: float) -> EvidencePackage:
    return EvidencePackage(
        station="ZBAA",
        as_of=at,
        items=[
            EvidenceItem(
                evidence_id=f"metar-{at:%H%M}",
                source="fixture",
                source_group="surface_observation",
                observed_at=at,
                available_at=at,
                summary=f"Temperature {temperature_c} C.",
                values={"temperature_c": temperature_c},
            )
        ],
    )


def _signal(at: datetime, path: PathTendency, *, eligible: bool = True) -> WeatherSignal:
    return WeatherSignal(
        station="ZBAA",
        as_of=at,
        signal_eligible=eligible,
        policy_version="zbaa-v4",
        path_tendency=path,
        heating_phase=HeatingPhase.HEATING,
        predictability=Predictability.HIGH,
        supporting_evidence_ids=[f"metar-{at:%H%M}"],
        rationale=f"Fixture proposal for {path.value}.",
    )


def test_observation_context_distinguishes_changed_and_unchanged_groups() -> None:
    first_at = datetime(2026, 8, 29, 5, 0, tzinfo=UTC)
    first_evidence = _evidence(first_at, 27.0)
    first_signal, state = stabilize_weather_signal(
        _signal(first_at, PathTendency.BASELINE), first_evidence, DAY, None
    )

    unchanged = build_observation_context(first_evidence, state)
    changed = build_observation_context(
        _evidence(first_at + timedelta(minutes=30), 28.0), state
    )

    assert first_signal.transition_status is SignalTransition.INITIAL
    assert unchanged.changed_evidence_groups == []
    assert unchanged.unchanged_evidence_groups == ["surface_observation"]
    assert changed.material_changed_groups == ["surface_observation"]


def test_path_change_requires_two_materially_updated_observation_rounds() -> None:
    first_at = datetime(2026, 8, 29, 5, 0, tzinfo=UTC)
    first_evidence = _evidence(first_at, 27.0)
    _, initial_state = stabilize_weather_signal(
        _signal(first_at, PathTendency.BASELINE), first_evidence, DAY, None
    )

    second_at = first_at + timedelta(minutes=30)
    pending_signal, pending_state = stabilize_weather_signal(
        _signal(second_at, PathTendency.HOT),
        _evidence(second_at, 28.0),
        DAY,
        initial_state,
    )

    assert pending_signal.path_tendency is PathTendency.BASELINE
    assert pending_signal.proposed_path_tendency is PathTendency.HOT
    assert pending_signal.signal_eligible is False
    assert pending_signal.transition_status is SignalTransition.PATH_CHANGE_PENDING
    assert pending_state.pending_path_tendency is PathTendency.HOT
    assert pending_state.pending_path_confirmation_count == 1

    third_at = second_at + timedelta(minutes=30)
    confirmed_signal, confirmed_state = stabilize_weather_signal(
        _signal(third_at, PathTendency.HOT),
        _evidence(third_at, 29.0),
        DAY,
        pending_state,
    )

    assert confirmed_signal.path_tendency is PathTendency.HOT
    assert confirmed_signal.signal_eligible is True
    assert confirmed_signal.transition_status is SignalTransition.PATH_CHANGE_CONFIRMED
    assert confirmed_state.path_tendency is PathTendency.HOT
    assert confirmed_state.pending_path_tendency is None


def test_unchanged_evidence_does_not_confirm_pending_reversal() -> None:
    at = datetime(2026, 8, 29, 5, 0, tzinfo=UTC)
    evidence = _evidence(at, 27.0)
    _, initial_state = stabilize_weather_signal(
        _signal(at, PathTendency.BASELINE), evidence, DAY, None
    )
    changed_at = at + timedelta(minutes=30)
    changed_evidence = _evidence(changed_at, 28.0)
    _, pending_state = stabilize_weather_signal(
        _signal(changed_at, PathTendency.COLD),
        changed_evidence,
        DAY,
        initial_state,
    )

    repeated_signal, repeated_state = stabilize_weather_signal(
        _signal(changed_at, PathTendency.COLD),
        changed_evidence,
        DAY,
        pending_state,
    )

    assert repeated_signal.transition_status is SignalTransition.PATH_CHANGE_PENDING
    assert repeated_signal.path_tendency is PathTendency.BASELINE
    assert repeated_state.pending_path_confirmation_count == 1


def test_ineligible_update_cannot_replace_last_validated_path() -> None:
    at = datetime(2026, 8, 29, 5, 0, tzinfo=UTC)
    _, initial_state = stabilize_weather_signal(
        _signal(at, PathTendency.BASELINE), _evidence(at, 27.0), DAY, None
    )
    later = at + timedelta(minutes=30)
    rejected, state = stabilize_weather_signal(
        _signal(later, PathTendency.HOT, eligible=False),
        _evidence(later, 28.0),
        DAY,
        initial_state,
    )

    assert rejected.transition_status is SignalTransition.INELIGIBLE_UPDATE
    assert rejected.path_tendency is PathTendency.BASELINE
    assert rejected.proposed_path_tendency is PathTendency.HOT
    assert rejected.signal_eligible is False
    assert state.path_tendency is PathTendency.BASELINE
