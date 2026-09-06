"""Non-US GOES station acceptance with real CLI wiring and mocked external IO."""

import asyncio
import json
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import httpx
import pytest
from research_fixtures import PhysicalDiagnosis, diagnosis_fixture, reasoning_fixture

from weather_agent import cli
from weather_agent.config import LLMConfig, VisionConfig, WeatherRuntimeConfig
from weather_agent.investigation import InvestigationRunStatus
from weather_agent.models import (
    AnalysisProposal, AlternativeExplanation, AlternativeExplanationStatus,
    CausalConclusionStatus, CaseFileAssessment, EvidenceAssessmentStatus,
    EvidenceItem, EvidencePackage, HeatingPhase, HypothesisCategory,
    InvestigationFindings, MechanismHypothesis, PathTendency, Predictability,
    ThresholdScenarioCase, ThresholdScenarioSide, ThresholdVerdict,
)
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.repository import SQLiteWeatherRepository


def _item(as_of, name, group, values=None):
    return EvidenceItem(
        evidence_id=name, source="offline fixture", source_group=group,
        observed_at=as_of, available_at=as_of, summary=f"Fixture {group}",
        values=values or {},
    )


class BackgroundFixture:
    """Solar geometry is deterministic; observed features stay real."""

    def enrich(self, package, profile):
        values = {"solar_window": {}}
        return [_item(package.as_of, group, group, data) for group, data in values.items()]


GOES_STATION_PLANS = {
    "SBGR": {
        "policy_version": "sbgr-v4",
        "mechanism": "东到东南海洋气流、海风回流及其带来的冷湿边界",
    },
    "SAEZ": {
        "policy_version": "saez-v1",
        "mechanism": "Río de la Plata海风锋及SAEZ本站风温湿协同响应",
    },
}


@pytest.fixture
def goes_harness(request, monkeypatch, tmp_path):
    station = request.param
    plan = GOES_STATION_PLANS[station]
    clock = SimpleNamespace(now=datetime(2026, 8, 31, 1, 30, tzinfo=timezone.utc))
    options = SimpleNamespace(
        semantic="SUCCEEDED", risk=True, flaky_goes=False,
        invented_citation=False,
    )
    calls = []
    sources = []
    database = str(tmp_path / "weather.sqlite3")
    config = LLMConfig(provider="openai", model="offline-fixture")
    runtime = WeatherRuntimeConfig(
        artifact_directory=str(tmp_path / "artifacts"),
        recent_metar_analogs=False,
    )

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock.now.astimezone(tz)

    async def no_network(*args, **kwargs):
        pytest.fail(f"{station} acceptance must never make a live HTTP request")

    async def aviation(self, station, as_of, profile):
        sources.append("aviation")
        observations = [
            _item(as_of - timedelta(minutes=30), "earlier", "surface_observation",
                  {"temperature_c": 29, "station": station}),
            _item(as_of, "current", "surface_observation",
                  {"temperature_c": 26, "station": station, "dewpoint_c": 15,
                   "wind_direction": 330, "wind_speed": 8}),
            _item(as_of, "taf", "forecast_context",
                  {"hazard_codes": ["CONVECTION"] if options.risk else []}),
        ]
        return EvidencePackage(station=station, as_of=as_of, items=observations)

    async def goes(self, station, as_of, profile):
        sources.append("goes")
        assert profile.satellite_provider == "goes" and profile.radar_site is None
        if options.flaky_goes and sources.count("goes") == 1:
            raise TimeoutError("simulated GOES timeout")
        return EvidencePackage(station=station, as_of=as_of, items=[
            _item(as_of, "region", "satellite_region"),
            _item(as_of, "scene", "satellite_scene", {"semantic_status": options.semantic}),
        ])

    async def fake_run(agent, *, input, max_turns, context=None):
        payload = json.loads(input)
        calls.append((agent.name, payload))
        if agent.output_type is PhysicalDiagnosis:
            return SimpleNamespace(final_output=diagnosis_fixture(payload))
        assert station in agent.instructions
        assert plan["mechanism"] in agent.instructions
        if context is not None:
            session = context.session
            assert {t["name"] for t in payload["configured_collection_tools"]} == {
                name for name, enabled in (
                    ("goes_region_sequence", runtime.goes),
                ) if enabled
            }
            assert payload["collection_tools_available_to_investigator"] is False
            assert agent.tools == []
            ids = [item.evidence_id for item in session.snapshot().items]
            assessment = CaseFileAssessment(
                status=EvidenceAssessmentStatus.MIXED, finding="Offline evidence fixture",
                confidence=Predictability.MEDIUM, supporting_evidence_ids=ids,
            )
            hypotheses = [MechanismHypothesis(
                hypothesis_id=category.value.lower(), category=category,
                statement=f"Evaluate {category.value} for {station}",
                status=AlternativeExplanationStatus.OPEN,
                threshold_effect=EvidenceAssessmentStatus.MIXED,
                expected_signatures=["A future observation distinguishes this case"],
                rationale="Offline fixture retains the competing explanation",
                supporting_evidence_ids=["current"],
            ) for category in (
                HypothesisCategory.NORMAL_VARIABILITY,
                HypothesisCategory.HEATING_LIMITING,
                HypothesisCategory.HEATING_ENHANCING,
                HypothesisCategory.OBSERVATION_OR_DATA_QUALITY,
            )]
            return SimpleNamespace(final_output=InvestigationFindings(
                **{name: assessment for name in (
                    "phenomenon", "regional_consistency",
                    "surface_energy", "cloud_attribution", "independent_verification",
                    "background_modifiers", "remaining_heating_assessment",
                )},
                alternative_explanations=[AlternativeExplanation(
                    explanation="Marine inflow", status=AlternativeExplanationStatus.OPEN,
                    rationale="Requires further observations", supporting_evidence_ids=["current"],
                )],
                competing_hypotheses=hypotheses,
                causal_conclusion_status=CausalConclusionStatus.PARTIAL,
                causal_chain=["Observed cooling", "Future recovery is uncertain"],
                evidence_quality=Predictability.MEDIUM, stop_reason="Compare the two scenarios",
            ))
        assert not agent.tools
        assert "evidence_catalog" not in payload
        case_file = payload["investigation_case_file"]
        if agent.output_type is ThresholdScenarioCase:
            side = (ThresholdScenarioSide.DOES_NOT_EXCEED_THRESHOLD
                    if "DOES_NOT_EXCEED_THRESHOLD" in agent.name
                    else ThresholdScenarioSide.EXCEEDS_THRESHOLD)
            return SimpleNamespace(final_output=ThresholdScenarioCase(
                side=side, case_strength=Predictability.MEDIUM, thesis=side.value,
                supporting_evidence_ids=["invented" if options.invented_citation else "current"],
                required_future_conditions=["New observations support the scenario"],
                strongest_counterargument="Cloud and wind may evolve differently",
                failure_conditions=["New evidence contradicts this scenario"],
            ))
        assert set(payload["threshold_scenarios"]) == {"exceeds", "does_not_exceed"}
        return SimpleNamespace(final_output=AnalysisProposal(
                threshold_reasoning=reasoning_fixture("current"),
            path_tendency=PathTendency.COLD, heating_phase=HeatingPhase.STALLED,
            predictability=Predictability.MEDIUM,
            supporting_evidence_ids=[eid for eid in ("current", "scene") if eid in case_file["evidence_ids"]],
            rationale="Offline mechanism fixture",
            threshold_c=case_file["task"]["threshold_c"],
            threshold_verdict=ThresholdVerdict.EXCEEDS_THRESHOLD,
            threshold_predictability=Predictability.MEDIUM,
            threshold_rationale="Offline threshold fixture; not a real weather prediction",
        ))

    monkeypatch.setattr(cli, "datetime", Clock)
    monkeypatch.setattr(httpx.AsyncClient, "request", no_network)
    monkeypatch.setattr(cli.AviationWeatherEvidenceProvider, "collect", aviation)
    monkeypatch.setattr(cli.NoaaGoesEvidenceProvider, "collect", goes)
    monkeypatch.setattr(cli.OpenAIWeatherAnalyst, "from_config", classmethod(
        lambda cls, *args, **kwargs: OpenAIWeatherAnalyst(model="offline-fixture")))
    monkeypatch.setattr("weather_agent.openai_debate_analyst.Runner.run", fake_run)
    monkeypatch.setattr(cli, "_deterministic_enrichers", lambda database: [
        cli.MetarHeatingFeatureEnricher(),
        BackgroundFixture(),
    ])

    async def run(threshold=29):
        return await cli._analyze(
            station, 18, database, True, config, runtime, VisionConfig(), False,
            None, threshold_c=threshold,
        )

    return SimpleNamespace(run=run, options=options, runtime=runtime, clock=clock,
                           calls=calls, sources=sources, database=database,
                           station=station, policy_version=plan["policy_version"])


@pytest.mark.parametrize("goes_harness", GOES_STATION_PLANS, indirect=True)
def test_goes_station_formal_entry_runs_shared_scientific_chain(goes_harness):
    harness = goes_harness
    run = asyncio.run(harness.run())
    assert harness.sources[0] == "aviation"
    assert set(harness.sources) == {"aviation", "goes"}
    assert len(harness.calls) == 5
    assert "Scientific Weather Investigator" in harness.calls[1][0]
    assert "Threshold Decision Manager" in harness.calls[-1][0]
    shared = [payload["investigation_case_file"] for _, payload in harness.calls[2:]]
    assert shared[0] == shared[1] == shared[2]
    task = run.decision_trace.investigation_case_file.task
    assert task.required_reported_temperature_c == 30
    assert task.current_max_temperature_c == 29
    assert task.current_temperature_c == 26
    assert task.remaining_warming_required_c == 4
    assert not task.already_crossed
    assert run.state.local_date == date(2026, 8, 30)
    assert run.signal.threshold_signal_eligible
    assert run.signal.policy_version == harness.policy_version
    assert any(
        item.statement == "Marine inflow"
        for item in run.investigation_trace.hypotheses
    )
    repo = SQLiteWeatherRepository(harness.database)
    assert repo.count_signals() == repo.count_investigations() == 1
    assert len(repo.list_decision_traces(harness.station)) == 1
    assert len(repo.list_evidence_snapshots(harness.station)) == 1
    assert [stage.status for stage in run.workflow_timings] == ["SUCCEEDED"] * 4


@pytest.mark.parametrize("missing", ["goes", "semantic"])
@pytest.mark.parametrize("goes_harness", GOES_STATION_PLANS, indirect=True)
def test_goes_station_missing_required_inputs_remain_ineligible(goes_harness, missing):
    harness = goes_harness
    if missing == "goes":
        harness.runtime.goes = False
    else:
        harness.options.semantic = "FAILED"
    run = asyncio.run(harness.run())
    assert not run.signal.threshold_signal_eligible
    assert run.decision_trace is not None
    assert run.task_report is not None
    assert run.task_report.answer is None
    assert run.task_report.publication_status.value == "WITHHELD"
    assert run.task_report.publication_failures


@pytest.mark.parametrize("goes_harness", GOES_STATION_PLANS, indirect=True)
def test_goes_station_stable_day_keeps_conditional_visual_policy(goes_harness):
    goes_harness.options.risk = False
    goes_harness.options.semantic = "NOT_CONFIGURED"
    run = asyncio.run(goes_harness.run())
    assert run.signal.threshold_signal_eligible


@pytest.mark.parametrize("goes_harness", GOES_STATION_PLANS, indirect=True)
def test_goes_station_investigator_retries_failed_goes_prefetch(goes_harness):
    goes_harness.options.flaky_goes = True
    run = asyncio.run(goes_harness.run())
    calls = [call for call in run.investigation_trace.tool_calls if call.tool_name == "goes_region_sequence"]
    assert [call.status.value for call in calls] == ["FAILED", "SUCCEEDED"]
    assert calls[0].error_type == "TimeoutError"
    assert run.signal.threshold_signal_eligible


@pytest.mark.parametrize("goes_harness", GOES_STATION_PLANS, indirect=True)
def test_goes_station_repeated_calls_freeze_distinct_threshold_tasks(goes_harness):
    first = asyncio.run(goes_harness.run(29))
    second = asyncio.run(goes_harness.run(30))
    assert first.signal.threshold_c == 29
    assert second.signal.threshold_c == 30
    assert second.decision_trace.investigation_case_file.task.required_reported_temperature_c == 31
    assert first.investigation_trace.investigation_id != second.investigation_trace.investigation_id
    assert second.signal.as_of == first.signal.as_of
    assert first.signal.task_id == first.investigation_trace.investigation_id
    assert second.signal.task_id == second.investigation_trace.investigation_id
    repository = SQLiteWeatherRepository(goes_harness.database)
    assert repository.count_signals() == repository.count_investigations() == 2
    tasks = repository.list_analysis_tasks(goes_harness.station)
    assert {task.threshold_c for task in tasks} == {29, 30}
    assert len({task.task_id for task in tasks}) == 2
    traces = repository.list_decision_traces(goes_harness.station)
    assert {
        trace.investigation_case_file.task.threshold_c for trace in traces
    } == {29, 30}
    # Physical evidence may be shared at an identical station/as_of; final
    # threshold tasks, investigations, signals and decisions remain distinct.
    assert len(repository.list_evidence_snapshots(goes_harness.station)) == 1


@pytest.mark.parametrize("goes_harness", GOES_STATION_PLANS, indirect=True)
def test_goes_station_rejects_invented_scenario_evidence(goes_harness):
    goes_harness.options.invented_citation = True
    with pytest.raises(ValueError, match="invalid threshold scenario"):
        asyncio.run(goes_harness.run())
    repository = SQLiteWeatherRepository(goes_harness.database)
    assert repository.count_signals() == 0
    assert repository.count_investigations() == 1
    failed = repository.list_investigations(goes_harness.station)[0]
    assert failed.status is InvestigationRunStatus.FAILED
    assert failed.error_type == "ValueError"
    assert failed.failed_stage == "threshold_debate"
    assert failed.task_identity is not None
    assert failed.task_identity.threshold_c == 29
    assert repository.list_analysis_tasks(goes_harness.station) == [failed.task_identity]


@pytest.mark.parametrize("goes_harness", GOES_STATION_PLANS, indirect=True)
def test_goes_station_requires_threshold_before_any_io(goes_harness):
    with pytest.raises(ValueError, match="requires --threshold-c"):
        asyncio.run(goes_harness.run(None))
    assert not goes_harness.sources
    assert not goes_harness.calls
# The removed automatic investment handoff has no station-specific acceptance path.
