import asyncio
import sqlite3
from datetime import datetime, timezone

import pytest

from weather_agent.models import (
    AnalysisProposal,
    AnalystDecision,
    CaseFileAssessment,
    DirectionalHeatingCase,
    EvidenceAssessmentStatus,
    EvidenceItem,
    EvidencePackage,
    HeatingPhase,
    HeatingDecisionTrace,
    InvestigationCaseFile,
    InvestigationFindings,
    PathTendency,
    Predictability,
    ThresholdDecisionTrace,
    ThresholdQuestion,
    ThresholdScenarioCase,
    ThresholdScenarioSide,
    ThresholdVerdict,
)
from weather_agent.repository import SQLiteWeatherRepository
from weather_agent.service import WeatherAnalysisService
from weather_agent.service import build_threshold_question
from weather_agent.profiles import StationProfileRepository
from weather_agent.validation import missing_evidence_requirements, validate_proposal


UTC = timezone.utc


class FrozenEvidenceProvider:
    async def collect(self, station, as_of, profile):
        groups = (
            "surface_observation",
            "radiation_cloud",
            "surface_radiation",
            "satellite_region",
            "satellite_scene",
            "baseline_comparison",
            "solar_window",
            "observed_heating_status",
            "recovery_capacity",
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


class FixedAnalyst:
    async def analyze(self, request, profile):
        return AnalysisProposal(
            path_tendency=PathTendency.COLD,
            heating_phase=HeatingPhase.RECOVERING,
            dominant_mechanism="CLOUD_RADIATION",
            predictability=Predictability.HIGH,
            supporting_evidence_ids=["evidence-1", "evidence-2", "evidence-5"],
            counter_evidence_ids=["evidence-3"],
            uncertainties=["Cloud clearance durability"],
            invalidation_conditions=["Sustained above-baseline radiation"],
            rationale="Heating resumed, but the accumulated deficit remains.",
        )


def test_service_validates_and_persists_the_run(tmp_path) -> None:
    repository = SQLiteWeatherRepository(tmp_path / "weather.sqlite3")
    service = WeatherAnalysisService(
        evidence_provider=FrozenEvidenceProvider(),
        analyst=FixedAnalyst(),
        repository=repository,
    )
    as_of = datetime(2026, 8, 28, 5, 0, tzinfo=UTC)

    run = asyncio.run(service.run("ZBAA", as_of))
    saved = repository.load_state("ZBAA", run.state.local_date)

    assert run.signal.signal_eligible is True
    assert run.signal.policy_version == "zbaa-v6"
    assert saved == run.state
    assert repository.count_signals() == 1
    assert repository.list_evidence_snapshots("ZBAA") == [run.evidence]


def test_service_persists_the_hot_cold_decision_trace(tmp_path) -> None:
    class DebateAnalyst(FixedAnalyst):
        async def analyze(self, request, profile):
            proposal = await super().analyze(request, profile)
            case_fields = {
                "case_strength": Predictability.MEDIUM,
                "mechanism_chain": ["evidence", "path"],
                "counter_evidence_ids": [],
                "strongest_counterargument": "The other path remains possible.",
            }
            return AnalystDecision(
                proposal=proposal,
                trace=HeatingDecisionTrace(
                    station=profile.station,
                    as_of=request.evidence.as_of,
                    strategy_version="test-debate-v1",
                    hot_case=DirectionalHeatingCase(
                        stance=PathTendency.HOT,
                        thesis="Radiation could support recovery.",
                        supporting_evidence_ids=["evidence-3"],
                        **case_fields,
                    ),
                    cold_case=DirectionalHeatingCase(
                        stance=PathTendency.COLD,
                        thesis="Cloud could preserve the heating debt.",
                        supporting_evidence_ids=["evidence-2"],
                        **case_fields,
                    ),
                    final_proposal=proposal,
                ),
            )

    repository = SQLiteWeatherRepository(tmp_path / "weather.sqlite3")
    service = WeatherAnalysisService(
        evidence_provider=FrozenEvidenceProvider(),
        analyst=DebateAnalyst(),
        repository=repository,
    )

    run = asyncio.run(
        service.run("ZBAA", datetime(2026, 8, 28, 5, 0, tzinfo=UTC))
    )

    traces = repository.list_decision_traces("ZBAA")
    assert run.decision_trace == traces[0]
    assert traces[0].hot_case.stance is PathTendency.HOT
    assert traces[0].cold_case.stance is PathTendency.COLD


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


def test_service_persists_scientific_case_file_and_threshold_trace(tmp_path) -> None:
    class ScientificThresholdAnalyst:
        async def analyze(self, request, profile):
            question = request.threshold_question
            assert question is not None
            assessment = CaseFileAssessment(
                status=EvidenceAssessmentStatus.SUPPORTIVE,
                finding="The frozen observations support continued heating.",
                confidence=Predictability.MEDIUM,
                supporting_evidence_ids=["evidence-1"],
            )
            case_file = InvestigationCaseFile(
                station=profile.station,
                as_of=request.evidence.as_of,
                case_file_version="test-case-v1",
                task=question,
                evidence_ids=sorted(
                    item.evidence_id for item in request.evidence.items
                ),
                findings=InvestigationFindings(
                    phenomenon=assessment,
                    regional_consistency=assessment,
                    normal_comparison=assessment,
                    surface_energy=assessment,
                    cloud_attribution=assessment,
                    independent_verification=assessment,
                    background_modifiers=assessment,
                    remaining_heating_assessment=assessment,
                    causal_chain=["observed heating", "strict crossing remains plausible"],
                    evidence_quality=Predictability.MEDIUM,
                    stop_reason="Both threshold scenarios can be compared.",
                ),
            )
            proposal = AnalysisProposal(
                path_tendency=PathTendency.HOT,
                heating_phase=HeatingPhase.HEATING,
                predictability=Predictability.MEDIUM,
                supporting_evidence_ids=["evidence-1", "evidence-5"],
                rationale="Observed heating remains active.",
                threshold_c=question.threshold_c,
                threshold_verdict=ThresholdVerdict.EXCEEDS_THRESHOLD,
                threshold_predictability=Predictability.MEDIUM,
                threshold_rationale="A valid 30 C report remains plausible.",
            )
            common = {
                "case_strength": Predictability.MEDIUM,
                "mechanism_chain": ["case-file fact", "threshold outcome"],
                "supporting_evidence_ids": ["evidence-1"],
                "strongest_counterargument": "The opposite side remains possible.",
            }
            return AnalystDecision(
                proposal=proposal,
                trace=ThresholdDecisionTrace(
                    station=profile.station,
                    as_of=request.evidence.as_of,
                    strategy_version="test-threshold-v1",
                    investigation_case_file=case_file,
                    exceeds_case=ThresholdScenarioCase(
                        side=ThresholdScenarioSide.EXCEEDS_THRESHOLD,
                        thesis="Heating continues to 30 C.",
                        **common,
                    ),
                    does_not_exceed_case=ThresholdScenarioCase(
                        side=ThresholdScenarioSide.DOES_NOT_EXCEED_THRESHOLD,
                        thesis="Heating stalls at or below 29 C.",
                        **common,
                    ),
                    final_proposal=proposal,
                ),
            )

    repository = SQLiteWeatherRepository(tmp_path / "weather.sqlite3")
    service = WeatherAnalysisService(
        evidence_provider=FrozenEvidenceProvider(),
        analyst=ScientificThresholdAnalyst(),
        repository=repository,
    )

    run = asyncio.run(
        service.run(
            "ZBAA",
            datetime(2026, 8, 28, 5, 0, tzinfo=UTC),
            threshold_c=29,
        )
    )

    saved = repository.list_decision_traces("ZBAA")
    assert saved == [run.decision_trace]
    assert isinstance(saved[0], ThresholdDecisionTrace)
    assert saved[0].investigation_case_file.task.operator == ">"


def test_service_rejects_evidence_ids_invented_by_the_analyst(tmp_path) -> None:
    class InventingAnalyst(FixedAnalyst):
        async def analyze(self, request, profile):
            proposal = await super().analyze(request, profile)
            return proposal.model_copy(
                update={"supporting_evidence_ids": ["not-in-snapshot"]}
            )

    repository = SQLiteWeatherRepository(tmp_path / "weather.sqlite3")
    service = WeatherAnalysisService(
        evidence_provider=FrozenEvidenceProvider(),
        analyst=InventingAnalyst(),
        repository=repository,
    )

    try:
        asyncio.run(service.run("KDAL", datetime(2026, 8, 28, 5, 0, tzinfo=UTC)))
    except ValueError as error:
        assert "unknown evidence" in str(error)
    else:
        raise AssertionError("invented evidence id should have been rejected")

    assert repository.count_signals() == 0


def test_service_retries_unknown_evidence_once_on_same_snapshot(tmp_path) -> None:
    class RecoveringAnalyst(FixedAnalyst):
        calls = 0

        async def analyze(self, request, profile):
            self.calls += 1
            proposal = await super().analyze(request, profile)
            if self.calls == 1:
                return proposal.model_copy(
                    update={"supporting_evidence_ids": ["invented-first-attempt"]}
                )
            return proposal

    analyst = RecoveringAnalyst()
    repository = SQLiteWeatherRepository(tmp_path / "weather.sqlite3")
    service = WeatherAnalysisService(
        evidence_provider=FrozenEvidenceProvider(),
        analyst=analyst,
        repository=repository,
    )

    run = asyncio.run(
        service.run("ZBAA", datetime(2026, 8, 28, 5, 0, tzinfo=UTC))
    )

    assert analyst.calls == 2
    assert run.signal.signal_eligible is True
    assert repository.count_signals() == 1


def test_zbaa_requires_both_cloud_optical_thickness_and_shortwave() -> None:
    as_of = datetime(2026, 8, 28, 5, 0, tzinfo=UTC)
    profile = StationProfileRepository().load("ZBAA")
    required_groups = [
        "surface_observation",
        "satellite_region",
        "satellite_scene",
        "baseline_comparison",
        "solar_window",
        "observed_heating_status",
        "recovery_capacity",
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
            ]
        }
    )

    assert missing_evidence_requirements(evidence, reduced_profile) == []

    uncertain_scene = evidence.model_copy(
        update={
            "items": [
                item.model_copy(
                    update={
                        "values": {
                            **item.values,
                            "semantic_interpretation": {
                                "focus_obstruction": "CLEAR",
                                "confidence": "MEDIUM",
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
    assert missing_evidence_requirements(uncertain_scene, reduced_profile) == [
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


def test_validation_copies_deterministic_temperature_outlook_to_signal() -> None:
    as_of = datetime(2026, 8, 28, 18, 0, tzinfo=UTC)
    profile = StationProfileRepository().load("KDAL")
    items = [
        EvidenceItem(
            evidence_id=f"required-{index}",
            source="fixture",
            source_group=group,
            observed_at=as_of,
            available_at=as_of,
            summary=group,
            values=(
                {
                    "forecast_high_temperature_c": 37.0,
                    "forecast_high_temperature_lower_c": 36.0,
                    "forecast_high_temperature_upper_c": 38.0,
                    "sample_days": 42,
                    "outlook_version": "test-v1",
                }
                if group == "temperature_outlook"
                else {"semantic_status": "SUCCEEDED"}
                if group in {"satellite_scene", "radar_scene"}
                else {}
            ),
        )
        for index, group in enumerate(profile.minimum_evidence_groups)
    ]
    proposal = AnalysisProposal(
        path_tendency=PathTendency.BASELINE,
        heating_phase=HeatingPhase.HEATING,
        predictability=Predictability.HIGH,
        supporting_evidence_ids=["required-0"],
        rationale="Baseline warming continues.",
    )

    signal = validate_proposal(
        proposal, EvidencePackage(station="KDAL", as_of=as_of, items=items), profile
    )

    assert signal.signal_eligible is True
    assert signal.forecast_high_temperature_c == 37.0
    assert signal.forecast_high_temperature_lower_c == 36.0
    assert signal.forecast_high_temperature_upper_c == 38.0
    assert signal.temperature_outlook_sample_days == 42


def test_build_threshold_question_uses_frozen_metar_and_historical_samples() -> None:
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
            EvidenceItem(
                evidence_id="outlook",
                source="fixture",
                source_group="temperature_outlook",
                observed_at=as_of,
                available_at=as_of,
                summary="Historical sample highs.",
                values={"forecast_sample_highs_c": [28.0, 29.0, 30.0, 31.0]},
            ),
        ],
    )

    question = build_threshold_question(evidence, 29.0)

    assert question.already_crossed is False
    assert question.operator == ">"
    assert question.required_reported_temperature_c == 30
    assert question.remaining_warming_required_c == 2.0
    assert question.historical_cross_rate == 0.5
    assert question.historical_sample_days == 4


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
        "baseline_comparison",
        "solar_window",
        "observed_heating_status",
        "recovery_capacity",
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


def test_threshold_signal_cannot_be_published_from_baseline_and_nwp_alone() -> None:
    as_of = datetime(2026, 8, 31, 2, 0, tzinfo=UTC)
    # This test isolates the cross-airport grounding rule; it deliberately uses
    # a minimal synthetic evidence policy instead of depending on ZHHH's full
    # production policy.
    profile = StationProfileRepository().load("ZHHH").model_copy(
        update={
            "minimum_evidence_groups": [
                "surface_observation",
                "radiation_cloud",
                "baseline_comparison",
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
                ("baseline", "baseline_comparison"),
                ("nwp", "nwp_consensus"),
            )
        ],
    )
    proposal = AnalysisProposal(
        path_tendency=PathTendency.COLD,
        heating_phase=HeatingPhase.STALLED,
        predictability=Predictability.MEDIUM,
        supporting_evidence_ids=["baseline", "nwp"],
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
            update={"supporting_evidence_ids": ["surface", "baseline", "nwp"]}
        ),
        evidence,
        profile,
        threshold_question=ThresholdQuestion(threshold_c=29),
    )

    assert missing_evidence_requirements(evidence, profile) == []
    assert contextual_only.threshold_signal_eligible is False
    assert grounded.threshold_signal_eligible is True
