from datetime import datetime, timezone

from weather_agent.models import EvidencePackage
from weather_agent.prediction import SolarHeatingWindowEnricher
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc


def test_solar_window_shrinks_during_the_afternoon() -> None:
    profile = StationProfileRepository().load("ZBAA")
    morning = EvidencePackage(
        station="ZBAA",
        as_of=datetime(2026, 8, 28, 1, 0, tzinfo=UTC),
    )
    afternoon = EvidencePackage(
        station="ZBAA",
        as_of=datetime(2026, 8, 28, 6, 0, tzinfo=UTC),
    )
    enricher = SolarHeatingWindowEnricher()

    morning_values = enricher.enrich(morning, profile)[0].values
    afternoon_values = enricher.enrich(afternoon, profile)[0].values

    assert morning_values["solar_noon_passed"] is False
    assert afternoon_values["solar_noon_passed"] is True
    assert (
        morning_values["remaining_solar_elevation_ge_30_minutes"]
        > afternoon_values["remaining_solar_elevation_ge_30_minutes"]
    )
    assert (
        morning_values["remaining_solar_elevation_ge_10_minutes"]
        > afternoon_values["remaining_solar_elevation_ge_10_minutes"]
    )


def test_solar_window_is_available_without_historical_data() -> None:
    profile = StationProfileRepository().load("LEMD")
    package = EvidencePackage(
        station="LEMD",
        as_of=datetime(2026, 8, 28, 11, 0, tzinfo=UTC),
    )

    evidence = SolarHeatingWindowEnricher().enrich(package, profile)[0]

    assert evidence.source_group == "solar_window"
    assert evidence.values["remaining_solar_elevation_ge_10_minutes"] >= 0
    assert evidence.values["minutes_to_expected_temperature_peak"] is not None
