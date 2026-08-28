from datetime import date, datetime, timedelta, timezone

import pytest
from pydantic import ValidationError

from weather_agent.models import (
    EvidenceItem,
    EvidencePackage,
    HeatingPhase,
    PathTendency,
    Predictability,
    WeatherSignal,
    WeatherState,
)


UTC = timezone.utc


def test_evidence_package_accepts_supported_station_and_frozen_evidence() -> None:
    as_of = datetime(2026, 8, 28, 2, 0, tzinfo=UTC)
    item = EvidenceItem(
        evidence_id="metar-1",
        source="awc",
        source_group="surface_observation",
        observed_at=as_of - timedelta(minutes=10),
        available_at=as_of - timedelta(minutes=5),
        summary="ZBAA temperature is 28 C.",
        values={"temperature_c": 28},
    )

    package = EvidencePackage(station="ZBAA", as_of=as_of, items=[item])

    assert package.station == "ZBAA"
    assert package.items[0].values["temperature_c"] == 28


def test_evidence_package_rejects_lookahead() -> None:
    as_of = datetime(2026, 8, 28, 2, 0, tzinfo=UTC)
    future_item = EvidenceItem(
        evidence_id="future-metar",
        source="awc",
        source_group="surface_observation",
        observed_at=as_of,
        available_at=as_of + timedelta(minutes=5),
        summary="Report was not available at the decision time.",
    )

    with pytest.raises(ValidationError, match="not available at as_of"):
        EvidencePackage(station="ZHHH", as_of=as_of, items=[future_item])


def test_only_configured_airports_are_supported() -> None:
    assert WeatherState(station="LEMD", local_date=date(2026, 8, 28)).station == "LEMD"
    with pytest.raises(ValidationError, match="unsupported station"):
        WeatherState(station="ZSPD", local_date=date(2026, 8, 28))


def test_weather_signal_keeps_path_and_phase_separate() -> None:
    signal = WeatherSignal(
        station="ZBAA",
        as_of=datetime(2026, 8, 28, 5, 0, tzinfo=UTC),
        signal_eligible=True,
        policy_version="zbaa-v1",
        path_tendency=PathTendency.COLD,
        heating_phase=HeatingPhase.RECOVERING,
        dominant_mechanism="CLOUD_RADIATION",
        predictability=Predictability.HIGH,
        supporting_evidence_ids=["radiation-1", "metar-1"],
        rationale="Radiation recovered, but the accumulated deficit remains large.",
    )

    assert signal.path_tendency is PathTendency.COLD
    assert signal.heating_phase is HeatingPhase.RECOVERING
