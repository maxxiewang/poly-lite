import asyncio
import json
from datetime import datetime, timezone
from types import SimpleNamespace

from weather_agent.investigation import (
    InvestigationSession,
    InvestigationToolRegistry,
    RegisteredEvidenceTool,
)
from weather_agent.models import (
    AnalysisRequest,
    AlternativeExplanation,
    AlternativeExplanationStatus,
    CausalConclusionStatus,
    CaseFileAssessment,
    EvidenceAssessmentStatus,
    EvidenceItem,
    EvidencePackage,
    InvestigationFindings,
    HypothesisCategory,
    MechanismHypothesis,
    ObservedPathStatus,
    ObservedPhenomenonAssessment,
    Predictability,
    ThresholdQuestion,
)
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.openai_scientific_investigator import (
    OpenAIScientificWeatherInvestigator,
)
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc
AS_OF = datetime(2026, 8, 31, 2, 0, tzinfo=UTC)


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
        normal_comparison=assessment,
        surface_energy=assessment,
        cloud_attribution=assessment,
        independent_verification=assessment,
        background_modifiers=assessment,
        remaining_heating_assessment=assessment,
        observed_phenomenon=ObservedPhenomenonAssessment(
            path_status=ObservedPathStatus.UNKNOWN,
            finding="The path cannot yet be classified strongly.",
            confidence=Predictability.LOW,
            reference_quality=Predictability.LOW,
            reference_description="Sparse fixture reference.",
            supporting_evidence_ids=[evidence_id],
        ),
        competing_hypotheses=hypotheses,
        causal_conclusion_status=CausalConclusionStatus.PARTIAL,
        causal_chain=["observed energy", "remaining threshold opportunity"],
        unresolved_questions=["Cloud evolution"],
        evidence_quality=Predictability.MEDIUM,
        stop_reason="The evidence can support two explicit threshold scenarios.",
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
        seen_payload.update(json.loads(input))
        return SimpleNamespace(final_output=_findings("known"))

    investigator = OpenAIScientificWeatherInvestigator(
        OpenAIWeatherAnalyst(model="test-model"), run_agent=fake_run
    )
    profile = StationProfileRepository().load("ZBAA")
    assert {tool.name for tool in investigator.build_session_agent(profile).tools} == {
        "collect_investigation_evidence",
        "inspect_investigation_evidence",
    }
    case_file = asyncio.run(
        investigator.investigate(_request(), profile)
    )

    assert case_file.station == "ZBAA"
    assert case_file.as_of == AS_OF
    assert case_file.task.operator == ">"
    assert case_file.task.required_reported_temperature_c == 30
    assert case_file.evidence_ids == ["known"]
    assert case_file.case_file_version == "scientific-case-file-v2"
    assert case_file.evidence_catalog[0].role.value == "DIRECT_OBSERVATION"
    assert "evidence_catalog" in seen_payload
    assert seen_payload["evidence_catalog"][0]["evidence_role"] == "DIRECT_OBSERVATION"


def test_scientific_investigator_retries_unknown_evidence_id() -> None:
    calls = 0

    async def fake_run(agent, *, input, context, max_turns):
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


def test_dynamic_investigator_collects_evidence_before_freezing_case_file() -> None:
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

    async def fake_run(agent, *, input, context, max_turns):
        result = await context.session.collect("satellite")
        assert result["status"] == "SUCCEEDED"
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
    assert "dynamic-swr" in case_file.evidence_ids
    assert session.trace.tool_calls[0].tool_name == "satellite"
    recorded = {item.statement: item for item in session.trace.hypotheses}
    assert recorded["Cloud suppression"].status.value == "WEAKENED"
