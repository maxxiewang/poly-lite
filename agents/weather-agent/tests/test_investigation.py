import asyncio
from datetime import datetime, timedelta, timezone

import pytest

from weather_agent.investigation import (
    EvidenceLedger,
    HypothesisStatus,
    InvestigationSession,
    InvestigationToolRegistry,
    RegisteredEvidenceTool,
    ToolCallStatus,
)
from weather_agent.investigation_service import WeatherInvestigationService
from weather_agent.evidence_pipeline import OptionalEvidenceProvider
from weather_agent.models import (
    AnalysisProposal,
    EvidenceItem,
    EvidencePackage,
    HeatingPhase,
    PathTendency,
    Predictability,
)
from weather_agent.profiles import StationProfileRepository
from weather_agent.repository import SQLiteWeatherRepository


UTC = timezone.utc
AS_OF = datetime(2026, 8, 28, 2, 0, tzinfo=UTC)


def _item(
    evidence_id: str,
    source_group: str,
    *,
    available_at=AS_OF,
    values=None,
):
    return EvidenceItem(
        evidence_id=evidence_id,
        source="fixture",
        source_group=source_group,
        observed_at=AS_OF - timedelta(minutes=10),
        available_at=available_at,
        summary=f"Fixture {source_group}",
        values=values or {},
    )


def _package(*items: EvidenceItem) -> EvidencePackage:
    return EvidencePackage(station="ZBAA", as_of=AS_OF, items=list(items))


class FixedProvider:
    def __init__(self, package: EvidencePackage) -> None:
        self.package = package

    async def collect(self, station, as_of, profile):
        assert station == self.package.station
        assert as_of == self.package.as_of
        return self.package


def test_ledger_is_append_only_and_rejects_future_evidence() -> None:
    ledger = EvidenceLedger("ZBAA", AS_OF)
    ledger.append(_package(_item("surface-1", "surface_observation")))

    with pytest.raises(ValueError, match="duplicate ledger"):
        ledger.append(_package(_item("surface-1", "surface_observation")))

    future = _item(
        "future-1",
        "surface_observation",
        available_at=AS_OF + timedelta(minutes=1),
    )
    with pytest.raises(ValueError, match="not available"):
        ledger.append(
            EvidencePackage.model_construct(
                station="ZBAA", as_of=AS_OF, items=[future]
            )
        )


def test_session_collects_registered_evidence_and_records_hypothesis() -> None:
    profile = StationProfileRepository().load("ZBAA")
    session = InvestigationSession(
        station="ZBAA",
        as_of=AS_OF,
        profile=profile,
        initial_evidence=_package(_item("surface-1", "surface_observation")),
        registry=InvestigationToolRegistry(
            [
                RegisteredEvidenceTool(
                    name="satellite",
                    description="Satellite fixture",
                    provider=FixedProvider(
                        _package(_item("satellite-1", "radiation_cloud"))
                    ),
                )
            ]
        ),
        enrichers=[],
        max_tool_calls=1,
    )

    result = asyncio.run(session.collect("satellite"))
    repeated = asyncio.run(session.collect("satellite"))
    hypothesis = session.record_hypothesis(
        hypothesis_id="cloud-suppression",
        statement="Cloud suppresses shortwave heating.",
        status=HypothesisStatus.SUPPORTED,
        supporting_evidence_ids=["satellite-1"],
        counter_evidence_ids=[],
    )

    assert result["status"] == "SUCCEEDED"
    assert repeated["status"] == "SKIPPED"
    assert session.remaining_tool_calls == 0
    assert session.trace.tool_calls[0].status is ToolCallStatus.SUCCEEDED
    assert session.trace.tool_calls[1].status is ToolCallStatus.SKIPPED
    assert hypothesis.hypothesis_id == "cloud-suppression"
    assert {item.evidence_id for item in session.snapshot().items} == {
        "surface-1",
        "satellite-1",
    }


def test_parallel_collection_cannot_overspend_tool_budget() -> None:
    profile = StationProfileRepository().load("ZBAA")
    registry = InvestigationToolRegistry(
        [
            RegisteredEvidenceTool(
                name=name,
                description=f"{name} fixture",
                provider=FixedProvider(_package(_item(f"{name}-1", name))),
            )
            for name in ("satellite", "neighbors")
        ]
    )
    session = InvestigationSession(
        station="ZBAA",
        as_of=AS_OF,
        profile=profile,
        initial_evidence=_package(_item("surface-1", "surface_observation")),
        registry=registry,
        enrichers=[],
        max_tool_calls=1,
    )

    results = asyncio.run(session.collect_many(["satellite", "neighbors"]))

    assert sorted(result["status"] for result in results.values()) == [
        "SKIPPED",
        "SUCCEEDED",
    ]
    assert session.remaining_tool_calls == 0
    assert sum(
        call.status is ToolCallStatus.SUCCEEDED for call in session.trace.tool_calls
    ) == 1


@pytest.mark.parametrize("failure", ["timeout", "empty", "partial"])
def test_retry_keeps_partial_facts_and_does_not_treat_failure_as_success(failure):
    region = _item("region", "satellite_region")
    scene = _item("scene", "satellite_scene", values={"semantic_status": "SUCCEEDED"})

    class RecoveringProvider:
        calls = 0

        async def collect(self, station, as_of, profile):
            self.calls += 1
            if self.calls < 3:
                if failure == "timeout":
                    raise TimeoutError("fixture timeout")
                return _package(region) if failure == "partial" else _package()
            return _package(region, scene)

    provider = RecoveringProvider()
    session = InvestigationSession(
        station="ZBAA", as_of=AS_OF,
        profile=StationProfileRepository().load("ZBAA"),
        initial_evidence=_package(_item("surface", "surface_observation")),
        registry=InvestigationToolRegistry([RegisteredEvidenceTool(
            name="satellite", description="Recovering fixture",
            provider=OptionalEvidenceProvider(provider, "fixture-source"),
            produces_source_groups=frozenset({"satellite_region", "satellite_scene"}),
        )]), enrichers=[], max_tool_calls=3,
    )

    async def exercise():
        return [await session.collect("satellite") for _ in range(4)]

    results = asyncio.run(exercise())
    assert [result["status"] for result in results] == ["FAILED", "FAILED", "SUCCEEDED", "SKIPPED"]
    assert provider.calls == 3
    assert session.remaining_tool_calls == 0
    ids = [item.evidence_id for item in session.snapshot().items]
    assert ids.count("region") == ids.count("scene") == 1
    assert ids.count("surface") == 1
    if failure == "timeout":
        assert session.trace.tool_calls[0].error_type == "TimeoutError"
        assert len([item for item in session.snapshot().items if item.source_group == "data_quality"]) == 1


def test_retry_succeeds_when_calls_return_complementary_partial_groups():
    region = _item("region", "satellite_region")
    scene = _item("scene", "satellite_scene", values={"semantic_status": "SUCCEEDED"})

    class ComplementaryProvider:
        calls = 0

        async def collect(self, station, as_of, profile):
            self.calls += 1
            return _package(region if self.calls == 1 else scene)

    provider = ComplementaryProvider()
    session = InvestigationSession(
        station="ZBAA", as_of=AS_OF,
        profile=StationProfileRepository().load("ZBAA"),
        initial_evidence=_package(_item("surface", "surface_observation")),
        registry=InvestigationToolRegistry([RegisteredEvidenceTool(
            name="satellite", description="Complementary fixture",
            provider=provider,
            produces_source_groups=frozenset({"satellite_region", "satellite_scene"}),
        )]), enrichers=[], max_tool_calls=2,
    )

    async def exercise():
        return [await session.collect("satellite") for _ in range(2)]

    results = asyncio.run(exercise())
    assert [result["status"] for result in results] == ["FAILED", "SUCCEEDED"]
    assert results[0]["error_type"] == "IncompleteEvidence"
    assert results[1]["error_type"] is None
    assert provider.calls == 2
    assert {
        item.source_group for item in session.snapshot().items
    } >= {"satellite_region", "satellite_scene"}


def test_retry_cannot_overwrite_an_existing_fact():
    ledger = EvidenceLedger("ZBAA", AS_OF)
    original = _item("surface", "surface_observation", values={"temperature_c": 26})
    ledger.append(_package(original))
    assert ledger.append(_package(original), allow_identical=True) == []
    changed = original.model_copy(update={"values": {"temperature_c": 30}})
    with pytest.raises(ValueError, match="conflicting ledger evidence"):
        ledger.append(_package(_item("new", "radiation_cloud"), changed), allow_identical=True)
    assert ledger.raw_package().items == [original]


class DynamicFixtureInvestigator:
    async def investigate(self, session, previous_state):
        result = await session.collect("satellite")
        assert result["status"] == "SUCCEEDED"
        session.record_hypothesis(
            hypothesis_id="cloud-suppression",
            statement="Regional cloud suppresses heating.",
            status=HypothesisStatus.SUPPORTED,
            supporting_evidence_ids=["satellite-clot"],
            counter_evidence_ids=[],
        )
        return AnalysisProposal(
            path_tendency=PathTendency.COLD,
            heating_phase=HeatingPhase.STALLED,
            dominant_mechanism="CLOUD_RADIATION",
            predictability=Predictability.HIGH,
            supporting_evidence_ids=[
                "evidence-1",
                "satellite-clot",
                "satellite-swr",
                "satellite-scene",
            ],
            counter_evidence_ids=[],
            uncertainties=["Cloud clearance timing"],
            invalidation_conditions=["Sustained clearing"],
            next_watch_conditions=["Next METAR"],
            rationale="The dynamically collected satellite evidence supports cold.",
        )


def test_dynamic_service_persists_signal_and_learning_trace(tmp_path) -> None:
    initial_groups = (
        "surface_observation",
        "baseline_comparison",
        "solar_window",
        "observed_heating_status",
        "recovery_capacity",
    )
    initial = _package(
        *[
            _item(f"evidence-{index}", group)
            for index, group in enumerate(initial_groups, start=1)
        ]
    )
    registry = InvestigationToolRegistry(
        [
            RegisteredEvidenceTool(
                name="satellite",
                description="Satellite fixture",
                provider=FixedProvider(
                    _package(
                        _item(
                            "satellite-clot",
                            "radiation_cloud",
                            values={"product": "CLOT"},
                        ),
                        _item(
                            "satellite-swr",
                            "surface_radiation",
                            values={
                                "product": "SWR",
                                "qualifies_as_scalar_swr": True,
                            },
                        ),
                            _item(
                                "satellite-region",
                                "satellite_region",
                                values={"data_quality_status": "CURRENT"},
                            ),
                        _item(
                            "satellite-scene",
                            "satellite_scene",
                            values={"semantic_status": "SUCCEEDED"},
                        ),
                    )
                ),
            )
        ]
    )
    repository = SQLiteWeatherRepository(tmp_path / "weather.sqlite3")
    service = WeatherInvestigationService(
        initial_provider=FixedProvider(initial),
        registry=registry,
        enrichers=[],
        investigator=DynamicFixtureInvestigator(),
        repository=repository,
        investigation_repository=repository,
        max_tool_calls=2,
    )

    run = asyncio.run(service.run("ZBAA", AS_OF))
    saved_trace = repository.load_investigation(run.trace.investigation_id)

    assert run.signal.signal_eligible is True
    assert run.trace.completed_at is not None
    assert run.trace.final_evidence_ids
    assert run.trace.hypotheses[0].hypothesis_id == "cloud-suppression"
    assert saved_trace == run.trace
    assert repository.count_signals() == 1
    assert repository.count_investigations() == 1
