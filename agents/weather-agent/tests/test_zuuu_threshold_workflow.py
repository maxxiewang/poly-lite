"""Himawari basin-airport acceptance using public wiring and offline boundaries."""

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


AS_OF = datetime(2026, 9, 1, 3, 0, tzinfo=timezone.utc)
STATION_PLANS = {
    "ZUUU": {
        "city": "Chengdu",
        "policy_version": "zuuu-v2",
        "threshold_c": 31,
        "neighbors": ["ZUTF", "ZUCK", "ZUGY"],
        "mechanism": "低云、雾霾和盆地逆温的消散时刻",
    },
    "ZUCK": {
        "city": "Chongqing",
        "policy_version": "zuck-v2",
        "threshold_c": 34,
        "neighbors": ["ZUUU", "ZUTF", "ZUGY"],
        "mechanism": "丘陵河谷风、边界层混合与局地热储存",
    },
}


def _item(name, group, values=None, *, observed_at=AS_OF):
    return EvidenceItem(
        evidence_id=name,
        source="offline basin-station fixture",
        source_group=group,
        observed_at=observed_at,
        available_at=observed_at,
        summary=f"Fixture {group}",
        values=values or {},
    )


class BasinBackgroundFixture:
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
            _item(f"basin-{group}", group, values)
            for group, values in groups.items()
        ]


@pytest.fixture
def basin_harness(request, monkeypatch, tmp_path):
    station = request.param
    plan = STATION_PLANS[station]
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
            return AS_OF.astimezone(tz)

    async def no_network(*args, **kwargs):
        pytest.fail(f"{station} acceptance must not make live HTTP requests")

    async def aviation(self, station, as_of, profile):
        sources.append("aviation")
        items = [
            _item(
                "focus-earlier",
                "surface_observation",
                {
                    "station": station,
                    "temperature_c": 27,
                    "dewpoint_c": 23,
                    "wind_direction": 80,
                    "wind_speed": 3,
                },
                observed_at=as_of - timedelta(hours=1),
            ),
            _item(
                "focus-current",
                "surface_observation",
                {
                    "station": station,
                    "temperature_c": 29,
                    "dewpoint_c": 23,
                    "wind_direction": 80,
                    "wind_speed": 4,
                },
            ),
        ]
        if not options.missing_taf:
            items.append(
                _item(
                    "focus-taf",
                    "forecast_context",
                    {"hazard_codes": ["HEATING_LIMITING_CLOUD"]},
                )
            )
        return EvidencePackage(station=station, as_of=as_of, items=items)

    async def neighbors(self, station, as_of, profile):
        sources.append("neighbors")
        assert [item.station for item in profile.neighbor_airports] == plan["neighbors"]
        items = [] if options.missing_neighbors else [
            _item(
                f"neighbor-{airport.station}",
                "neighbor_surface_observation",
                {
                    "station": airport.station,
                    "temperature_c": 28,
                    "dewpoint_c": 22,
                    "wind_direction": 80,
                    "wind_speed": 4,
                    "settlement_observation": False,
                },
            )
            for airport in profile.neighbor_airports
        ]
        return EvidencePackage(station=station, as_of=as_of, items=items)

    async def nwp(self, station, as_of, profile):
        sources.append("nwp")
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[_item("basin-nwp", "nwp_guidance")],
        )

    async def point(self, station, as_of, profile):
        sources.append("point")
        items = [
            _item(
                "basin-clot",
                "radiation_cloud",
                {"product": "CLOT", "latest_value": 9.0},
            )
        ]
        if not options.missing_swr:
            items.append(
                _item(
                    "basin-swr",
                    "surface_radiation",
                    {
                        "product": "SWR",
                        "latest_value": 520,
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
                    "basin-region",
                    "satellite_region",
                    {"data_quality_status": "CURRENT"},
                ),
                _item(
                    "basin-scene",
                    "satellite_scene",
                    {"semantic_status": options.semantic},
                ),
            ],
        )

    async def fake_run(agent, *, input, max_turns, context=None):
        payload = json.loads(input)
        model_calls.append((agent.name, payload))
        assert station in agent.instructions
        assert plan["mechanism"] in agent.instructions
        if context is not None:
            expected_tools = {
                "neighbor_surface_network",
                "himawari_point_series",
                "nwp_explicit_runs",
            }
            if runtime.himawari_region:
                expected_tools.add("himawari_region_sequence")
            assert {item["name"] for item in payload["available_tools"]} == expected_tools
            evidence_ids = [
                item.evidence_id for item in context.session.snapshot().items
            ]
            assessment = CaseFileAssessment(
                status=EvidenceAssessmentStatus.MIXED,
                finding=f"{plan['city']} evidence bounds both scenarios.",
                confidence=Predictability.MEDIUM,
                supporting_evidence_ids=evidence_ids,
            )
            hypotheses = [
                MechanismHypothesis(
                    hypothesis_id=category.value.lower(),
                    category=category,
                    statement=f"Evaluate {category.value} for {station}",
                    status=AlternativeExplanationStatus.OPEN,
                    threshold_effect=EvidenceAssessmentStatus.MIXED,
                    expected_signatures=["Later observations distinguish the case"],
                    rationale="Offline fixture preserves competing explanations.",
                    supporting_evidence_ids=["focus-current"],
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
                        finding=f"The observed {plan['city']} path is measurable.",
                        confidence=Predictability.MEDIUM,
                        reference_quality=Predictability.MEDIUM,
                        reference_description="Offline historical fixture.",
                        supporting_evidence_ids=["focus-current"],
                    ),
                    competing_hypotheses=hypotheses,
                    causal_conclusion_status=CausalConclusionStatus.PARTIAL,
                    causal_chain=[
                        "Observed warming",
                        "SWR and cloud gaps constrain remaining heating",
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
                        for evidence_id in ("focus-current", "basin-swr")
                        if evidence_id in case_file["evidence_ids"]
                    ],
                    required_future_conditions=["Later observations remain supportive"],
                    strongest_counterargument="Basin cloud gaps may evolve differently.",
                    failure_conditions=["Observed evolution contradicts the scenario"],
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
                        "focus-current",
                        "basin-swr",
                        "basin-scene",
                    )
                    if evidence_id in case_file["evidence_ids"]
                ],
                rationale=f"Offline {plan['city']} mechanism fixture.",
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
            BasinBackgroundFixture(options),
        ],
    )

    async def run(threshold=None):
        threshold = plan["threshold_c"] if threshold is None else threshold
        return await cli._analyze(
            station,
            18,
            database,
            True,
            llm,
            runtime,
            VisionConfig(),
            False,
            None,
            threshold_c=threshold,
            request_id=(
                f"nextjs:{station.lower()}:2026-09-01:"
                f"gt{plan['threshold_c']}"
            ),
        )

    return SimpleNamespace(
        run=run,
        options=options,
        runtime=runtime,
        sources=sources,
        model_calls=model_calls,
        database=database,
        station=station,
        plan=plan,
    )


@pytest.mark.parametrize("basin_harness", ["ZUUU", "ZUCK"], indirect=True)
def test_basin_station_formal_entry_runs_public_scientific_chain(basin_harness):
    run = asyncio.run(basin_harness.run())

    assert set(basin_harness.sources) == {
        "aviation",
        "neighbors",
        "nwp",
        "point",
        "region",
    }
    assert len(basin_harness.model_calls) == 4
    assert "Scientific Weather Investigator" in basin_harness.model_calls[0][0]
    assert "Threshold Decision Manager" in basin_harness.model_calls[-1][0]
    frozen = [
        payload["investigation_case_file"]
        for _, payload in basin_harness.model_calls[1:]
    ]
    assert frozen[0] == frozen[1] == frozen[2]

    task = run.decision_trace.investigation_case_file.task
    threshold = basin_harness.plan["threshold_c"]
    assert task.threshold_c == threshold
    assert task.required_reported_temperature_c == threshold + 1
    assert task.current_max_temperature_c == 29
    assert task.current_temperature_c == 29
    assert task.remaining_warming_required_c == threshold + 1 - 29
    assert run.state.local_date == date(2026, 9, 1)
    assert run.signal.policy_version == basin_harness.plan["policy_version"]
    assert run.signal.threshold_signal_eligible
    assert run.task_report is not None
    assert run.task_report.answer.value == "YES"
    assert run.task_report.publication_status.value == "RELEASED"

    repository = SQLiteWeatherRepository(basin_harness.database)
    assert repository.count_signals() == repository.count_investigations() == 1
    assert len(repository.list_analysis_tasks(basin_harness.station)) == 1
    assert len(repository.list_task_reports(basin_harness.station)) == 1
    assert len(repository.list_decision_traces(basin_harness.station)) == 1


@pytest.mark.parametrize(
    "missing",
    ["baseline", "neighbors", "swr", "taf", "region", "semantic"],
)
@pytest.mark.parametrize("basin_harness", ["ZUUU", "ZUCK"], indirect=True)
def test_basin_station_missing_required_inputs_withhold_answer(
    basin_harness, missing
):
    if missing == "baseline":
        basin_harness.options.missing_baseline = True
    elif missing == "neighbors":
        basin_harness.options.missing_neighbors = True
    elif missing == "swr":
        basin_harness.options.missing_swr = True
    elif missing == "taf":
        basin_harness.options.missing_taf = True
    elif missing == "region":
        basin_harness.runtime.himawari_region = False
    else:
        basin_harness.options.semantic = "FAILED"

    run = asyncio.run(basin_harness.run())

    assert not run.signal.threshold_signal_eligible
    assert run.task_report is not None
    assert run.task_report.answer is None
    assert run.task_report.publication_status.value == "WITHHELD"
    assert run.task_report.publication_failures


@pytest.mark.parametrize("basin_harness", ["ZUUU", "ZUCK"], indirect=True)
def test_basin_station_requires_threshold_before_external_work(basin_harness):
    with pytest.raises(ValueError, match="requires --threshold-c"):
        # An explicit sentinel distinguishes "missing task" from the fixture's
        # default threshold.
        asyncio.run(
            cli._analyze(
                basin_harness.station,
                18,
                basin_harness.database,
                True,
                LLMConfig(provider="openai", model="offline-fixture"),
                basin_harness.runtime,
                VisionConfig(),
                False,
                None,
                threshold_c=None,
            )
        )

    assert basin_harness.sources == []
    assert basin_harness.model_calls == []
