import asyncio
from datetime import datetime, timedelta, timezone

from weather_agent.evidence_pipeline import EnrichedEvidenceProvider
from weather_agent.metar_features import MetarHeatingFeatureEnricher
from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc


def _observation(at: datetime, temperature: int, weather: str = "") -> EvidenceItem:
    return EvidenceItem(
        evidence_id=f"metar-{at.isoformat()}",
        source="fixture",
        source_group="surface_observation",
        observed_at=at,
        available_at=at + timedelta(minutes=5),
        summary=f"Temperature {temperature} C",
        values={
            "temperature_c": temperature,
            "weather": weather,
            "clouds": [{"cover": "OVC", "base": 4000}],
            "wind_direction": 180,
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
