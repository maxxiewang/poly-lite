import asyncio
from datetime import datetime, timedelta, timezone

from weather_agent.evidence_pipeline import EnrichedEvidenceProvider
from weather_agent.metar_features import MetarHeatingFeatureEnricher
from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc


def _observation(
    at: datetime,
    temperature: int,
    weather: str = "",
    *,
    dewpoint: int | None = None,
    wind_direction: int = 180,
    clouds: list[dict] | None = None,
) -> EvidenceItem:
    return EvidenceItem(
        evidence_id=f"metar-{at.isoformat()}",
        source="fixture",
        source_group="surface_observation",
        observed_at=at,
        available_at=at + timedelta(minutes=5),
        summary=f"Temperature {temperature} C",
        values={
            "temperature_c": temperature,
            "dewpoint_c": dewpoint,
            "weather": weather,
            "clouds": (
                clouds if clouds is not None else [{"cover": "OVC", "base": 4000}]
            ),
            "wind_direction": wind_direction,
            "wind_speed": 3,
        },
    )


def test_metar_enricher_measures_slope_plateau_and_cloud_proxy() -> None:
    start = datetime(2026, 8, 28, 1, 0, tzinfo=UTC)
    observations = [
        _observation(start, 25),
        _observation(start + timedelta(minutes=30), 26),
        _observation(start + timedelta(minutes=60), 26),
        _observation(start + timedelta(minutes=90), 26, "-RA"),
    ]
    package = EvidencePackage(
        station="ZBAA",
        as_of=start + timedelta(hours=2),
        items=observations,
    )
    profile = StationProfileRepository().load("ZBAA")

    feature = MetarHeatingFeatureEnricher().enrich(package, profile)[0]

    assert feature.source_group == "heating_chain_features"
    assert feature.values["recent_temperature_slope_c_per_hour"] == 0.6
    assert feature.values["plateau_minutes"] == 60
    assert feature.values["latest_total_cloud_fraction_proxy"] == 1.0
    assert feature.values["latest_low_cloud_fraction_proxy"] == 1.0
    assert feature.values["latest_precipitation_reported"] is True


def test_lemd_features_capture_dry_air_wind_shift_and_elevated_cloud() -> None:
    start = datetime(2026, 8, 28, 10, 0, tzinfo=UTC)
    observations = [
        _observation(
            start,
            27,
            dewpoint=11,
            wind_direction=350,
            clouds=[{"cover": "FEW", "base": 4000}],
        ),
        _observation(
            start + timedelta(minutes=60),
            30,
            dewpoint=8,
            wind_direction=70,
            clouds=[{"cover": "BKN", "base": 12000}],
        ),
    ]
    package = EvidencePackage(
        station="LEMD",
        as_of=start + timedelta(minutes=70),
        items=observations,
    )

    feature = MetarHeatingFeatureEnricher().enrich(
        package, StationProfileRepository().load("LEMD")
    )[0]

    assert feature.values["latest_dewpoint_depression_c"] == 22
    assert feature.values["recent_dewpoint_change_c"] == -3
    assert feature.values["recent_wind_direction_change_degrees"] == 80
    assert feature.values["latest_elevated_cloud_fraction_proxy"] == 0.75
    assert feature.values["recent_elevated_cloud_fraction_change"] == 0.75


def test_empty_or_nsc_cloud_report_remains_unknown_instead_of_clear() -> None:
    start = datetime(2026, 8, 29, 13, 0, tzinfo=UTC)
    observations = [
        _observation(start, 29, clouds=[]),
        _observation(
            start + timedelta(hours=1),
            31,
            clouds=[{"cover": "NSC", "base": None}],
        ),
    ]
    package = EvidencePackage(
        station="SBGR",
        as_of=start + timedelta(hours=1, minutes=5),
        items=observations,
    )

    feature = MetarHeatingFeatureEnricher().enrich(
        package, StationProfileRepository().load("SBGR")
    )[0]

    assert feature.values["latest_total_cloud_fraction_proxy"] is None
    assert feature.values["latest_low_cloud_fraction_proxy"] is None
    assert feature.values["latest_elevated_cloud_fraction_proxy"] is None
    assert feature.values["recent_total_cloud_fraction_change"] is None
    assert "cloud proxy unknown" in feature.summary


def test_pipeline_appends_deterministic_features() -> None:
    start = datetime(2026, 8, 28, 1, 0, tzinfo=UTC)
    package = EvidencePackage(
        station="ZHHH",
        as_of=start + timedelta(hours=1),
        items=[
            _observation(start, 28),
            _observation(start + timedelta(minutes=30), 29),
        ],
    )

    class FrozenProvider:
        async def collect(self, station, as_of, profile):
            return package

    profile = StationProfileRepository().load("ZHHH")
    provider = EnrichedEvidenceProvider(
        FrozenProvider(), [MetarHeatingFeatureEnricher()]
    )

    enriched = asyncio.run(provider.collect("ZHHH", package.as_of, profile))

    assert len(enriched.items) == 3
    assert enriched.items[-1].source_group == "heating_chain_features"
