import asyncio
from datetime import datetime, timezone

from weather_agent.models import (
    AnalysisProposal,
    EvidenceItem,
    EvidencePackage,
    HeatingPhase,
    PathTendency,
    Predictability,
)
from weather_agent.repository import SQLiteWeatherRepository
from weather_agent.service import WeatherAnalysisService


UTC = timezone.utc


class FrozenEvidenceProvider:
    async def collect(self, station, as_of, profile):
        groups = (
            "surface_observation",
            "radiation_cloud",
            "baseline_comparison",
            "solar_window",
            "observed_heating_status",
            "recovery_capacity",
        )
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[
                EvidenceItem(
                    evidence_id=f"evidence-{index}",
                    source="fixture",
                    source_group=group,
                    observed_at=as_of,
                    available_at=as_of,
                    summary=f"Frozen {group} fact.",
                )
                for index, group in enumerate(groups, start=1)
            ],
        )


class FixedAnalyst:
    async def analyze(self, request, profile):
        return AnalysisProposal(
            path_tendency=PathTendency.COLD,
            heating_phase=HeatingPhase.RECOVERING,
            dominant_mechanism="CLOUD_RADIATION",
            predictability=Predictability.HIGH,
            supporting_evidence_ids=["evidence-1", "evidence-2"],
            counter_evidence_ids=["evidence-3"],
            uncertainties=["Cloud clearance durability"],
            invalidation_conditions=["Sustained above-baseline radiation"],
            rationale="Heating resumed, but the accumulated deficit remains.",
        )


def test_service_validates_and_persists_the_run(tmp_path) -> None:
    repository = SQLiteWeatherRepository(tmp_path / "weather.sqlite3")
    service = WeatherAnalysisService(
        evidence_provider=FrozenEvidenceProvider(),
        analyst=FixedAnalyst(),
        repository=repository,
    )
    as_of = datetime(2026, 8, 28, 5, 0, tzinfo=UTC)

    run = asyncio.run(service.run("ZBAA", as_of))
    saved = repository.load_state("ZBAA", run.state.local_date)

    assert run.signal.signal_eligible is True
    assert run.signal.policy_version == "zbaa-v1"
    assert saved == run.state
    assert repository.count_signals() == 1


def test_service_rejects_evidence_ids_invented_by_the_analyst(tmp_path) -> None:
    class InventingAnalyst(FixedAnalyst):
        async def analyze(self, request, profile):
            proposal = await super().analyze(request, profile)
            return proposal.model_copy(
                update={"supporting_evidence_ids": ["not-in-snapshot"]}
            )

    repository = SQLiteWeatherRepository(tmp_path / "weather.sqlite3")
    service = WeatherAnalysisService(
        evidence_provider=FrozenEvidenceProvider(),
        analyst=InventingAnalyst(),
        repository=repository,
    )

    try:
        asyncio.run(service.run("ZHHH", datetime(2026, 8, 28, 5, 0, tzinfo=UTC)))
    except ValueError as error:
        assert "unknown evidence" in str(error)
    else:
        raise AssertionError("invented evidence id should have been rejected")

    assert repository.count_signals() == 0
