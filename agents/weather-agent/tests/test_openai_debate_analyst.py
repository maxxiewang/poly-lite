import asyncio
import json
from datetime import date, datetime, timezone
from types import SimpleNamespace

from agents import Agent

from weather_agent.models import (
    AnalysisProposal,
    AnalysisRequest,
    AnalogApplicability,
    AnalogDayOutcome,
    AnalogDayPreCutoffComparison,
    AnalogDaySelection,
    AnalogDaySelectionStatus,
    AnalogOutcomeContext,
    CaseFileAssessment,
    EvidenceAssessmentStatus,
    EvidenceItem,
    EvidencePackage,
    HeatingPhase,
    InvestigationCaseFile,
    InvestigationFindings,
    PathTendency,
    Predictability,
    ThresholdQuestion,
    ThresholdScenarioCase,
    ThresholdScenarioSide,
    ThresholdVerdict,
)
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.openai_debate_analyst import OpenAIThresholdDebateAnalyst
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc
AS_OF = datetime(2026, 8, 31, 2, 0, tzinfo=UTC)


def _assessment(
    finding: str,
    evidence_id: str,
    status: EvidenceAssessmentStatus = EvidenceAssessmentStatus.MIXED,
) -> CaseFileAssessment:
    return CaseFileAssessment(
        status=status,
        finding=finding,
        confidence=Predictability.MEDIUM,
        supporting_evidence_ids=[evidence_id],
    )


def _case_file() -> InvestigationCaseFile:
    hot = _assessment(
        "Strong scalar shortwave radiation is observed.",
        "hot-evidence",
        EvidenceAssessmentStatus.SUPPORTIVE,
    )
    cold = _assessment(
        "A cloud band remains a material interruption risk.",
        "cold-evidence",
        EvidenceAssessmentStatus.LIMITING,
    )
    return InvestigationCaseFile(
        station="ZBAA",
        as_of=AS_OF,
        case_file_version="test-v1",
        task=ThresholdQuestion(
            threshold_c=29.0,
            current_max_temperature_c=28.0,
            remaining_warming_required_c=2.0,
        ),
        evidence_ids=["cold-evidence", "hot-evidence"],
        findings=InvestigationFindings(
            phenomenon=hot,
            regional_consistency=cold,
            surface_energy=hot,
            cloud_attribution=cold,
            independent_verification=cold,
            background_modifiers=cold,
            remaining_heating_assessment=hot,
            causal_chain=["radiation supports heating", "cloud risk may interrupt it"],
            unresolved_questions=["Cloud-band arrival time"],
            evidence_quality=Predictability.MEDIUM,
            stop_reason="Both live threshold scenarios can now be tested.",
        ),
    )


def _request() -> AnalysisRequest:
    case_file = _case_file()
    return AnalysisRequest(
        evidence=EvidencePackage(
            station="ZBAA",
            as_of=AS_OF,
            items=[
                EvidenceItem(
                    evidence_id="hot-evidence",
                    source="fixture",
                    source_group="surface_radiation",
                    observed_at=AS_OF,
                    available_at=AS_OF,
                    summary="Radiation supports recovery.",
                ),
                EvidenceItem(
                    evidence_id="cold-evidence",
                    source="fixture",
                    source_group="satellite_scene",
                    observed_at=AS_OF,
                    available_at=AS_OF,
                    summary="Cloud limits heating.",
                ),
            ],
        ),
        threshold_question=case_file.task,
        investigation_case_file=case_file,
    )


def _scenario(side: ThresholdScenarioSide, evidence_id: str) -> ThresholdScenarioCase:
    return ThresholdScenarioCase(
        side=side,
        case_strength=Predictability.MEDIUM,
        thesis=f"{side.value} case",
        mechanism_chain=["frozen fact", "threshold consequence"],
        supporting_evidence_ids=[evidence_id],
        strongest_counterargument="The opposite scenario remains possible.",
        failure_conditions=["New observations break the mechanism."],
    )


def _proposal() -> AnalysisProposal:
    return AnalysisProposal(
        path_tendency=PathTendency.HOT,
        heating_phase=HeatingPhase.HEATING,
        predictability=Predictability.MEDIUM,
        supporting_evidence_ids=["hot-evidence"],
        counter_evidence_ids=["cold-evidence"],
        rationale="Heating remains active, but cloud arrival is unresolved.",
        threshold_c=29.0,
        threshold_verdict=ThresholdVerdict.EXCEEDS_THRESHOLD,
        threshold_predictability=Predictability.MEDIUM,
        threshold_rationale="The strict 30 C report remains the stronger scenario.",
    )


def test_builds_two_threshold_scenarios_and_one_neutral_manager() -> None:
    profile = StationProfileRepository().load("ZBAA")
    analyst = OpenAIThresholdDebateAnalyst(
        OpenAIWeatherAnalyst(model="test-model")
    )

    agents = analyst.build_agents(profile)

    assert all(isinstance(agent, Agent) for agent in agents)
    assert [agent.output_type for agent in agents] == [
        ThresholdScenarioCase,
        ThresholdScenarioCase,
        AnalysisProposal,
    ]
    assert "EXCEEDS_THRESHOLD Scenario Researcher" in agents[0].name
    assert "DOES_NOT_EXCEED_THRESHOLD Scenario Researcher" in agents[1].name
    assert "Threshold Decision Manager" in agents[2].name
    assert "strict-GT" in agents[2].instructions
    assert "Asia/Shanghai zone name" in agents[2].instructions


def test_manager_decides_by_preponderance_not_by_unresolved_causation() -> None:
    profile = StationProfileRepository().load("ZBAA")
    analyst = OpenAIThresholdDebateAnalyst(
        OpenAIWeatherAnalyst(model="test-model")
    )
    manager = analyst.build_manager_agent(profile)
    instructions = manager.instructions

    # A working-forecaster bar, not a proof bar: an unruled-out counter-scenario
    # or an unresolved causal attribution is not itself a reason to abstain.
    assert "preponderance of evidence" in instructions
    assert "not 100% ruled out" in instructions
    assert "invalidation_conditions" in instructions
    # The old coupling that converted unresolved causation into NO_RECOMMENDATION
    # is gone.
    assert "unresolved and neither threshold scenario has a clear observational advantage" not in instructions


def test_case_file_is_frozen_before_parallel_scenarios_and_manager() -> None:
    calls: list[str] = []
    manager_payload: dict = {}

    async def fake_run(agent, *, input, max_turns):
        calls.append(agent.name)
        if "EXCEEDS_THRESHOLD Scenario" in agent.name:
            return SimpleNamespace(
                final_output=_scenario(
                    ThresholdScenarioSide.EXCEEDS_THRESHOLD, "hot-evidence"
                )
            )
        if "DOES_NOT_EXCEED_THRESHOLD Scenario" in agent.name:
            return SimpleNamespace(
                final_output=_scenario(
                    ThresholdScenarioSide.DOES_NOT_EXCEED_THRESHOLD,
                    "cold-evidence",
                )
            )
        manager_payload.update(json.loads(input))
        return SimpleNamespace(final_output=_proposal())

    analyst = OpenAIThresholdDebateAnalyst(
        OpenAIWeatherAnalyst(model="test-model"), run_agent=fake_run
    )
    decision = asyncio.run(
        analyst.analyze(_request(), StationProfileRepository().load("ZBAA"))
    )

    assert set(calls[:2]) == {
        "ZBAA EXCEEDS_THRESHOLD Scenario Researcher",
        "ZBAA DOES_NOT_EXCEED_THRESHOLD Scenario Researcher",
    }
    assert calls[2] == "ZBAA Threshold Decision Manager"
    assert manager_payload["investigation_case_file"]["task"]["operator"] == ">"
    assert (
        manager_payload["investigation_case_file"]["task"]
        ["required_reported_temperature_c"]
        == 30
    )
    assert decision.trace.investigation_case_file == _case_file()
    assert (
        decision.trace.exceeds_case.side
        is ThresholdScenarioSide.EXCEEDS_THRESHOLD
    )


def test_scenario_citation_outside_case_file_is_retried() -> None:
    exceeds_calls = 0

    async def fake_run(agent, *, input, max_turns):
        nonlocal exceeds_calls
        if "EXCEEDS_THRESHOLD Scenario" in agent.name:
            exceeds_calls += 1
            evidence_id = "invented" if exceeds_calls == 1 else "hot-evidence"
            return SimpleNamespace(
                final_output=_scenario(
                    ThresholdScenarioSide.EXCEEDS_THRESHOLD, evidence_id
                )
            )
        if "DOES_NOT_EXCEED_THRESHOLD Scenario" in agent.name:
            return SimpleNamespace(
                final_output=_scenario(
                    ThresholdScenarioSide.DOES_NOT_EXCEED_THRESHOLD,
                    "cold-evidence",
                )
            )
        return SimpleNamespace(final_output=_proposal())

    analyst = OpenAIThresholdDebateAnalyst(
        OpenAIWeatherAnalyst(model="test-model"), run_agent=fake_run
    )
    decision = asyncio.run(
        analyst.analyze(_request(), StationProfileRepository().load("ZBAA"))
    )

    assert exceeds_calls == 2
    assert decision.trace.exceeds_case.supporting_evidence_ids == ["hot-evidence"]


def test_manager_receives_one_strict_gt_task_not_advocate_votes() -> None:
    observed_required_reports: list[int] = []

    async def fake_run(agent, *, input, max_turns):
        payload = json.loads(input)
        observed_required_reports.append(
            payload["investigation_case_file"]["task"]
            ["required_reported_temperature_c"]
        )
        if "EXCEEDS_THRESHOLD Scenario" in agent.name:
            return SimpleNamespace(
                final_output=_scenario(
                    ThresholdScenarioSide.EXCEEDS_THRESHOLD, "hot-evidence"
                )
            )
        if "DOES_NOT_EXCEED_THRESHOLD Scenario" in agent.name:
            return SimpleNamespace(
                final_output=_scenario(
                    ThresholdScenarioSide.DOES_NOT_EXCEED_THRESHOLD,
                    "cold-evidence",
                )
            )
        return SimpleNamespace(final_output=_proposal())

    analyst = OpenAIThresholdDebateAnalyst(
        OpenAIWeatherAnalyst(model="test-model"), run_agent=fake_run
    )
    decision = asyncio.run(
        analyst.analyze(_request(), StationProfileRepository().load("ZBAA"))
    )

    assert observed_required_reports == [30, 30, 30]
    assert (
        decision.proposal.threshold_verdict
        is ThresholdVerdict.EXCEEDS_THRESHOLD
    )


def test_revealed_analogue_requires_explicit_applicability_assessment() -> None:
    base = _request()
    assert base.investigation_case_file is not None
    outcome_id = "analog-outcome"
    selection = AnalogDaySelection(
        status=AnalogDaySelectionStatus.SELECTED,
        source_evidence_id="analog-pool",
        selected_candidate_ids=["2026-08-30-same-clock"],
        rationale="The same-clock path is similar.",
    )
    context = AnalogOutcomeContext(
        source_evidence_id=outcome_id,
        candidate_pool_evidence_id="analog-pool",
        selected_candidate_ids=selection.selected_candidate_ids,
        outcomes=[
            AnalogDayOutcome(
                candidate_id="2026-08-30-same-clock",
                local_date=date(2026, 8, 30),
                cutoff_local_time="10:00",
                cutoff_latest_temperature_c=28,
                prefix_maximum_temperature_c=28,
                final_reported_metar_maximum_c=32,
                remaining_warming_from_cutoff_c=4,
                additional_warming_above_prefix_max_c=4,
                first_final_max_local_time="14:00",
                full_day_observation_count=20,
                post_cutoff_observation_count=12,
            )
        ],
        pre_cutoff_comparisons=[
            AnalogDayPreCutoffComparison(
                candidate_id="2026-08-30-same-clock",
                comparable_temperature_checkpoints=5,
                current_minus_analog_latest_temperature_c=0,
                comparable_dimensions=["latest_temperature"],
                missing_dimensions=["dewpoint_depression"],
            )
        ],
        current_live_evidence_groups=["surface_radiation"],
        unavailable_historical_dimensions=["historical_taf"],
        minimum_remaining_warming_c=4,
        median_remaining_warming_c=4,
        maximum_remaining_warming_c=4,
        interpretation_limit="Historical context only.",
    )
    findings = base.investigation_case_file.findings.model_copy(
        update={"analog_day_selection": selection}
    )
    case_file = base.investigation_case_file.model_copy(
        update={
            "evidence_ids": ["analog-pool", outcome_id, "cold-evidence", "hot-evidence"],
            "findings": findings,
            "analog_outcome_context": context,
        }
    )
    request = base.model_copy(
        update={"investigation_case_file": case_file}
    )
    attempts = {"exceeds": 0, "not_exceeds": 0, "manager": 0}

    async def fake_run(agent, *, input, max_turns):
        if "EXCEEDS_THRESHOLD Scenario" in agent.name:
            key = "exceeds"
            side = ThresholdScenarioSide.EXCEEDS_THRESHOLD
        elif "DOES_NOT_EXCEED_THRESHOLD Scenario" in agent.name:
            key = "not_exceeds"
            side = ThresholdScenarioSide.DOES_NOT_EXCEED_THRESHOLD
        else:
            key = "manager"
            side = None
        attempts[key] += 1
        applicability = (
            {}
            if attempts[key] == 1
            else {
                "analog_applicability": AnalogApplicability.PARTIALLY_APPLICABLE,
                "analog_applicability_rationale": (
                    "The temperature path matches, but historical TAF is missing."
                ),
            }
        )
        if side is not None:
            return SimpleNamespace(
                final_output=_scenario(side, outcome_id).model_copy(
                    update=applicability
                )
            )
        return SimpleNamespace(
            final_output=_proposal().model_copy(update=applicability)
        )

    analyst = OpenAIThresholdDebateAnalyst(
        OpenAIWeatherAnalyst(model="test-model"), run_agent=fake_run
    )
    decision = asyncio.run(
        analyst.analyze(request, StationProfileRepository().load("ZBAA"))
    )

    assert attempts == {"exceeds": 2, "not_exceeds": 2, "manager": 2}
    assert (
        decision.proposal.analog_applicability
        is AnalogApplicability.PARTIALLY_APPLICABLE
    )
