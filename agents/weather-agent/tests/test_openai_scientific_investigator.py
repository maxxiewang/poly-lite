import asyncio
import json
from datetime import datetime, timezone
from types import SimpleNamespace

from weather_agent.models import (
    AnalysisRequest,
    CaseFileAssessment,
    EvidenceAssessmentStatus,
    EvidenceItem,
    EvidencePackage,
    InvestigationFindings,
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
    return InvestigationFindings(
        phenomenon=assessment,
        regional_consistency=assessment,
        normal_comparison=assessment,
        surface_energy=assessment,
        cloud_attribution=assessment,
        independent_verification=assessment,
        background_modifiers=assessment,
        remaining_heating_assessment=assessment,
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
    case_file = asyncio.run(
        investigator.investigate(
            _request(), StationProfileRepository().load("ZBAA")
        )
    )

    assert case_file.station == "ZBAA"
    assert case_file.as_of == AS_OF
    assert case_file.task.operator == ">"
    assert case_file.task.required_reported_temperature_c == 30
    assert case_file.evidence_ids == ["known"]
    assert "evidence_catalog" in seen_payload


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
