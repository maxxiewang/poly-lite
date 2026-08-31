import asyncio
from datetime import datetime, timezone

import pytest

from weather_agent.investigation import (
    InvestigationToolRegistry,
    RegisteredEvidenceTool,
)
from weather_agent.models import (
    AnalysisProposal,
    AnalystDecision,
    CaseFileAssessment,
    EvidenceAssessmentStatus,
    EvidenceItem,
    EvidencePackage,
    HeatingPhase,
    InvestigationCaseFile,
    InvestigationFindings,
    PathTendency,
    Predictability,
    ThresholdDecisionTrace,
    ThresholdScenarioCase,
    ThresholdScenarioSide,
    ThresholdVerdict,
)
from weather_agent.repository import SQLiteWeatherRepository
from weather_agent.service import ScientificThresholdWorkflowService, _run_stage


UTC = timezone.utc
AS_OF = datetime(2026, 8, 31, 2, 0, tzinfo=UTC)


def _item(evidence_id, source_group, values=None):
    return EvidenceItem(
        evidence_id=evidence_id,
        source="fixture",
        source_group=source_group,
        observed_at=AS_OF,
        available_at=AS_OF,
        summary=f"Fixture {source_group}.",
        values=values or {},
    )


class InitialProvider:
    async def collect(self, station, as_of, profile):
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[
                _item("surface", "surface_observation"),
                _item(
                    "features",
                    "heating_chain_features",
                    {"maximum_temperature_c_so_far": 28.0},
                ),
                _item("baseline", "baseline_comparison"),
                _item("solar", "solar_window"),
                _item("observed", "observed_heating_status"),
                _item("recovery", "recovery_capacity"),
            ],
        )


class SatelliteProvider:
    async def collect(self, station, as_of, profile):
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[
                _item("clot", "radiation_cloud", {"product": "CLOT"}),
                _item(
                    "swr",
                    "surface_radiation",
                    {"product": "SWR", "qualifies_as_scalar_swr": True},
                ),
                _item("region", "satellite_region"),
                _item(
                    "scene",
                    "satellite_scene",
                    {"semantic_status": "SUCCEEDED"},
                ),
            ],
        )


class BackgroundProvider:
    async def collect(self, station, as_of, profile):
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[_item("nwp", "nwp_guidance")],
        )


class DynamicScientificInvestigator:
    async def investigate_session(self, session, threshold_question, previous_state):
        result = await session.collect("satellite")
        assert result["status"] == "SKIPPED"
        assessment = CaseFileAssessment(
            status=EvidenceAssessmentStatus.MIXED,
            finding="The dynamically collected satellite evidence bounds the task.",
            confidence=Predictability.MEDIUM,
            supporting_evidence_ids=["surface", "scene"],
        )
        snapshot = session.snapshot()
        return InvestigationCaseFile(
            station=session.trace.station,
            as_of=session.trace.as_of,
            investigation_id=session.trace.investigation_id,
            case_file_version="test-dynamic-v1",
            task=threshold_question,
            evidence_ids=sorted(item.evidence_id for item in snapshot.items),
            findings=InvestigationFindings(
                phenomenon=assessment,
                regional_consistency=assessment,
                normal_comparison=assessment,
                surface_energy=assessment,
                cloud_attribution=assessment,
                independent_verification=assessment,
                background_modifiers=assessment,
                remaining_heating_assessment=assessment,
                causal_chain=["dynamic evidence", "bounded threshold scenarios"],
                unresolved_questions=["Future cloud motion"],
                evidence_quality=Predictability.MEDIUM,
                stop_reason="The two scenarios can now be compared.",
            ),
        )


class ThresholdAnalyst:
    async def analyze(self, request, profile):
        case_file = request.investigation_case_file
        question = request.threshold_question
        assert case_file is not None and question is not None
        proposal = AnalysisProposal(
            path_tendency=PathTendency.HOT,
            heating_phase=HeatingPhase.HEATING,
            predictability=Predictability.MEDIUM,
            supporting_evidence_ids=["surface", "scene"],
            rationale="The frozen case file supports continued heating.",
            threshold_c=question.threshold_c,
            threshold_verdict=ThresholdVerdict.EXCEEDS_THRESHOLD,
            threshold_predictability=Predictability.MEDIUM,
            threshold_rationale="The strict crossing scenario is stronger.",
        )
        common = {
            "case_strength": Predictability.MEDIUM,
            "mechanism_chain": ["case-file fact", "threshold consequence"],
            "supporting_evidence_ids": ["surface", "scene"],
            "strongest_counterargument": "The other scenario remains possible.",
        }
        return AnalystDecision(
            proposal=proposal,
            trace=ThresholdDecisionTrace(
                station=profile.station,
                as_of=request.evidence.as_of,
                strategy_version="test-dynamic-debate-v1",
                investigation_case_file=case_file,
                exceeds_case=ThresholdScenarioCase(
                    side=ThresholdScenarioSide.EXCEEDS_THRESHOLD,
                    thesis="Heating continues through the strict threshold.",
                    **common,
                ),
                does_not_exceed_case=ThresholdScenarioCase(
                    side=ThresholdScenarioSide.DOES_NOT_EXCEED_THRESHOLD,
                    thesis="Heating is interrupted before the strict threshold.",
                    **common,
                ),
                final_proposal=proposal,
            ),
        )


def test_production_workflow_freezes_dynamic_case_file_before_debate(tmp_path) -> None:
    repository = SQLiteWeatherRepository(tmp_path / "weather.sqlite3")
    service = ScientificThresholdWorkflowService(
        initial_provider=InitialProvider(),
        registry=InvestigationToolRegistry(
            [
                RegisteredEvidenceTool(
                    name="satellite",
                    description="Collect satellite evidence.",
                    provider=SatelliteProvider(),
                    produces_source_groups=frozenset(
                        {
                            "radiation_cloud",
                            "surface_radiation",
                            "satellite_region",
                            "satellite_scene",
                        }
                    ),
                ),
                RegisteredEvidenceTool(
                    name="background",
                    description="Collect optional background guidance.",
                    provider=BackgroundProvider(),
                    produces_source_groups=frozenset({"nwp_guidance"}),
                ),
            ]
        ),
        enrichers=[],
        investigator=DynamicScientificInvestigator(),
        analyst=ThresholdAnalyst(),
        repository=repository,
        investigation_repository=repository,
        max_tool_calls=2,
    )

    run = asyncio.run(service.run("ZBAA", AS_OF, threshold_c=29))

    assert run.investigation_trace is not None
    assert run.investigation_trace.completed_at is not None
    assert run.investigation_trace.tool_calls[0].tool_name == "satellite"
    assert run.investigation_trace.tool_calls[0].status.value == "SUCCEEDED"
    assert {
        item.tool_name
        for item in run.investigation_trace.tool_calls
        if item.status.value == "SUCCEEDED"
    } == {"satellite", "background"}
    assert run.decision_trace is not None
    assert (
        run.decision_trace.investigation_case_file.investigation_id
        == run.investigation_trace.investigation_id
    )
    assert "scene" in run.decision_trace.investigation_case_file.evidence_ids
    assert repository.count_investigations() == 1
    assert [item.stage for item in run.workflow_timings] == [
        "initial_evidence",
        "configured_evidence_prefetch",
        "scientific_investigation",
        "threshold_debate",
    ]


def test_stage_timeout_is_logged_and_cancels_work() -> None:
    timings = []
    events = []

    async def slow_operation():
        await asyncio.sleep(1)

    with pytest.raises(asyncio.TimeoutError):
        asyncio.run(_run_stage("slow", slow_operation(), timings, 0.001, events.append))

    assert timings[0].stage == "slow"
    assert timings[0].status == "TIMED_OUT"
    assert events[-1]["status"] == "TIMED_OUT"
