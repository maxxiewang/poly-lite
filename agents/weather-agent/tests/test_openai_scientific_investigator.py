import asyncio
import json
import pytest
from research_fixtures import PhysicalDiagnosis, diagnosis_fixture
from datetime import datetime, timezone
from types import SimpleNamespace
from agents.exceptions import ModelBehaviorError

from weather_agent.investigation import (
    InvestigationSession,
    InvestigationToolRegistry,
    RegisteredEvidenceTool,
)
from weather_agent.models import (
    AnalysisRequest,
    AnalogDaySelection,
    AnalogDaySelectionStatus,
    AlternativeExplanation,
    AlternativeExplanationStatus,
    CausalConclusionStatus,
    CaseFileAssessment,
    EvidenceAssessmentStatus,
    EvidenceItem,
    EvidencePackage,
    InvestigationFindings,
    HypothesisCategory,
    MandatoryMechanismHypotheses,
    MechanismHypothesis,
    MechanismHypothesisFinding,
    Predictability,
    StructuredInvestigationFindings,
    ThresholdQuestion,
)
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.openai_scientific_investigator import (
    InvestigationOutputValidationError,
    OpenAIScientificWeatherInvestigator,
)
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc
AS_OF = datetime(2026, 8, 31, 2, 0, tzinfo=UTC)


@pytest.mark.parametrize('session_mode', [False, True])
def test_transport_and_invalid_evidence_share_one_stage_budget(session_mode):
    calls = []

    async def fake_run(agent, *, input, context, max_turns):
        if agent.output_type is PhysicalDiagnosis:
            return SimpleNamespace(final_output=diagnosis_fixture(json.loads(input)))
        calls.append(input)
        if len(calls) == 1:
            raise ModelBehaviorError('invalid JSON')
        return SimpleNamespace(final_output=_findings('invented-evidence'))

    base = OpenAIWeatherAnalyst(model='offline', stage_max_attempts=2, stage_retry_backoff_seconds=0)
    investigator = OpenAIScientificWeatherInvestigator(base, run_agent=fake_run)
    profile = StationProfileRepository().load('ZBAA')
    request = _request()
    if session_mode:
        session = InvestigationSession(station='ZBAA', as_of=AS_OF, profile=profile,
            initial_evidence=request.evidence, registry=InvestigationToolRegistry(), enrichers=[], max_tool_calls=0)
        operation = investigator.investigate_session(session, request.threshold_question, None)
    else:
        operation = investigator.investigate(request, profile)
    with pytest.raises(InvestigationOutputValidationError) as failure:
        asyncio.run(operation)
    assert len(calls) == 2
    assert calls[0] == calls[1]
    assert failure.value.model_attempts == 2


def _findings(evidence_id: str) -> InvestigationFindings:
    assessment = CaseFileAssessment(
        status=EvidenceAssessmentStatus.MIXED,
        finding="The frozen evidence supports a bounded but unresolved mechanism.",
        confidence=Predictability.MEDIUM,
        supporting_evidence_ids=[evidence_id],
    )
    hypotheses = [
        MechanismHypothesis(
            hypothesis_id=category.value.lower(),
            category=category,
            statement=f"Test {category.value} against the frozen evidence.",
            status=AlternativeExplanationStatus.OPEN,
            threshold_effect=EvidenceAssessmentStatus.MIXED,
            expected_signatures=["A distinguishable observed signature."],
            rationale="The fixture keeps every required explanation live.",
            supporting_evidence_ids=[evidence_id],
        )
        for category in (
            HypothesisCategory.NORMAL_VARIABILITY,
            HypothesisCategory.HEATING_LIMITING,
            HypothesisCategory.HEATING_ENHANCING,
            HypothesisCategory.OBSERVATION_OR_DATA_QUALITY,
        )
    ]
    return InvestigationFindings(
        phenomenon=assessment,
        regional_consistency=assessment,
        surface_energy=assessment,
        cloud_attribution=assessment,
        independent_verification=assessment,
        background_modifiers=assessment,
        remaining_heating_assessment=assessment,
        competing_hypotheses=hypotheses,
        causal_conclusion_status=CausalConclusionStatus.PARTIAL,
        causal_chain=["observed energy", "remaining threshold opportunity"],
        unresolved_questions=["Cloud evolution"],
        evidence_quality=Predictability.MEDIUM,
        stop_reason="The evidence can support two explicit threshold scenarios.",
    )


def _structured_findings(evidence_id: str) -> StructuredInvestigationFindings:
    persisted = _findings(evidence_id)
    by_category = {
        hypothesis.category: MechanismHypothesisFinding.model_validate(
            hypothesis.model_dump(exclude={"hypothesis_id", "category"})
        )
        for hypothesis in persisted.competing_hypotheses
    }
    return StructuredInvestigationFindings(
        phenomenon=persisted.phenomenon,
        regional_consistency=persisted.regional_consistency,
        surface_energy=persisted.surface_energy,
        cloud_attribution=persisted.cloud_attribution,
        independent_verification=persisted.independent_verification,
        background_modifiers=persisted.background_modifiers,
        remaining_heating_assessment=persisted.remaining_heating_assessment,
        mandatory_hypotheses=MandatoryMechanismHypotheses(
            normal_variability=by_category[HypothesisCategory.NORMAL_VARIABILITY],
            heating_limiting=by_category[HypothesisCategory.HEATING_LIMITING],
            heating_enhancing=by_category[HypothesisCategory.HEATING_ENHANCING],
            observation_or_data_quality=by_category[
                HypothesisCategory.OBSERVATION_OR_DATA_QUALITY
            ],
        ),
        causal_conclusion_status=CausalConclusionStatus.ESTABLISHED,
        causal_chain=["observed energy", "remaining threshold opportunity"],
        unresolved_questions=persisted.unresolved_questions,
        evidence_quality=persisted.evidence_quality,
        stop_reason=persisted.stop_reason,
    )


def _request() -> AnalysisRequest:
    return AnalysisRequest(
        evidence=EvidencePackage(
            station="ZBAA",
            as_of=AS_OF,
            items=[
                EvidenceItem(
                    evidence_id="known",
                    source="fixture",
                    source_group="surface_observation",
                    observed_at=AS_OF,
                    available_at=AS_OF,
                    summary="Known frozen evidence.",
                )
            ],
        ),
        threshold_question=ThresholdQuestion(
            threshold_c=29,
            current_max_temperature_c=28,
            remaining_warming_required_c=2,
        ),
    )


def test_scientific_investigator_binds_identity_and_strict_task_in_python() -> None:
    seen_payload: dict = {}

    async def fake_run(agent, *, input, context, max_turns):
        if agent.output_type is PhysicalDiagnosis:
            return SimpleNamespace(final_output=diagnosis_fixture(json.loads(input)))
        seen_payload.update(json.loads(input))
        return SimpleNamespace(final_output=_findings("known"))

    investigator = OpenAIScientificWeatherInvestigator(
        OpenAIWeatherAnalyst(model="test-model"), run_agent=fake_run
    )
    profile = StationProfileRepository().load("ZBAA")
    assert investigator.build_session_agent(profile).tools == []
    case_file = asyncio.run(
        investigator.investigate(_request(), profile)
    )

    assert case_file.station == "ZBAA"
    assert case_file.as_of == AS_OF
    assert case_file.task.operator == ">"
    assert case_file.task.required_reported_temperature_c == 30
    assert case_file.evidence_ids == ["known"]
    assert case_file.case_file_version == "scientific-case-file-v5"
    assert case_file.evidence_catalog[0].role.value == "DIRECT_OBSERVATION"
    assert "evidence_catalog" in seen_payload
    assert seen_payload["evidence_catalog"][0]["evidence_role"] == "DIRECT_OBSERVATION"


def test_scientific_investigator_retries_unknown_evidence_id() -> None:
    calls = 0

    async def fake_run(agent, *, input, context, max_turns):
        if agent.output_type is PhysicalDiagnosis:
            return SimpleNamespace(final_output=diagnosis_fixture(json.loads(input)))
        nonlocal calls
        calls += 1
        return SimpleNamespace(
            final_output=_findings("invented" if calls == 1 else "known")
        )

    investigator = OpenAIScientificWeatherInvestigator(
        OpenAIWeatherAnalyst(model="test-model"), run_agent=fake_run
    )
    case_file = asyncio.run(
        investigator.investigate(
            _request(), StationProfileRepository().load("ZBAA")
        )
    )

    assert calls == 2
    assert case_file.findings.surface_energy.supporting_evidence_ids == ["known"]


def test_scientific_investigator_uses_the_full_semantic_correction_budget() -> None:
    calls = 0

    async def fake_run(agent, *, input, context, max_turns):
        if agent.output_type is PhysicalDiagnosis:
            return SimpleNamespace(final_output=diagnosis_fixture(json.loads(input)))
        nonlocal calls
        calls += 1
        return SimpleNamespace(
            final_output=_findings("known" if calls == 3 else "invented")
        )

    investigator = OpenAIScientificWeatherInvestigator(
        OpenAIWeatherAnalyst(
            model="test-model", stage_max_attempts=3, stage_retry_backoff_seconds=0
        ),
        run_agent=fake_run,
    )
    case_file = asyncio.run(
        investigator.investigate(
            _request(), StationProfileRepository().load("ZBAA")
        )
    )

    assert calls == 3
    assert case_file.findings.surface_energy.supporting_evidence_ids == ["known"]


def test_scientific_investigator_retries_unknown_analogue_candidate() -> None:
    calls = 0
    candidate_evidence = EvidenceItem(
        evidence_id="analog-pool",
        source="fixture",
        source_group="recent_station_analog_candidates",
        observed_at=AS_OF,
        available_at=AS_OF,
        summary="Leakage-safe analogue candidates.",
        values={"candidates": [{"candidate_id": "2026-08-30-same-clock"}]},
    )
    request = _request().model_copy(
        update={
            "evidence": EvidencePackage(
                station="ZBAA",
                as_of=AS_OF,
                items=[*_request().evidence.items, candidate_evidence],
            )
        }
    )

    async def fake_run(agent, *, input, context, max_turns):
        if agent.output_type is PhysicalDiagnosis:
            return SimpleNamespace(final_output=diagnosis_fixture(json.loads(input)))
        nonlocal calls
        calls += 1
        selected = (
            "invented-same-clock"
            if calls == 1
            else "2026-08-30-same-clock"
        )
        return SimpleNamespace(
            final_output=_findings("known").model_copy(
                update={
                    "analog_day_selection": AnalogDaySelection(
                        status=AnalogDaySelectionStatus.SELECTED,
                        source_evidence_id="analog-pool",
                        selected_candidate_ids=[selected],
                        rationale="The same-clock observed path is the closest candidate.",
                    )
                }
            )
        )

    investigator = OpenAIScientificWeatherInvestigator(
        OpenAIWeatherAnalyst(model="test-model"), run_agent=fake_run
    )
    case_file = asyncio.run(
        investigator.investigate(
            request, StationProfileRepository().load("ZBAA")
        )
    )

    assert calls == 2
    assert case_file.findings.analog_day_selection is not None
    assert case_file.findings.analog_day_selection.selected_candidate_ids == [
        "2026-08-30-same-clock"
    ]


def test_scientific_investigator_normalizes_fixed_hypothesis_slots() -> None:
    async def fake_run(agent, *, input, context, max_turns):
        if agent.output_type is PhysicalDiagnosis:
            return SimpleNamespace(final_output=diagnosis_fixture(json.loads(input)))
        return SimpleNamespace(final_output=_structured_findings("known"))

    investigator = OpenAIScientificWeatherInvestigator(
        OpenAIWeatherAnalyst(model="test-model"), run_agent=fake_run
    )
    case_file = asyncio.run(
        investigator.investigate(
            _request(), StationProfileRepository().load("ZBAA")
        )
    )

    hypotheses = case_file.findings.competing_hypotheses
    assert [item.category for item in hypotheses] == [
        HypothesisCategory.NORMAL_VARIABILITY,
        HypothesisCategory.HEATING_LIMITING,
        HypothesisCategory.HEATING_ENHANCING,
        HypothesisCategory.OBSERVATION_OR_DATA_QUALITY,
    ]
    assert len({item.hypothesis_id for item in hypotheses}) == 4
    # The provider claimed ESTABLISHED while every hypothesis remained OPEN.
    # Python conservatively clamps the causal strength without changing weather
    # direction or inventing supporting evidence.
    assert case_file.findings.causal_conclusion_status is CausalConclusionStatus.PARTIAL


def test_scientific_investigator_reads_python_prefetched_evidence() -> None:
    observed_max_turns: list[int] = []
    class SatelliteProvider:
        async def collect(self, station, as_of, profile):
            return EvidencePackage(
                station=station,
                as_of=as_of,
                items=[
                    EvidenceItem(
                        evidence_id="dynamic-swr",
                        source="fixture",
                        source_group="surface_radiation",
                        observed_at=as_of,
                        available_at=as_of,
                        summary="Dynamically collected scalar SWR.",
                        values={
                            "product": "SWR",
                            "qualifies_as_scalar_swr": True,
                        },
                    )
                ],
            )

    profile = StationProfileRepository().load("ZBAA")
    session = InvestigationSession(
        station="ZBAA",
        as_of=AS_OF,
        profile=profile,
        initial_evidence=_request().evidence,
        registry=InvestigationToolRegistry(
            [
                RegisteredEvidenceTool(
                    name="satellite",
                    description="Collect scalar SWR.",
                    provider=SatelliteProvider(),
                )
            ]
        ),
        enrichers=[],
        max_tool_calls=1,
    )

    prefetch = asyncio.run(session.collect("satellite"))
    assert prefetch["status"] == "SUCCEEDED"

    async def fake_run(agent, *, input, context, max_turns):
        if agent.output_type is PhysicalDiagnosis:
            return SimpleNamespace(final_output=diagnosis_fixture(json.loads(input)))
        observed_max_turns.append(max_turns)
        payload = json.loads(input)
        assert payload["collection_tools_available_to_investigator"] is False
        assert payload["configured_collection_tools"][0]["name"] == "satellite"
        assert agent.tools == []
        findings = _findings("dynamic-swr").model_copy(
            update={
                "alternative_explanations": [
                    AlternativeExplanation(
                        explanation="Cloud suppression",
                        status=AlternativeExplanationStatus.WEAKENED,
                        rationale="Scalar SWR is strong.",
                        counter_evidence_ids=["dynamic-swr"],
                    )
                ]
            }
        )
        return SimpleNamespace(final_output=findings)

    investigator = OpenAIScientificWeatherInvestigator(
        OpenAIWeatherAnalyst(model="test-model"), run_agent=fake_run
    )
    case_file = asyncio.run(
        investigator.investigate_session(
            session,
            ThresholdQuestion(
                threshold_c=29,
                current_max_temperature_c=28,
                remaining_warming_required_c=2,
            ),
            None,
        )
    )

    assert case_file.investigation_id == session.trace.investigation_id
    assert observed_max_turns == [2]
    assert "dynamic-swr" in case_file.evidence_ids
    assert session.trace.tool_calls[0].tool_name == "satellite"
    recorded = {item.statement: item for item in session.trace.hypotheses}
    assert recorded["Cloud suppression"].status.value == "WEAKENED"
