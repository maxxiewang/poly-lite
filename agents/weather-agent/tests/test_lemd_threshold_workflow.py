"""LEMD migration acceptance with real CLI wiring and mocked external IO."""

import asyncio
import json
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import httpx
import pytest

from weather_agent import cli
from weather_agent.config import LLMConfig, VisionConfig, WeatherRuntimeConfig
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
    ObservedPathStatus,
    ObservedPhenomenonAssessment,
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
    def __init__(self, missing_baseline=False):
        self.missing_baseline = missing_baseline

    def enrich(self, package, profile):
        groups = {
            "baseline_comparison": {},
            "solar_window": {},
            "observed_heating_status": {},
            "recovery_capacity": {},
        }
        if self.missing_baseline:
            groups.pop("baseline_comparison")
        return [
            _item(package.as_of, group, group, values)
            for group, values in groups.items()
        ]


@pytest.fixture
def lemd_harness(monkeypatch, tmp_path):
    clock = SimpleNamespace(
        now=datetime(2026, 8, 31, 12, 30, tzinfo=timezone.utc)
    )
    options = SimpleNamespace(
        semantic="SUCCEEDED",
        risk=True,
        flaky_meteosat=False,
        missing_baseline=False,
    )
    calls = []
    sources = []
    database = str(tmp_path / "weather.sqlite3")
    config = LLMConfig(provider="openai", model="offline-fixture")
    runtime = WeatherRuntimeConfig(artifact_directory=str(tmp_path / "artifacts"))

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock.now.astimezone(tz)

    async def no_network(*args, **kwargs):
        pytest.fail("LEMD migration acceptance must not make live HTTP requests")

    async def aviation(self, station, as_of, profile):
        sources.append("aviation")
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[
                _item(
                    as_of - timedelta(minutes=30),
                    "earlier",
                    "surface_observation",
                    {"temperature_c": 31, "station": station},
                ),
                _item(
                    as_of,
                    "current",
                    "surface_observation",
                    {
                        "temperature_c": 30,
                        "station": station,
                        "dewpoint_c": 7,
                        "wind_direction": 240,
                        "wind_speed": 8,
                    },
                ),
                _item(
                    as_of,
                    "taf",
                    "forecast_context",
                    {
                        "hazard_codes": (
                            ["HEATING_LIMITING_CLOUD"] if options.risk else []
                        )
                    },
                ),
            ],
        )

    async def neighbors(self, station, as_of, profile):
        sources.append("neighbors")
        assert {item.station for item in profile.neighbor_airports} == {
            "LETO",
            "LEGT",
            "LECU",
        }
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[
                _item(
                    as_of,
                    airport.station,
                    "neighbor_surface_observation",
                    {
                        "station": airport.station,
                        "temperature_c": 30,
                        "dewpoint_c": 7,
                        "wind_direction": 240,
                        "wind_speed": 8,
                        "settlement_observation": False,
                    },
                )
                for airport in profile.neighbor_airports
            ],
        )

    async def meteosat(self, station, as_of, profile):
        sources.append("meteosat")
        assert profile.satellite_provider == "meteosat"
        assert profile.radar_site is None
        if options.flaky_meteosat and sources.count("meteosat") == 1:
            raise TimeoutError("simulated Meteosat timeout")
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

    async def fake_run(agent, *, input, max_turns, context=None):
        payload = json.loads(input)
        calls.append((agent.name, payload))
        assert "LEMD" in agent.instructions
        assert "Meteosat" in agent.instructions
        if context is not None:
            session = context.session
            expected_tools = {
                "neighbor_surface_network",
            }
            if runtime.meteosat:
                expected_tools.add("meteosat_region_sequence")
            assert {
                tool["name"] for tool in payload["available_tools"]
            } == expected_tools
            if options.flaky_meteosat:
                result = await session.collect("meteosat_region_sequence")
                assert result["status"] == "SUCCEEDED"
            ids = [item.evidence_id for item in session.snapshot().items]
            assessment = CaseFileAssessment(
                status=EvidenceAssessmentStatus.MIXED,
                finding="Offline LEMD evidence fixture",
                confidence=Predictability.MEDIUM,
                supporting_evidence_ids=ids,
            )
            hypotheses = [
                MechanismHypothesis(
                    hypothesis_id=category.value.lower(),
                    category=category,
                    statement=f"Evaluate {category.value} for LEMD",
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
                            "normal_comparison",
                            "surface_energy",
                            "cloud_attribution",
                            "independent_verification",
                            "background_modifiers",
                            "remaining_heating_assessment",
                        )
                    },
                    alternative_explanations=[
                        AlternativeExplanation(
                            explanation="Dry boundary-layer mixing",
                            status=AlternativeExplanationStatus.OPEN,
                            rationale="Requires later observations",
                            supporting_evidence_ids=["current"],
                        )
                    ],
                    observed_phenomenon=ObservedPhenomenonAssessment(
                        path_status=ObservedPathStatus.NEAR_BASELINE,
                        finding="The offline path remains near its reference",
                        confidence=Predictability.MEDIUM,
                        reference_quality=Predictability.MEDIUM,
                        reference_description="Offline Madrid baseline fixture",
                        supporting_evidence_ids=["current"],
                    ),
                    competing_hypotheses=hypotheses,
                    causal_conclusion_status=CausalConclusionStatus.PARTIAL,
                    causal_chain=[
                        "Dry mixed layer remains plausible",
                        "Cloud interruption remains uncertain",
                    ],
                    evidence_quality=Predictability.MEDIUM,
                    stop_reason="Compare the two strict-threshold scenarios",
                )
            )
        assert not agent.tools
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
                    supporting_evidence_ids=["current"],
                    required_future_conditions=["Observe the next valid METAR"],
                    strongest_counterargument="Cloud or wind may change",
                    failure_conditions=["New observations contradict this scenario"],
                )
            )
        assert set(payload["threshold_scenarios"]) == {
            "exceeds",
            "does_not_exceed",
        }
        return SimpleNamespace(
            final_output=AnalysisProposal(
                path_tendency=PathTendency.HOT,
                heating_phase=HeatingPhase.HEATING,
                predictability=Predictability.MEDIUM,
                supporting_evidence_ids=[
                    evidence_id
                    for evidence_id in ("current", "scene")
                    if evidence_id in case_file["evidence_ids"]
                ],
                rationale="Offline Madrid mechanism fixture",
                threshold_c=case_file["task"]["threshold_c"],
                threshold_verdict=ThresholdVerdict.EXCEEDS_THRESHOLD,
                threshold_predictability=Predictability.MEDIUM,
                threshold_rationale="Offline fixture, not a real forecast",
            )
        )

    monkeypatch.setattr(cli, "datetime", Clock)
    monkeypatch.setattr(httpx.AsyncClient, "request", no_network)
    monkeypatch.setattr(cli.AviationWeatherEvidenceProvider, "collect", aviation)
    monkeypatch.setattr(cli.NeighborMetarEvidenceProvider, "collect", neighbors)
    monkeypatch.setattr(
        cli.EumetviewMeteosatEvidenceProvider,
        "collect",
        meteosat,
    )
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
            cli.UpstreamSurfaceNetworkEnricher(),
            BackgroundFixture(options.missing_baseline),
        ],
    )

    async def run(threshold=31):
        return await cli._analyze(
            "LEMD",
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
        calls=calls,
        sources=sources,
        database=database,
    )


def test_lemd_formal_entry_runs_shared_scientific_chain(lemd_harness):
    run = asyncio.run(lemd_harness.run())

    assert lemd_harness.sources[0] == "aviation"
    assert set(lemd_harness.sources) == {
        "aviation",
        "neighbors",
        "meteosat",
    }
    assert len(lemd_harness.calls) == 4
    shared_case_files = [
        payload["investigation_case_file"]
        for _, payload in lemd_harness.calls[1:]
    ]
    assert shared_case_files[0] == shared_case_files[1] == shared_case_files[2]
    task = run.decision_trace.investigation_case_file.task
    assert task.required_reported_temperature_c == 32
    assert task.current_max_temperature_c == 31
    assert task.current_temperature_c == 30
    assert task.remaining_warming_required_c == 2
    assert run.state.local_date == date(2026, 8, 31)
    assert run.signal.policy_version == "lemd-v4"
    assert run.signal.threshold_signal_eligible
    assert run.task_report.publication_status.value == "RELEASED"
    repository = SQLiteWeatherRepository(lemd_harness.database)
    assert repository.count_signals() == repository.count_investigations() == 1
    assert len(repository.list_decision_traces("LEMD")) == 1


@pytest.mark.parametrize("missing", ["meteosat", "baseline", "semantic"])
def test_lemd_required_inputs_withhold_publication(lemd_harness, missing):
    if missing == "meteosat":
        lemd_harness.runtime.meteosat = False
    elif missing == "baseline":
        lemd_harness.options.missing_baseline = True
    else:
        lemd_harness.options.semantic = "FAILED"

    run = asyncio.run(lemd_harness.run())

    assert not run.signal.threshold_signal_eligible
    assert run.task_report.answer is None
    assert run.task_report.publication_status.value == "WITHHELD"


def test_lemd_stable_day_keeps_conditional_visual_policy(lemd_harness):
    lemd_harness.options.risk = False
    lemd_harness.options.semantic = "NOT_CONFIGURED"

    run = asyncio.run(lemd_harness.run())

    assert run.signal.threshold_signal_eligible


def test_lemd_retries_failed_meteosat_prefetch(lemd_harness):
    lemd_harness.options.flaky_meteosat = True

    run = asyncio.run(lemd_harness.run())

    calls = [
        call
        for call in run.investigation_trace.tool_calls
        if call.tool_name == "meteosat_region_sequence"
    ]
    assert [call.status.value for call in calls] == ["FAILED", "SUCCEEDED"]
    assert run.signal.threshold_signal_eligible


def test_lemd_requires_threshold_before_external_work(lemd_harness):
    with pytest.raises(ValueError, match="requires --threshold-c"):
        asyncio.run(lemd_harness.run(None))
    assert not lemd_harness.sources
    assert not lemd_harness.calls
