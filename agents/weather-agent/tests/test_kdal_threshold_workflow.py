"""KDAL migration acceptance: real CLI wiring, mocked external IO and model runs."""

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
    AnalysisProposal,
    AlternativeExplanation,
    AlternativeExplanationStatus,
    CaseFileAssessment,
    CausalConclusionStatus,
    EvidenceAssessmentStatus,
    EvidenceItem,
    EvidencePackage,
    HeatingPhase,
    HypothesisCategory,
    InvestigationFindings,
    MechanismHypothesis,
    PathTendency,
    Predictability,
    ThresholdScenarioCase,
    ThresholdScenarioSide,
    ThresholdVerdict,
)
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.repository import SQLiteWeatherRepository


def _item(as_of, name, group, values=None):
    return EvidenceItem(
        evidence_id=name,
        source="offline fixture",
        source_group=group,
        observed_at=as_of,
        available_at=as_of,
        summary=f"Fixture {group}",
        values=values or {},
    )


class BackgroundFixture:
    """Solar geometry is deterministic; observed features stay real."""

    def enrich(self, package, profile):
        values = {"solar_window": {}}
        return [_item(package.as_of, group, group, data) for group, data in values.items()]


@pytest.fixture
def kdal_harness(monkeypatch, tmp_path):
    clock = SimpleNamespace(now=datetime(2026, 8, 28, 17, 30, tzinfo=timezone.utc))
    options = SimpleNamespace(
        semantic="SUCCEEDED",
        risk=True,
        flaky_goes=False,
        flaky_radar=False,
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
        pytest.fail("KDAL migration acceptance must never make a live HTTP request")

    async def aviation(self, station, as_of, profile):
        sources.append("aviation")
        observations = [
            _item(
                as_of - timedelta(minutes=30),
                "earlier",
                "surface_observation",
                {"temperature_c": 35, "station": station},
            ),
            _item(
                as_of,
                "current",
                "surface_observation",
                {
                    "temperature_c": 34,
                    "station": station,
                    "dewpoint_c": 18,
                    "wind_direction": 160,
                    "wind_speed": 10,
                },
            ),
            _item(
                as_of,
                "taf",
                "forecast_context",
                {"hazard_codes": ["CONVECTION"] if options.risk else []},
            ),
        ]
        return EvidencePackage(station=station, as_of=as_of, items=observations)

    async def goes(self, station, as_of, profile):
        sources.append("goes")
        assert profile.satellite_provider == "goes"
        if options.flaky_goes and sources.count("goes") == 1:
            raise TimeoutError("simulated GOES timeout")
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[
                _item(as_of, "region", "satellite_region"),
                _item(
                    as_of,
                    "scene",
                    "satellite_scene",
                    {"semantic_status": options.semantic},
                ),
            ],
        )

    async def radar(self, station, as_of, profile):
        sources.append("radar")
        assert profile.radar_site == "KFWS"
        if options.flaky_radar and sources.count("radar") == 1:
            raise TimeoutError("simulated KFWS radar timeout")
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[
                _item(
                    as_of,
                    "radar-region",
                    "radar_region",
                    {"radar_site": "KFWS", "product": "BASE_REFLECTIVITY"},
                ),
                _item(
                    as_of,
                    "radar-scene",
                    "radar_scene",
                    {"semantic_status": options.semantic},
                ),
            ],
        )

    async def fake_run(agent, *, input, max_turns, context=None):
        payload = json.loads(input)
        calls.append((agent.name, payload))
        if agent.output_type is PhysicalDiagnosis:
            return SimpleNamespace(final_output=diagnosis_fixture(payload))
        assert "KDAL" in agent.instructions
        if context is not None:
            session = context.session
            expected_tools = set()
            if runtime.goes:
                expected_tools.add("goes_region_sequence")
            if runtime.radar:
                expected_tools.add("radar_reflectivity_sequence")
            assert {
                tool["name"] for tool in payload["configured_collection_tools"]
            } == expected_tools
            assert payload["collection_tools_available_to_investigator"] is False
            assert agent.tools == []
            ids = [item.evidence_id for item in session.snapshot().items]
            assessment = CaseFileAssessment(
                status=EvidenceAssessmentStatus.MIXED,
                finding="Offline KDAL evidence fixture",
                confidence=Predictability.MEDIUM,
                supporting_evidence_ids=ids,
            )
            hypotheses = [
                MechanismHypothesis(
                    hypothesis_id=category.value.lower(),
                    category=category,
                    statement=f"Evaluate {category.value} for KDAL",
                    status=AlternativeExplanationStatus.OPEN,
                    threshold_effect=EvidenceAssessmentStatus.MIXED,
                    expected_signatures=["A future observation distinguishes this case"],
                    rationale="Offline fixture retains the competing explanation",
                    supporting_evidence_ids=["current"],
                )
                for category in (
                    HypothesisCategory.NORMAL_VARIABILITY,
                    HypothesisCategory.HEATING_LIMITING,
                    HypothesisCategory.HEATING_ENHANCING,
                    HypothesisCategory.OBSERVATION_OR_DATA_QUALITY,
                )
            ]
            return SimpleNamespace(
                final_output=InvestigationFindings(
                    **{
                        name: assessment
                        for name in (
                            "phenomenon",
                            "regional_consistency",
                            "surface_energy",
                            "cloud_attribution",
                            "independent_verification",
                            "background_modifiers",
                            "remaining_heating_assessment",
                        )
                    },
                    alternative_explanations=[
                        AlternativeExplanation(
                            explanation="Dry-line mixing",
                            status=AlternativeExplanationStatus.OPEN,
                            rationale="Requires later observations",
                            supporting_evidence_ids=["current"],
                        )
                    ],
                    competing_hypotheses=hypotheses,
                    causal_conclusion_status=CausalConclusionStatus.PARTIAL,
                    causal_chain=["Dry-line passage", "Convection remains uncertain"],
                    evidence_quality=Predictability.MEDIUM,
                    stop_reason="Compare the two strict-threshold scenarios",
                )
            )
        assert not agent.tools
        assert "evidence_catalog" not in payload
        case_file = payload["investigation_case_file"]
        if agent.output_type is ThresholdScenarioCase:
            side = (
                ThresholdScenarioSide.DOES_NOT_EXCEED_THRESHOLD
                if "DOES_NOT_EXCEED_THRESHOLD" in agent.name
                else ThresholdScenarioSide.EXCEEDS_THRESHOLD
            )
            return SimpleNamespace(
                final_output=ThresholdScenarioCase(
                    side=side,
                    case_strength=Predictability.MEDIUM,
                    thesis=side.value,
                    supporting_evidence_ids=[
                        "invented" if options.invented_citation else "current"
                    ],
                    required_future_conditions=["New observations support the scenario"],
                    strongest_counterargument="Cloud and wind may evolve differently",
                    failure_conditions=["New evidence contradicts this scenario"],
                )
            )
        assert set(payload["threshold_scenarios"]) == {"exceeds", "does_not_exceed"}
        return SimpleNamespace(
            final_output=AnalysisProposal(
                threshold_reasoning=reasoning_fixture("current"),
                path_tendency=PathTendency.HOT,
                heating_phase=HeatingPhase.HEATING,
                predictability=Predictability.MEDIUM,
                supporting_evidence_ids=[
                    eid for eid in ("current", "scene", "radar-scene")
                    if eid in case_file["evidence_ids"]
                ],
                rationale="Offline Dallas mechanism fixture",
                threshold_c=case_file["task"]["threshold_c"],
                threshold_verdict=ThresholdVerdict.EXCEEDS_THRESHOLD,
                threshold_predictability=Predictability.MEDIUM,
                threshold_rationale="Offline threshold fixture; not a real weather prediction",
            )
        )

    monkeypatch.setattr(cli, "datetime", Clock)
    monkeypatch.setattr(httpx.AsyncClient, "request", no_network)
    monkeypatch.setattr(cli.AviationWeatherEvidenceProvider, "collect", aviation)
    monkeypatch.setattr(cli.NoaaGoesEvidenceProvider, "collect", goes)
    monkeypatch.setattr(cli.NwsRadarEvidenceProvider, "collect", radar)
    monkeypatch.setattr(
        cli.OpenAIWeatherAnalyst,
        "from_config",
        classmethod(
            lambda cls, *args, **kwargs: OpenAIWeatherAnalyst(
                model="offline-fixture"
            )
        ),
    )
    monkeypatch.setattr("weather_agent.openai_debate_analyst.Runner.run", fake_run)
    monkeypatch.setattr(
        cli,
        "_deterministic_enrichers",
        lambda database: [
            cli.MetarHeatingFeatureEnricher(),
            BackgroundFixture(),
        ],
    )

    async def run(threshold=35):
        return await cli._analyze(
            "KDAL",
            18,
            database,
            True,
            config,
            runtime,
            VisionConfig(),
            False,
            None,
            threshold_c=threshold,
        )

    return SimpleNamespace(
        run=run,
        options=options,
        runtime=runtime,
        clock=clock,
        calls=calls,
        sources=sources,
        database=database,
    )


def test_kdal_formal_entry_runs_shared_scientific_chain(kdal_harness):
    harness = kdal_harness
    run = asyncio.run(harness.run())
    assert harness.sources[0] == "aviation"
    assert set(harness.sources) == {"aviation", "goes", "radar"}
    assert len(harness.calls) == 5
    assert "Scientific Weather Investigator" in harness.calls[1][0]
    assert "Threshold Decision Manager" in harness.calls[-1][0]
    shared = [payload["investigation_case_file"] for _, payload in harness.calls[2:]]
    assert shared[0] == shared[1] == shared[2]
    task = run.decision_trace.investigation_case_file.task
    assert task.required_reported_temperature_c == 36
    assert task.current_max_temperature_c == 35
    assert task.current_temperature_c == 34
    assert task.remaining_warming_required_c == 2
    assert not task.already_crossed
    assert run.state.local_date == date(2026, 8, 28)
    assert run.signal.threshold_signal_eligible
    assert run.signal.policy_version == "kdal-v4"
    assert any(
        item.statement == "Dry-line mixing"
        for item in run.investigation_trace.hypotheses
    )
    repo = SQLiteWeatherRepository(harness.database)
    assert repo.count_signals() == repo.count_investigations() == 1
    assert len(repo.list_decision_traces("KDAL")) == 1
    assert len(repo.list_evidence_snapshots("KDAL")) == 1
    assert [stage.status for stage in run.workflow_timings] == ["SUCCEEDED"] * 4


@pytest.mark.parametrize("missing", ["goes", "radar", "semantic"])
def test_kdal_missing_required_inputs_remain_ineligible(kdal_harness, missing):
    harness = kdal_harness
    if missing == "goes":
        harness.runtime.goes = False
    elif missing == "radar":
        harness.runtime.radar = False
    else:
        harness.options.semantic = "FAILED"
    run = asyncio.run(harness.run())
    assert not run.signal.threshold_signal_eligible
    assert run.decision_trace is not None
    assert run.task_report is not None
    assert run.task_report.answer is None
    assert run.task_report.publication_status.value == "WITHHELD"
    assert run.task_report.publication_failures


def test_kdal_stable_day_keeps_conditional_visual_policy(kdal_harness):
    kdal_harness.options.risk = False
    kdal_harness.options.semantic = "NOT_CONFIGURED"
    run = asyncio.run(kdal_harness.run())
    assert run.signal.threshold_signal_eligible


@pytest.mark.parametrize("flaky", ["goes", "radar"])
def test_kdal_investigator_retries_failed_prefetch(kdal_harness, flaky):
    if flaky == "goes":
        kdal_harness.options.flaky_goes = True
        tool_name = "goes_region_sequence"
    else:
        kdal_harness.options.flaky_radar = True
        tool_name = "radar_reflectivity_sequence"
    run = asyncio.run(kdal_harness.run())
    calls = [
        call
        for call in run.investigation_trace.tool_calls
        if call.tool_name == tool_name
    ]
    assert [call.status.value for call in calls] == ["FAILED", "SUCCEEDED"]
    assert calls[0].error_type == "TimeoutError"
    assert run.signal.threshold_signal_eligible


def test_kdal_repeated_calls_freeze_distinct_threshold_tasks(kdal_harness):
    first = asyncio.run(kdal_harness.run(35))
    second = asyncio.run(kdal_harness.run(36))
    assert first.signal.threshold_c == 35
    assert second.signal.threshold_c == 36
    assert (
        second.decision_trace.investigation_case_file.task.required_reported_temperature_c
        == 37
    )
    assert (
        first.investigation_trace.investigation_id
        != second.investigation_trace.investigation_id
    )
    assert second.signal.as_of == first.signal.as_of
    assert first.signal.task_id == first.investigation_trace.investigation_id
    assert second.signal.task_id == second.investigation_trace.investigation_id
    repository = SQLiteWeatherRepository(kdal_harness.database)
    assert repository.count_signals() == repository.count_investigations() == 2
    tasks = repository.list_analysis_tasks("KDAL")
    assert {task.threshold_c for task in tasks} == {35, 36}
    assert len({task.task_id for task in tasks}) == 2
    traces = repository.list_decision_traces("KDAL")
    assert {
        trace.investigation_case_file.task.threshold_c for trace in traces
    } == {35, 36}
    # Physical evidence may be shared at an identical station/as_of; final
    # threshold tasks, investigations, signals and decisions remain distinct.
    assert len(repository.list_evidence_snapshots("KDAL")) == 1


def test_kdal_rejects_invented_scenario_evidence(kdal_harness):
    kdal_harness.options.invented_citation = True
    with pytest.raises(ValueError, match="invalid threshold scenario"):
        asyncio.run(kdal_harness.run())
    repository = SQLiteWeatherRepository(kdal_harness.database)
    assert repository.count_signals() == 0
    assert repository.count_investigations() == 1
    failed = repository.list_investigations("KDAL")[0]
    assert failed.status is InvestigationRunStatus.FAILED
    assert failed.error_type == "ValueError"
    assert failed.failed_stage == "threshold_debate"
    assert failed.task_identity is not None
    assert failed.task_identity.threshold_c == 35
    assert repository.list_analysis_tasks("KDAL") == [failed.task_identity]


def test_kdal_requires_threshold_before_any_io(kdal_harness):
    with pytest.raises(ValueError, match="requires --threshold-c"):
        asyncio.run(kdal_harness.run(None))
    assert not kdal_harness.sources
    assert not kdal_harness.calls
