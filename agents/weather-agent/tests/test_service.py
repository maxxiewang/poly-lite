import asyncio
import sqlite3
from datetime import datetime, timezone

import pytest

from weather_agent.models import (
    AnalysisProposal,
    DirectionalHeatingCase,
    EvidenceItem,
    EvidencePackage,
    HeatingPhase,
    HeatingDecisionTrace,
    PathTendency,
    Predictability,
    ThresholdQuestion,
    ThresholdVerdict,
)
from weather_agent.repository import SQLiteWeatherRepository
from weather_agent.service import build_threshold_question
from weather_agent.profiles import StationProfileRepository
from weather_agent.validation import missing_evidence_requirements, validate_proposal


UTC = timezone.utc


def _with_scene(evidence, focus_obstruction, confidence):
    return evidence.model_copy(
        update={
            "items": [
                item.model_copy(
                    update={
                        "values": {
                            **item.values,
                            "semantic_interpretation": {
                                "focus_obstruction": focus_obstruction,
                                "confidence": confidence,
                            },
                        }
                    }
                )
                if item.source_group == "satellite_scene"
                else item
                for item in evidence.items
            ]
        }
    )


class FrozenEvidenceProvider:
    async def collect(self, station, as_of, profile):
        groups = (
            "surface_observation",
            "radiation_cloud",
            "surface_radiation",
            "satellite_region",
            "satellite_scene",
            "solar_window",
        )
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[
                EvidenceItem(
                    evidence_id=f"evidence-{index}",
                    source="fixture",
                    source_group=group,
                    observed_at=as_of,
                    available_at=as_of,
                    summary=f"Frozen {group} fact.",
                    values=(
                        {"product": "CLOT"}
                        if index == 2
                        else {
                            "product": "SWR",
                            "qualifies_as_scalar_swr": True,
                        }
                        if index == 3
                        else {"semantic_status": "SUCCEEDED"}
                        if group == "satellite_scene"
                        else {"data_quality_status": "CURRENT"}
                        if group == "satellite_region"
                        else {}
                    ),
                )
                for index, group in enumerate(groups, start=1)
            ],
        )


def test_repository_migrates_legacy_decision_trace_identity(tmp_path) -> None:
    database = tmp_path / "weather.sqlite3"
    as_of = datetime(2026, 8, 28, 5, 0, tzinfo=UTC)
    proposal = AnalysisProposal(
        path_tendency=PathTendency.COLD,
        heating_phase=HeatingPhase.STALLED,
        predictability=Predictability.MEDIUM,
        rationale="Legacy trace fixture.",
    )
    common = {
        "case_strength": Predictability.MEDIUM,
        "thesis": "Legacy directional case.",
        "strongest_counterargument": "The opposite path remains possible.",
    }
    trace = HeatingDecisionTrace(
        station="ZBAA",
        as_of=as_of,
        strategy_version="legacy-v1",
        hot_case=DirectionalHeatingCase(
            stance=PathTendency.HOT,
            **common,
        ),
        cold_case=DirectionalHeatingCase(
            stance=PathTendency.COLD,
            **common,
        ),
        final_proposal=proposal,
    )
    with sqlite3.connect(database) as connection:
        connection.execute(
            """
            CREATE TABLE weather_decision_traces (
                station TEXT NOT NULL,
                as_of TEXT NOT NULL,
                strategy_version TEXT NOT NULL,
                trace_json TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (station, as_of, strategy_version)
            )
            """
        )
        connection.execute(
            """
            INSERT INTO weather_decision_traces (
                station, as_of, strategy_version, trace_json
            ) VALUES (?, ?, ?, ?)
            """,
            (
                trace.station,
                trace.as_of.isoformat(),
                trace.strategy_version,
                trace.model_dump_json(),
            ),
        )

    repository = SQLiteWeatherRepository(database)

    assert repository.list_decision_traces("ZBAA") == [trace]
    with sqlite3.connect(database) as connection:
        columns = {
            row[1]
            for row in connection.execute(
                "PRAGMA table_info(weather_decision_traces)"
            )
        }
    assert {"decision_trace_id", "task_id", "threshold_c"} <= columns


def test_zbaa_requires_both_cloud_optical_thickness_and_shortwave() -> None:
    as_of = datetime(2026, 8, 28, 5, 0, tzinfo=UTC)
    profile = StationProfileRepository().load("ZBAA")
    required_groups = [
        "surface_observation",
        "satellite_region",
        "satellite_scene",
        "solar_window",
    ]
    evidence = EvidencePackage(
        station="ZBAA",
        as_of=as_of,
        items=[
            *[
                EvidenceItem(
                    evidence_id=f"required-{index}",
                    source="fixture",
                    source_group=group,
                    observed_at=as_of,
                    available_at=as_of,
                    summary=f"Fixture {group}",
                        values=(
                            {"semantic_status": "SUCCEEDED"}
                            if group == "satellite_scene"
                            else {"data_quality_status": "CURRENT"}
                            if group == "satellite_region"
                            else {}
                    ),
                )
                for index, group in enumerate(required_groups, start=1)
            ],
            EvidenceItem(
                evidence_id="clot-only",
                source="fixture",
                source_group="radiation_cloud",
                observed_at=as_of,
                available_at=as_of,
                summary="CLOT exists but scalar SWR is absent.",
                values={"product": "CLOT"},
            ),
        ],
    )
    proposal = AnalysisProposal(
        path_tendency=PathTendency.COLD,
        heating_phase=HeatingPhase.STALLED,
        predictability=Predictability.HIGH,
        supporting_evidence_ids=["required-1", "clot-only"],
        rationale="Cloud evidence supports a cold path, but direct SWR is missing.",
    )

    signal = validate_proposal(proposal, evidence, profile)

    assert missing_evidence_requirements(evidence, profile) == [
        "surface_radiation:SWR"
    ]
    assert signal.signal_eligible is False


def test_himawari_region_quality_is_a_deterministic_publication_gate() -> None:
    as_of = datetime(2026, 8, 28, 5, 0, tzinfo=UTC)
    profile = StationProfileRepository().load("ZBAA")
    evidence = asyncio.run(
        FrozenEvidenceProvider().collect("ZBAA", as_of, profile)
    )
    region_index = next(
        index
        for index, item in enumerate(evidence.items)
        if item.source_group == "satellite_region"
    )

    assert missing_evidence_requirements(evidence, profile) == []

    fallback_items = list(evidence.items)
    fallback_items[region_index] = fallback_items[region_index].model_copy(
        update={"values": {"data_quality_status": "USABLE_WITH_FALLBACK"}}
    )
    fallback = evidence.model_copy(update={"items": fallback_items})
    assert missing_evidence_requirements(fallback, profile) == []

    degraded_items = list(evidence.items)
    degraded_items[region_index] = degraded_items[region_index].model_copy(
        update={"values": {"data_quality_status": "DEGRADED"}}
    )
    degraded = evidence.model_copy(update={"items": degraded_items})
    assert missing_evidence_requirements(degraded, profile) == [
        "satellite_region:acceptable_data_quality"
    ]


def test_high_confidence_clear_scene_can_substitute_for_sparse_clot_value() -> None:
    as_of = datetime(2026, 8, 28, 5, 0, tzinfo=UTC)
    profile = StationProfileRepository().load("ZBAA")
    evidence = EvidencePackage(
        station="ZBAA",
        as_of=as_of,
        items=[
            EvidenceItem(
                evidence_id="region",
                source="fixture",
                source_group="satellite_region",
                observed_at=as_of,
                available_at=as_of,
                summary="Current VIS/TIR scene; cloud retrieval is sparse.",
                values={
                    "products": ["VIS", "TIR", "SWR"],
                    "data_quality_status": "CURRENT",
                    "unavailable_products": ["CLOT", "CLTP"],
                },
            ),
            EvidenceItem(
                evidence_id="scene",
                source="fixture",
                source_group="satellite_scene",
                observed_at=as_of,
                available_at=as_of,
                summary="High-confidence clear focus.",
                values={
                    "semantic_status": "SUCCEEDED",
                    "semantic_validation_warnings": [],
                    "semantic_interpretation": {
                        "focus_obstruction": "CLEAR",
                        "confidence": "HIGH",
                    },
                },
            ),
            EvidenceItem(
                evidence_id="swr",
                source="fixture",
                source_group="surface_radiation",
                observed_at=as_of,
                available_at=as_of,
                summary="Calibrated point SWR.",
                values={
                    "product": "SWR",
                    "qualifies_as_scalar_swr": True,
                    "recent_six_point_mean": 620.0,
                },
            ),
        ],
    )
    reduced_profile = profile.model_copy(
        update={
            "minimum_evidence_groups": [
                "radiation_cloud",
                "surface_radiation",
                "satellite_region",
                "satellite_scene",
            ],
            "minimum_evidence_products": {
                **profile.minimum_evidence_products,
                "radiation_cloud": ["CLOT"],
            },
            "allow_clear_sky_clot_substitution": True,
        }
    )

    assert missing_evidence_requirements(evidence, reduced_profile) == []

    # MEDIUM confidence with a CLEAR focus is now sufficient when SWR is strong.
    medium_scene = _with_scene(evidence, "CLEAR", "MEDIUM")
    assert missing_evidence_requirements(medium_scene, reduced_profile) == []

    # A PARTIAL focus is also acceptable under sustained strong SWR.
    partial_scene = _with_scene(evidence, "PARTIAL", "MEDIUM")
    assert missing_evidence_requirements(partial_scene, reduced_profile) == []

    # LOW confidence and EXTENSIVE obstruction still withhold CLOT.
    low_scene = _with_scene(evidence, "CLEAR", "LOW")
    assert missing_evidence_requirements(low_scene, reduced_profile) == [
        "radiation_cloud",
        "radiation_cloud:CLOT",
    ]
    extensive_scene = _with_scene(evidence, "EXTENSIVE", "HIGH")
    assert missing_evidence_requirements(extensive_scene, reduced_profile) == [
        "radiation_cloud",
        "radiation_cloud:CLOT",
    ]

    # Weak insolation cannot waive the quantitative cloud product.
    weak_swr = evidence.model_copy(
        update={
            "items": [
                item.model_copy(
                    update={"values": {**item.values, "recent_six_point_mean": 320.0}}
                )
                if item.source_group == "surface_radiation"
                else item
                for item in evidence.items
            ]
        }
    )
    assert missing_evidence_requirements(weak_swr, reduced_profile) == [
        "radiation_cloud",
        "radiation_cloud:CLOT",
    ]


def test_zbaa_formal_signal_must_cite_successful_satellite_scene() -> None:
    as_of = datetime(2026, 8, 28, 5, 0, tzinfo=UTC)
    profile = StationProfileRepository().load("ZBAA")
    items = [
        EvidenceItem(
            evidence_id=f"required-{index}",
            source="fixture",
            source_group=group,
            observed_at=as_of,
            available_at=as_of,
            summary=f"Fixture {group}",
            values=(
                {"product": "CLOT"}
                if group == "radiation_cloud"
                else {"product": "SWR", "qualifies_as_scalar_swr": True}
                if group == "surface_radiation"
                else {"semantic_status": "SUCCEEDED"}
                if group == "satellite_scene"
                else {"data_quality_status": "CURRENT"}
                if group == "satellite_region"
                else {}
            ),
        )
        for index, group in enumerate(
            [*profile.minimum_evidence_groups, "surface_radiation"], start=1
        )
    ]
    evidence = EvidencePackage(station="ZBAA", as_of=as_of, items=items)
    proposal = AnalysisProposal(
        path_tendency=PathTendency.BASELINE,
        heating_phase=HeatingPhase.HEATING,
        predictability=Predictability.HIGH,
        supporting_evidence_ids=["required-1"],
        rationale="Surface observations alone do not complete visual review.",
    )

    signal = validate_proposal(proposal, evidence, profile)

    assert missing_evidence_requirements(evidence, profile) == []
    assert signal.signal_eligible is False

    scene_id = next(
        item.evidence_id for item in items if item.source_group == "satellite_scene"
    )
    cited_signal = validate_proposal(
        proposal.model_copy(
            update={"supporting_evidence_ids": ["required-1", scene_id]}
        ),
        evidence,
        profile,
    )
    assert cited_signal.signal_eligible is True


def test_kdal_requires_successful_satellite_and_radar_semantics_on_risk_days() -> None:
    as_of = datetime(2026, 8, 28, 18, 0, tzinfo=UTC)
    profile = StationProfileRepository().load("KDAL")
    items = [
        EvidenceItem(
            evidence_id=f"{group}-{index}",
            source="fixture",
            source_group=group,
            observed_at=as_of,
            available_at=as_of,
            summary=group,
                values=(
                    {"hazard_codes": ["CONVECTION"]}
                    if group == "forecast_context"
                    else {
                        "semantic_status": (
                            "SUCCEEDED" if group == "satellite_scene" else "FAILED"
                        )
                    }
                ),
        )
        for index, group in enumerate(profile.minimum_evidence_groups)
    ]
    evidence = EvidencePackage(station="KDAL", as_of=as_of, items=items)

    assert missing_evidence_requirements(evidence, profile) == [
        "radar_scene:semantic_success"
    ]


@pytest.mark.parametrize("hazard", ["STRONG_WIND", "CHANGE_WINDOW"])
def test_conditional_visual_policy_covers_wind_and_change_hazards(hazard) -> None:
    as_of = datetime(2026, 9, 4, 12, 0, tzinfo=UTC)
    profile = StationProfileRepository().load("SAEZ")
    items = [
        EvidenceItem(
            evidence_id=f"{group}-{index}",
            source="fixture",
            source_group=group,
            observed_at=as_of,
            available_at=as_of,
            summary=group,
            values=(
                {"hazard_codes": [hazard]}
                if group == "forecast_context"
                else {"semantic_status": "FAILED"}
                if group == "satellite_scene"
                else {}
            ),
        )
        for index, group in enumerate(profile.minimum_evidence_groups)
    ]
    evidence = EvidencePackage(station="SAEZ", as_of=as_of, items=items)

    assert missing_evidence_requirements(evidence, profile) == [
        "satellite_scene:semantic_success"
    ]


@pytest.mark.parametrize(
    "feature_values",
    [
        {"latest_wind_speed": 20},
        {"recent_wind_direction_change_degrees": 45},
    ],
)
def test_conditional_visual_policy_covers_observed_wind_changes(
    feature_values,
) -> None:
    as_of = datetime(2026, 9, 4, 12, 0, tzinfo=UTC)
    profile = StationProfileRepository().load("SAEZ")
    items = [
        EvidenceItem(
            evidence_id=f"{group}-{index}",
            source="fixture",
            source_group=group,
            observed_at=as_of,
            available_at=as_of,
            summary=group,
            values=(
                {"semantic_status": "FAILED"}
                if group == "satellite_scene"
                else {}
            ),
        )
        for index, group in enumerate(profile.minimum_evidence_groups)
    ]
    items.append(
        EvidenceItem(
            evidence_id="heating-features",
            source="fixture",
            source_group="heating_chain_features",
            observed_at=as_of,
            available_at=as_of,
            summary="Observed wind risk",
            values=feature_values,
        )
    )
    evidence = EvidencePackage(station="SAEZ", as_of=as_of, items=items)

    assert missing_evidence_requirements(evidence, profile) == [
        "satellite_scene:semantic_success"
    ]


def test_build_threshold_question_uses_only_frozen_metar() -> None:
    as_of = datetime(2026, 8, 31, 2, 0, tzinfo=UTC)
    evidence = EvidencePackage(
        station="ZBAA",
        as_of=as_of,
        items=[
            EvidenceItem(
                evidence_id="features",
                source="fixture",
                source_group="heating_chain_features",
                observed_at=as_of,
                available_at=as_of,
                summary="Current maximum 28 C.",
                values={
                    "maximum_temperature_c_so_far": 28.0,
                    "latest_temperature_c": 28.0,
                },
            ),
        ],
    )

    question = build_threshold_question(evidence, 29.0)

    assert question.already_crossed is False
    assert question.operator == ">"
    assert question.required_reported_temperature_c == 30
    assert question.remaining_warming_required_c == 2.0


def test_equal_integer_report_does_not_cross_strict_threshold() -> None:
    as_of = datetime(2026, 8, 31, 2, 0, tzinfo=UTC)
    evidence = EvidencePackage(
        station="ZBAA",
        as_of=as_of,
        items=[
            EvidenceItem(
                evidence_id="features",
                source="fixture",
                source_group="heating_chain_features",
                observed_at=as_of,
                available_at=as_of,
                summary="Current maximum equals the threshold.",
                values={
                    "maximum_temperature_c_so_far": 29.0,
                    "latest_temperature_c": 29.0,
                },
            )
        ],
    )

    question = build_threshold_question(evidence, 29.0)

    assert question.already_crossed is False
    assert question.required_reported_temperature_c == 30
    assert question.remaining_warming_required_c == 1.0


@pytest.mark.parametrize(
    "maximum,latest,crossed,remaining",
    [(29, 26, False, 4), (30, 26, True, 0), (29, None, False, None)],
)
def test_threshold_recovery_uses_current_temperature(maximum, latest, crossed, remaining):
    as_of = datetime(2026, 8, 31, 18, 0, tzinfo=UTC)
    evidence = EvidencePackage(station="SBGR", as_of=as_of, items=[
        EvidenceItem(
            evidence_id="features", source="fixture",
            source_group="heating_chain_features", observed_at=as_of,
            available_at=as_of, summary="Cooling after an earlier maximum",
            values={"maximum_temperature_c_so_far": maximum, "latest_temperature_c": latest},
        )
    ])
    question = build_threshold_question(evidence, 29)
    assert question.current_temperature_c == latest
    assert question.already_crossed is crossed
    assert question.remaining_warming_required_c == remaining


def test_threshold_eligibility_is_independent_of_path_direction() -> None:
    as_of = datetime(2026, 8, 31, 2, 0, tzinfo=UTC)
    profile = StationProfileRepository().load("ZBAA")
    groups = (
        "surface_observation",
        "radiation_cloud",
        "surface_radiation",
        "satellite_region",
        "satellite_scene",
        "solar_window",
    )
    evidence = EvidencePackage(
        station="ZBAA",
        as_of=as_of,
        items=[
            EvidenceItem(
                evidence_id=f"required-{index}",
                source="fixture",
                source_group=group,
                observed_at=as_of,
                available_at=as_of,
                summary=f"Fixture {group}",
                values=(
                    {"product": "CLOT"}
                    if group == "radiation_cloud"
                    else {"product": "SWR", "qualifies_as_scalar_swr": True}
                    if group == "surface_radiation"
                        else {"semantic_status": "SUCCEEDED"}
                        if group == "satellite_scene"
                        else {"data_quality_status": "CURRENT"}
                        if group == "satellite_region"
                        else {}
                ),
            )
            for index, group in enumerate(groups, start=1)
        ],
    )
    proposal = AnalysisProposal(
        path_tendency=PathTendency.UNRESOLVED,
        heating_phase=HeatingPhase.HEATING,
        predictability=Predictability.LOW,
        supporting_evidence_ids=["required-1", "required-5"],
        rationale="The relative path is unresolved.",
        threshold_c=29,
        threshold_verdict=ThresholdVerdict.EXCEEDS_THRESHOLD,
        threshold_predictability=Predictability.HIGH,
        threshold_rationale="The lower threshold can still be decided.",
    )

    signal = validate_proposal(
        proposal,
        evidence,
        profile,
        threshold_question=ThresholdQuestion(threshold_c=29),
    )

    assert signal.signal_eligible is False
    assert signal.threshold_signal_eligible is True


def test_threshold_signal_cannot_be_published_from_context_alone() -> None:
    as_of = datetime(2026, 8, 31, 2, 0, tzinfo=UTC)
    # This test isolates the cross-airport grounding rule; it deliberately uses
    # a minimal synthetic evidence policy instead of depending on ZHHH's full
    # production policy.
    profile = StationProfileRepository().load("ZHHH").model_copy(
        update={
            "minimum_evidence_groups": [
                "surface_observation",
                "radiation_cloud",
                "forecast_context",
            ],
            "minimum_evidence_products": {"radiation_cloud": ["CLOT"]},
                "minimum_semantic_success_groups": [],
                "conditional_semantic_success_groups": [],
                "allowed_data_quality_statuses_by_group": {},
            }
        )
    evidence = EvidencePackage(
        station="ZHHH",
        as_of=as_of,
        items=[
            EvidenceItem(
                evidence_id=evidence_id,
                source="fixture",
                source_group=source_group,
                observed_at=as_of,
                available_at=as_of,
                summary=f"Fixture {source_group}",
                values={"product": "CLOT"} if source_group == "radiation_cloud" else {},
            )
            for evidence_id, source_group in (
                ("surface", "surface_observation"),
                ("cloud", "radiation_cloud"),
                ("taf", "forecast_context"),
            )
        ],
    )
    proposal = AnalysisProposal(
        path_tendency=PathTendency.COLD,
        heating_phase=HeatingPhase.STALLED,
        predictability=Predictability.MEDIUM,
        supporting_evidence_ids=["taf"],
        rationale="Only contextual guidance supports this proposal.",
        threshold_c=29,
        threshold_verdict=ThresholdVerdict.DOES_NOT_EXCEED_THRESHOLD,
        threshold_predictability=Predictability.MEDIUM,
        threshold_rationale="Context alone is insufficient for publication.",
    )

    contextual_only = validate_proposal(
        proposal,
        evidence,
        profile,
        threshold_question=ThresholdQuestion(threshold_c=29),
    )
    grounded = validate_proposal(
        proposal.model_copy(
            update={"supporting_evidence_ids": ["surface", "cloud", "taf"]}
        ),
        evidence,
        profile,
        threshold_question=ThresholdQuestion(threshold_c=29),
    )

    assert missing_evidence_requirements(evidence, profile) == []
    assert contextual_only.threshold_signal_eligible is False
    assert grounded.threshold_signal_eligible is True
