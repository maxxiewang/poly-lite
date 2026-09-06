"""Sequential observation state and anti-churn controls for same-day analysis."""

from __future__ import annotations

import hashlib
import json
from datetime import date

from weather_agent.models import (
    EvidencePackage,
    ObservationContext,
    PathTendency,
    Predictability,
    SignalTransition,
    WeatherSignal,
    WeatherState,
)


MATERIAL_OBSERVATION_GROUPS = frozenset(
    {
        "surface_observation",
        "radiation_cloud",
        "surface_radiation",
        "satellite_scene",
        "radar_scene",
        "forecast_context",
        "nwp_background",
    }
)


def physical_evidence_fingerprint(package: EvidencePackage) -> str:
    """Identify one threshold-independent airport-day physical snapshot.

    Run ids, evidence ids, the requested threshold and solar-geometry clock are
    deliberately excluded. Different threshold questions over the same frozen
    observations must therefore share this identity and obey monotonicity.
    """
    signatures = evidence_group_signatures(package)
    physical = {
        source_group: signatures[source_group]
        for source_group in sorted(MATERIAL_OBSERVATION_GROUPS)
        if source_group in signatures
    }
    payload = json.dumps(
        physical,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def evidence_group_signatures(package: EvidencePackage) -> dict[str, str]:
    """Hash observed facts by source group without relying on run-specific ids."""
    grouped: dict[str, list[dict]] = {}
    for item in package.items:
        grouped.setdefault(item.source_group, []).append(
            {
                "observed_at": item.observed_at.isoformat(),
                "values": item.values,
            }
        )
    signatures = {}
    for source_group, records in grouped.items():
        canonical_records = sorted(
            records,
            key=lambda record: json.dumps(
                record, ensure_ascii=False, sort_keys=True, default=str
            ),
        )
        payload = json.dumps(
            canonical_records,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
            default=str,
        ).encode("utf-8")
        signatures[source_group] = hashlib.sha256(payload).hexdigest()
    return signatures


def build_observation_context(
    package: EvidencePackage, previous_state: WeatherState | None
) -> ObservationContext:
    signatures = evidence_group_signatures(package)
    previous_signatures = previous_state.evidence_signatures if previous_state else {}
    changed = sorted(
        source_group
        for source_group, signature in signatures.items()
        if previous_signatures.get(source_group) != signature
    )
    unchanged = sorted(set(signatures) - set(changed))
    elapsed_minutes = None
    if previous_state and previous_state.last_updated_at:
        elapsed_minutes = max(
            0.0,
            round(
                (package.as_of - previous_state.last_updated_at).total_seconds() / 60,
                3,
            ),
        )
    return ObservationContext(
        previous_updated_at=(
            previous_state.last_updated_at if previous_state else None
        ),
        elapsed_minutes=elapsed_minutes,
        changed_evidence_groups=changed,
        unchanged_evidence_groups=unchanged,
        material_changed_groups=sorted(
            set(changed).intersection(MATERIAL_OBSERVATION_GROUPS)
        ),
        previous_path_tendency=(
            previous_state.path_tendency if previous_state else None
        ),
        pending_path_tendency=(
            previous_state.pending_path_tendency if previous_state else None
        ),
        pending_path_confirmation_count=(
            previous_state.pending_path_confirmation_count if previous_state else 0
        ),
    )


def stabilize_weather_signal(
    signal: WeatherSignal,
    evidence: EvidencePackage,
    local_date: date,
    previous_state: WeatherState | None,
    *,
    required_path_change_confirmations: int = 2,
) -> tuple[WeatherSignal, WeatherState]:
    """Apply evidence-aware hysteresis after model analysis.

    The model remains free to propose a new path, but a persisted path change
    requires materially changed observations in consecutive runs. Pending path
    changes are deliberately ineligible for investment handoff.
    """
    if required_path_change_confirmations < 1:
        raise ValueError("required_path_change_confirmations must be positive")

    context = build_observation_context(evidence, previous_state)
    signatures = evidence_group_signatures(evidence)
    proposed = signal.path_tendency
    evidence_groups = {item.evidence_id: item.source_group for item in evidence.items}
    citation_groups = {
        "supporting_evidence_groups": sorted(
            {
                evidence_groups[evidence_id]
                for evidence_id in signal.supporting_evidence_ids
            }
        ),
        "counter_evidence_groups": sorted(
            {
                evidence_groups[evidence_id]
                for evidence_id in signal.counter_evidence_ids
            }
        ),
    }

    if previous_state is None:
        confirmation_count = (
            1
            if signal.signal_eligible and proposed is not PathTendency.UNRESOLVED
            else 0
        )
        transition = SignalTransition.INITIAL
        continuity_reason = "Initial validated path for the airport-day."
        stabilized = signal.model_copy(
            update={
                "proposed_path_tendency": proposed,
                "transition_status": transition,
                "path_confirmation_count": confirmation_count,
                "new_evidence_groups": context.changed_evidence_groups,
                "material_new_evidence_groups": context.material_changed_groups,
                **citation_groups,
                "continuity_reason": continuity_reason,
            }
        )
        return stabilized, _state_from_signal(
            stabilized, local_date, signatures, transition
        )

    if (
        not signal.signal_eligible
        or proposed is PathTendency.UNRESOLVED
        or signal.predictability is Predictability.LOW
    ):
        transition = SignalTransition.INELIGIBLE_UPDATE
        continuity_reason = (
            "The new proposal is not eligible to replace the last validated path."
        )
        stabilized = signal.model_copy(
            update={
                "path_tendency": previous_state.path_tendency,
                "proposed_path_tendency": proposed,
                "signal_eligible": False,
                "transition_status": transition,
                "path_confirmation_count": previous_state.path_confirmation_count,
                "pending_path_tendency": previous_state.pending_path_tendency,
                "pending_path_confirmation_count": (
                    previous_state.pending_path_confirmation_count
                ),
                "new_evidence_groups": context.changed_evidence_groups,
                "material_new_evidence_groups": context.material_changed_groups,
                **citation_groups,
                "continuity_reason": continuity_reason,
            }
        )
        return stabilized, _state_from_signal(
            stabilized,
            local_date,
            signatures,
            transition,
            previous_state=previous_state,
        )

    if proposed is previous_state.path_tendency:
        state_changed = (
            signal.heating_phase is not previous_state.heating_phase
            or signal.predictability is not previous_state.predictability
            or signal.dominant_mechanism != previous_state.dominant_mechanism
        )
        transition = (
            SignalTransition.STATE_UPDATE if state_changed else SignalTransition.STABLE
        )
        confirmation_count = previous_state.path_confirmation_count + 1
        continuity_reason = (
            "The proposed path agrees with the persisted path; phase, mechanism, "
            "or confidence may update without changing direction."
        )
        stabilized = signal.model_copy(
            update={
                "proposed_path_tendency": proposed,
                "transition_status": transition,
                "path_confirmation_count": confirmation_count,
                "pending_path_tendency": None,
                "pending_path_confirmation_count": 0,
                "new_evidence_groups": context.changed_evidence_groups,
                "material_new_evidence_groups": context.material_changed_groups,
                **citation_groups,
                "continuity_reason": continuity_reason,
            }
        )
        return stabilized, _state_from_signal(
            stabilized, local_date, signatures, transition
        )

    has_material_change = bool(context.material_changed_groups)
    if previous_state.pending_path_tendency is proposed:
        pending_count = previous_state.pending_path_confirmation_count
    else:
        pending_count = 0
    if has_material_change:
        pending_count += 1

    if pending_count >= required_path_change_confirmations:
        transition = SignalTransition.PATH_CHANGE_CONFIRMED
        continuity_reason = (
            f"Path change to {proposed.value} accepted after {pending_count} "
            "materially updated observation rounds."
        )
        stabilized = signal.model_copy(
            update={
                "proposed_path_tendency": proposed,
                "transition_status": transition,
                "path_confirmation_count": 1,
                "pending_path_tendency": None,
                "pending_path_confirmation_count": 0,
                "new_evidence_groups": context.changed_evidence_groups,
                "material_new_evidence_groups": context.material_changed_groups,
                **citation_groups,
                "continuity_reason": continuity_reason,
            }
        )
        return stabilized, _state_from_signal(
            stabilized, local_date, signatures, transition
        )

    transition = SignalTransition.PATH_CHANGE_PENDING
    continuity_reason = (
        f"Proposed {proposed.value} path has {pending_count}/"
        f"{required_path_change_confirmations} materially updated confirmations; "
        f"persisting {previous_state.path_tendency.value} until confirmed."
    )
    stabilized = signal.model_copy(
        update={
            "path_tendency": previous_state.path_tendency,
            "proposed_path_tendency": proposed,
            "signal_eligible": False,
            "transition_status": transition,
            "path_confirmation_count": previous_state.path_confirmation_count,
            "pending_path_tendency": proposed,
            "pending_path_confirmation_count": pending_count,
            "new_evidence_groups": context.changed_evidence_groups,
            "material_new_evidence_groups": context.material_changed_groups,
            **citation_groups,
            "continuity_reason": continuity_reason,
        }
    )
    return stabilized, _state_from_signal(
        stabilized, local_date, signatures, transition
    )


def _state_from_signal(
    signal: WeatherSignal,
    local_date: date,
    signatures: dict[str, str],
    transition: SignalTransition,
    *,
    previous_state: WeatherState | None = None,
) -> WeatherState:
    retain_previous_thesis = transition is SignalTransition.INELIGIBLE_UPDATE
    return WeatherState(
        station=signal.station,
        local_date=local_date,
        path_tendency=signal.path_tendency,
        heating_phase=(
            previous_state.heating_phase
            if retain_previous_thesis and previous_state
            else signal.heating_phase
        ),
        dominant_mechanism=(
            previous_state.dominant_mechanism
            if retain_previous_thesis and previous_state
            else signal.dominant_mechanism
        ),
        predictability=(
            previous_state.predictability
            if retain_previous_thesis and previous_state
            else signal.predictability
        ),
        last_updated_at=signal.as_of,
        path_confirmation_count=signal.path_confirmation_count,
        pending_path_tendency=signal.pending_path_tendency,
        pending_path_confirmation_count=signal.pending_path_confirmation_count,
        evidence_signatures=signatures,
        last_supporting_evidence_ids=(
            previous_state.last_supporting_evidence_ids
            if retain_previous_thesis and previous_state
            else signal.supporting_evidence_ids
        ),
        last_counter_evidence_ids=(
            previous_state.last_counter_evidence_ids
            if retain_previous_thesis and previous_state
            else signal.counter_evidence_ids
        ),
        last_invalidation_conditions=(
            previous_state.last_invalidation_conditions
            if retain_previous_thesis and previous_state
            else signal.invalidation_conditions
        ),
        last_rationale=(
            previous_state.last_rationale
            if retain_previous_thesis and previous_state
            else signal.rationale
        ),
        last_transition=transition,
    )
