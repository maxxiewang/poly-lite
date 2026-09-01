"""ZHHH migration acceptance with real public wiring and offline boundaries."""

from __future__ import annotations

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
    AlternativeExplanationStatus,
    CausalConclusionStatus,
    CaseFileAssessment,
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
        source="offline ZHHH fixture",
        source_group=group,
        observed_at=as_of,
        available_at=as_of,
        summary=f"Fixture {group}",
        values=values or {},
    )


class WuhanBackgroundFixture:
    def __init__(self, options):
        self.options = options

    def enrich(self, package, profile):
        groups = {
            "baseline_comparison": {},
            "solar_window": {},
            "observed_heating_status": {},
            "recovery_capacity": {},
        }
        if self.options.missing_baseline:
            groups.pop("baseline_comparison")
        return [
            _item(package.as_of, f"wuhan-{group}", group, values)
            for group, values in groups.items()
        ]


@pytest.fixture
def zhhh_harness(monkeypatch, tmp_path):
    clock = SimpleNamespace(
        now=datetime(2026, 9, 1, 3, 0, tzinfo=timezone.utc)
    )
    options = SimpleNamespace(
        missing_baseline=False,
        missing_neighbors=False,
        missing_swr=False,
        missing_taf=False,
        semantic="SUCCEEDED",
    )
    sources: list[str] = []
    model_calls: list[tuple[str, dict]] = []
    database = str(tmp_path / "weather.sqlite3")
    llm = LLMConfig(provider="openai", model="offline-fixture")
    runtime = WeatherRuntimeConfig(
        artifact_directory=str(tmp_path / "artifacts"),
        nwp=True,
        himawari=True,
        himawari_region=True,
    )

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock.now.astimezone(tz)

    async def no_network(*args, **kwargs):
        pytest.fail("ZHHH migration acceptance must not make live HTTP requests")

    async def aviation(self, station, as_of, profile):
        sources.append("aviation")
        items = [
            _item(
                as_of - timedelta(hours=1),
                "zhhh-earlier",
                "surface_observation",
                {
                    "station": station,
                    "temperature_c": 27,
                    "dewpoint_c": 22,
                    "wind_direction": 150,
                    "wind_speed": 4,
                },
            ),
            _item(
                as_of,
                "zhhh-current",
                "surface_observation",
                {
                    "station": station,
                    "temperature_c": 29,
                    "dewpoint_c": 22,
                    "wind_direction": 150,
                    "wind_speed": 6,
                },
            ),
        ]
        if not options.missing_taf:
            items.append(
                _item(
                    as_of,
                    "zhhh-taf",
                    "forecast_context",
                    {"hazard_codes": ["CONVECTION"]},
                )
            )
        return EvidencePackage(station=station, as_of=as_of, items=items)

    async def neighbors(self, station, as_of, profile):
        sources.append("neighbors")
        assert [item.station for item in profile.neighbor_airports] == [
            "ZHEC",
            "ZSOF",
            "ZGHA",
        ]
        if options.missing_neighbors:
            return EvidencePackage(station=station, as_of=as_of)
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[
                _item(
                    as_of,
                    f"neighbor-{airport.station}",
                    "neighbor_surface_observation",
                    {
                        "station": airport.station,
                        "temperature_c": 28,
                        "dewpoint_c": 22,
                        "wind_direction": 150,
                        "wind_speed": 6,
                        "settlement_observation": False,
                    },
                )
                for airport in profile.neighbor_airports
            ],
        )

    async def nwp(self, station, as_of, profile):
        sources.append("nwp")
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[_item(as_of, "wuhan-nwp", "nwp_guidance")],
        )

    async def point(self, station, as_of, profile):
        sources.append("point")
        items = [
            _item(
                as_of,
                "wuhan-clot",
                "radiation_cloud",
                {"product": "CLOT", "latest_value": 7.5},
            )
        ]
        if not options.missing_swr:
            items.append(
                _item(
                    as_of,
                    "wuhan-swr",
                    "surface_radiation",
                    {
                        "product": "SWR",
                        "latest_value": 610,
                        "qualifies_as_scalar_swr": True,
                    },
                )
            )
        return EvidencePackage(station=station, as_of=as_of, items=items)

    async def region(self, station, as_of, profile):
        sources.append("region")
        assert profile.satellite_provider == "himawari"
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[
                _item(
                    as_of,
                    "wuhan-region",
                    "satellite_region",
                    {"data_quality_status": "CURRENT"},
                ),
                _item(
                    as_of,
                    "wuhan-scene",
                    "satellite_scene",
                    {"semantic_status": options.semantic},
                ),
            ],
        )

    async def fake_run(agent, *, input, max_turns, context=None):
        payload = json.loads(input)
        model_calls.append((agent.name, payload))
        assert "ZHHH" in agent.instructions
        assert "降水后地表湿度与蒸发冷却" in agent.instructions
        if context is not None:
            expected_tools = {
                "neighbor_surface_network",
                "himawari_point_series",
                "nwp_explicit_runs",
            }
            if runtime.himawari_region:
                expected_tools.add("himawari_region_sequence")
            assert {item["name"] for item in payload["available_tools"]} == expected_tools
            ids = [item.evidence_id for item in context.session.snapshot().items]
            assessment = CaseFileAssessment(
                status=EvidenceAssessmentStatus.MIXED,
                finding="Wuhan offline evidence bounds both threshold scenarios.",
                confidence=Predictability.MEDIUM,
                supporting_evidence_ids=ids,
            )
            hypotheses = [
                MechanismHypothesis(
                    hypothesis_id=category.value.lower(),
                    category=category,
                    statement=f"Evaluate {category.value} for ZHHH",
                    status=AlternativeExplanationStatus.OPEN,
                    threshold_effect=EvidenceAssessmentStatus.MIXED,
                    expected_signatures=["A later observation distinguishes this case"],
                    rationale="Offline fixture retains the competing explanation.",
                    supporting_evidence_ids=["zhhh-current"],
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
                    observed_phenomenon=ObservedPhenomenonAssessment(
                        path_status=ObservedPathStatus.NEAR_BASELINE,
                        finding="The observed Wuhan path is measurable.",
                        confidence=Predictability.MEDIUM,
                        reference_quality=Predictability.MEDIUM,
                        reference_description="Offline historical fixture.",
                        supporting_evidence_ids=["zhhh-current"],
                    ),
                    competing_hypotheses=hypotheses,
                    causal_conclusion_status=CausalConclusionStatus.PARTIAL,
                    causal_chain=[
                        "Observed warming",
                        "SWR and cloud evidence constrain remaining heating",
                    ],
                    evidence_quality=Predictability.MEDIUM,
                    stop_reason="The frozen evidence can compare both scenarios.",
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
                    thesis=f"Offline {side.value} scenario.",
                    supporting_evidence_ids=[
                        evidence_id
                        for evidence_id in ("zhhh-current", "wuhan-swr")
                        if evidence_id in case_file["evidence_ids"]
                    ],
                    required_future_conditions=["Later observations remain supportive"],
                    strongest_counterargument="Convective cloud may change quickly.",
                    failure_conditions=["Observed evolution contradicts this scenario"],
                )
            )

        return SimpleNamespace(
            final_output=AnalysisProposal(
                path_tendency=PathTendency.BASELINE,
                heating_phase=HeatingPhase.HEATING,
                predictability=Predictability.MEDIUM,
                supporting_evidence_ids=[
                    evidence_id
                    for evidence_id in (
                        "zhhh-current",
                        "wuhan-swr",
                        "wuhan-scene",
                    )
                    if evidence_id in case_file["evidence_ids"]
                ],
                rationale="Offline Wuhan mechanism fixture.",
                threshold_c=case_file["task"]["threshold_c"],
                threshold_verdict=ThresholdVerdict.EXCEEDS_THRESHOLD,
                threshold_predictability=Predictability.MEDIUM,
                threshold_rationale="Offline fixture, not a weather prediction.",
            )
        )

    monkeypatch.setattr(cli, "datetime", Clock)
    monkeypatch.setattr(httpx.AsyncClient, "request", no_network)
    monkeypatch.setattr(cli.AviationWeatherEvidenceProvider, "collect", aviation)
    monkeypatch.setattr(cli.NeighborMetarEvidenceProvider, "collect", neighbors)
    monkeypatch.setattr(cli.OpenMeteoNwpEvidenceProvider, "collect", nwp)
    monkeypatch.setattr(cli.JaxaHimawariEvidenceProvider, "collect", point)
    monkeypatch.setattr(cli.JaxaHimawariRegionEvidenceProvider, "collect", region)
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
            WuhanBackgroundFixture(options),
        ],
    )

    async def run(threshold=30, *, himawari=True):
        return await cli._analyze(
            "ZHHH",
            18,
            database,
            himawari,
            llm,
            runtime,
            VisionConfig(),
            False,
            None,
            threshold_c=threshold,
            request_id="nextjs:zhhh:2026-09-01:gt30",
        )

    return SimpleNamespace(
        run=run,
        options=options,
        runtime=runtime,
        sources=sources,
        model_calls=model_calls,
        database=database,
    )


def test_zhhh_formal_entry_runs_public_scientific_threshold_chain(zhhh_harness):
    run = asyncio.run(zhhh_harness.run())

    assert zhhh_harness.sources[0] == "aviation"
    assert set(zhhh_harness.sources) == {
        "aviation",
        "neighbors",
        "nwp",
        "point",
        "region",
    }
    assert len(zhhh_harness.model_calls) == 4
    assert "Scientific Weather Investigator" in zhhh_harness.model_calls[0][0]
    assert "Threshold Decision Manager" in zhhh_harness.model_calls[-1][0]
    frozen = [
        payload["investigation_case_file"]
        for _, payload in zhhh_harness.model_calls[1:]
    ]
    assert frozen[0] == frozen[1] == frozen[2]
    task = run.decision_trace.investigation_case_file.task
    assert task.threshold_c == 30
    assert task.required_reported_temperature_c == 31
    assert task.current_max_temperature_c == 29
    assert task.current_temperature_c == 29
    assert task.remaining_warming_required_c == 2
    assert run.state.local_date == date(2026, 9, 1)
    assert run.signal.policy_version == "zhhh-v3"
    assert run.signal.threshold_signal_eligible
    assert run.task_report is not None
    assert run.task_report.answer.value == "YES"
    assert run.task_report.publication_status.value == "RELEASED"

    repository = SQLiteWeatherRepository(zhhh_harness.database)
    assert repository.count_signals() == 1
    assert repository.count_investigations() == 1
    assert len(repository.list_analysis_tasks("ZHHH")) == 1
    assert len(repository.list_task_reports("ZHHH")) == 1
    assert len(repository.list_decision_traces("ZHHH")) == 1


@pytest.mark.parametrize(
    "missing",
    ["baseline", "neighbors", "swr", "taf", "region", "semantic"],
)
def test_zhhh_missing_required_inputs_withhold_yes_no(zhhh_harness, missing):
    if missing == "baseline":
        zhhh_harness.options.missing_baseline = True
    elif missing == "neighbors":
        zhhh_harness.options.missing_neighbors = True
    elif missing == "swr":
        zhhh_harness.options.missing_swr = True
    elif missing == "taf":
        zhhh_harness.options.missing_taf = True
    elif missing == "region":
        zhhh_harness.runtime.himawari_region = False
    else:
        zhhh_harness.options.semantic = "FAILED"

    run = asyncio.run(zhhh_harness.run())

    assert not run.signal.threshold_signal_eligible
    assert run.task_report is not None
    assert run.task_report.answer is None
    assert run.task_report.publication_status.value == "WITHHELD"
    assert run.task_report.publication_failures


def test_zhhh_requires_threshold_before_data_or_model_work(zhhh_harness):
    with pytest.raises(ValueError, match="requires --threshold-c"):
        asyncio.run(zhhh_harness.run(None))

    assert zhhh_harness.sources == []
    assert zhhh_harness.model_calls == []


def test_zhhh_second_threshold_is_a_distinct_frozen_task(zhhh_harness):
    first = asyncio.run(zhhh_harness.run(30))
    second = asyncio.run(zhhh_harness.run(31))

    assert first.signal.task_id != second.signal.task_id
    assert first.signal.threshold_c == 30
    assert second.signal.threshold_c == 31
    assert (
        second.decision_trace.investigation_case_file.task.required_reported_temperature_c
        == 32
    )
    repository = SQLiteWeatherRepository(zhhh_harness.database)
    assert {task.threshold_c for task in repository.list_analysis_tasks("ZHHH")} == {
        30,
        31,
    }
