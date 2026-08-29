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
from weather_agent.profiles import StationProfileRepository
from weather_agent.validation import missing_evidence_requirements, validate_proposal


UTC = timezone.utc


class FrozenEvidenceProvider:
    async def collect(self, station, as_of, profile):
        groups = (
            "surface_observation",
            "radiation_cloud",
            "surface_radiation",
            "satellite_region",
            "satellite_scene",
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
                    values=(
                        {"product": "CLOT"}
                        if index == 2
                        else {
                            "product": "SWR",
                            "qualifies_as_scalar_swr": True,
                        }
                        if index == 3
                        else {"semantic_status": "SUCCEEDED"}
                        if group == "satellite_scene"
                        else {}
                    ),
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
            supporting_evidence_ids=["evidence-1", "evidence-2", "evidence-5"],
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
    assert run.signal.policy_version == "zbaa-v4"
    assert saved == run.state
    assert repository.count_signals() == 1
    assert repository.list_evidence_snapshots("ZBAA") == [run.evidence]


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


def test_service_retries_unknown_evidence_once_on_same_snapshot(tmp_path) -> None:
    class RecoveringAnalyst(FixedAnalyst):
        calls = 0

        async def analyze(self, request, profile):
            self.calls += 1
            proposal = await super().analyze(request, profile)
            if self.calls == 1:
                return proposal.model_copy(
                    update={"supporting_evidence_ids": ["invented-first-attempt"]}
                )
            return proposal

    analyst = RecoveringAnalyst()
    repository = SQLiteWeatherRepository(tmp_path / "weather.sqlite3")
    service = WeatherAnalysisService(
        evidence_provider=FrozenEvidenceProvider(),
        analyst=analyst,
        repository=repository,
    )

    run = asyncio.run(
        service.run("ZBAA", datetime(2026, 8, 28, 5, 0, tzinfo=UTC))
    )

    assert analyst.calls == 2
    assert run.signal.signal_eligible is True
    assert repository.count_signals() == 1


def test_zbaa_requires_both_cloud_optical_thickness_and_shortwave() -> None:
    as_of = datetime(2026, 8, 28, 5, 0, tzinfo=UTC)
    profile = StationProfileRepository().load("ZBAA")
    required_groups = [
        "surface_observation",
        "satellite_region",
        "satellite_scene",
        "baseline_comparison",
        "solar_window",
        "observed_heating_status",
        "recovery_capacity",
    ]
    evidence = EvidencePackage(
        station="ZBAA",
        as_of=as_of,
        items=[
            *[
                EvidenceItem(
                    evidence_id=f"required-{index}",
                    source="fixture",
                    source_group=group,
                    observed_at=as_of,
                    available_at=as_of,
                    summary=f"Fixture {group}",
                    values=(
                        {"semantic_status": "SUCCEEDED"}
                        if group == "satellite_scene"
                        else {}
                    ),
                )
                for index, group in enumerate(required_groups, start=1)
            ],
            EvidenceItem(
                evidence_id="clot-only",
                source="fixture",
                source_group="radiation_cloud",
                observed_at=as_of,
                available_at=as_of,
                summary="CLOT exists but scalar SWR is absent.",
                values={"product": "CLOT"},
            ),
        ],
    )
    proposal = AnalysisProposal(
        path_tendency=PathTendency.COLD,
        heating_phase=HeatingPhase.STALLED,
        predictability=Predictability.HIGH,
        supporting_evidence_ids=["required-1", "clot-only"],
        rationale="Cloud evidence supports a cold path, but direct SWR is missing.",
    )

    signal = validate_proposal(proposal, evidence, profile)

    assert missing_evidence_requirements(evidence, profile) == [
        "surface_radiation:SWR"
    ]
    assert signal.signal_eligible is False


def test_zbaa_formal_signal_must_cite_successful_satellite_scene() -> None:
    as_of = datetime(2026, 8, 28, 5, 0, tzinfo=UTC)
    profile = StationProfileRepository().load("ZBAA")
    items = [
        EvidenceItem(
            evidence_id=f"required-{index}",
            source="fixture",
            source_group=group,
            observed_at=as_of,
            available_at=as_of,
            summary=f"Fixture {group}",
            values=(
                {"product": "CLOT"}
                if group == "radiation_cloud"
                else {"product": "SWR", "qualifies_as_scalar_swr": True}
                if group == "surface_radiation"
                else {"semantic_status": "SUCCEEDED"}
                if group == "satellite_scene"
                else {}
            ),
        )
        for index, group in enumerate(
            [*profile.minimum_evidence_groups, "surface_radiation"], start=1
        )
    ]
    evidence = EvidencePackage(station="ZBAA", as_of=as_of, items=items)
    proposal = AnalysisProposal(
        path_tendency=PathTendency.BASELINE,
        heating_phase=HeatingPhase.HEATING,
        predictability=Predictability.HIGH,
        supporting_evidence_ids=["required-1"],
        rationale="Surface observations alone do not complete visual review.",
    )

    signal = validate_proposal(proposal, evidence, profile)

    assert missing_evidence_requirements(evidence, profile) == []
    assert signal.signal_eligible is False

    scene_id = next(
        item.evidence_id for item in items if item.source_group == "satellite_scene"
    )
    cited_signal = validate_proposal(
        proposal.model_copy(
            update={"supporting_evidence_ids": ["required-1", scene_id]}
        ),
        evidence,
        profile,
    )
    assert cited_signal.signal_eligible is True


def test_kdal_requires_successful_satellite_and_radar_semantics_on_risk_days() -> None:
    as_of = datetime(2026, 8, 28, 18, 0, tzinfo=UTC)
    profile = StationProfileRepository().load("KDAL")
    items = [
        EvidenceItem(
            evidence_id=f"{group}-{index}",
            source="fixture",
            source_group=group,
            observed_at=as_of,
            available_at=as_of,
            summary=group,
                values=(
                    {"hazard_codes": ["CONVECTION"]}
                    if group == "forecast_context"
                    else {
                        "semantic_status": (
                            "SUCCEEDED" if group == "satellite_scene" else "FAILED"
                        )
                    }
                ),
        )
        for index, group in enumerate(profile.minimum_evidence_groups)
    ]
    evidence = EvidencePackage(station="KDAL", as_of=as_of, items=items)

    assert missing_evidence_requirements(evidence, profile) == [
        "radar_scene:semantic_success"
    ]


def test_validation_copies_deterministic_temperature_outlook_to_signal() -> None:
    as_of = datetime(2026, 8, 28, 18, 0, tzinfo=UTC)
    profile = StationProfileRepository().load("KDAL")
    items = [
        EvidenceItem(
            evidence_id=f"required-{index}",
            source="fixture",
            source_group=group,
            observed_at=as_of,
            available_at=as_of,
            summary=group,
            values=(
                {
                    "forecast_high_temperature_c": 37.0,
                    "forecast_high_temperature_lower_c": 36.0,
                    "forecast_high_temperature_upper_c": 38.0,
                    "sample_days": 42,
                    "outlook_version": "test-v1",
                }
                if group == "temperature_outlook"
                else {"semantic_status": "SUCCEEDED"}
                if group in {"satellite_scene", "radar_scene"}
                else {}
            ),
        )
        for index, group in enumerate(profile.minimum_evidence_groups)
    ]
    proposal = AnalysisProposal(
        path_tendency=PathTendency.BASELINE,
        heating_phase=HeatingPhase.HEATING,
        predictability=Predictability.HIGH,
        supporting_evidence_ids=["required-0"],
        rationale="Baseline warming continues.",
    )

    signal = validate_proposal(
        proposal, EvidencePackage(station="KDAL", as_of=as_of, items=items), profile
    )

    assert signal.signal_eligible is True
    assert signal.forecast_high_temperature_c == 37.0
    assert signal.forecast_high_temperature_lower_c == 36.0
    assert signal.forecast_high_temperature_upper_c == 38.0
    assert signal.temperature_outlook_sample_days == 42
