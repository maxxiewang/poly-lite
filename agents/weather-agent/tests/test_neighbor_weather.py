import asyncio
from datetime import datetime, timezone

import httpx

from weather_agent.aviation_weather import AviationWeatherClient
from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.neighbor_weather import (
    NeighborMetarEvidenceProvider,
    UpstreamSurfaceNetworkEnricher,
)
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc
AS_OF = datetime(2026, 8, 28, 16, 0, tzinfo=UTC)


def _metar(station: str, temperature: float, dewpoint: float, wind: int) -> dict:
    return {
        "icaoId": station,
        "obsTime": "2026-08-28T15:53:00Z",
        "receiptTime": "2026-08-28T15:55:00Z",
        "temp": temperature,
        "dewp": dewpoint,
        "wdir": wind,
        "wspd": 10,
        "rawOb": f"METAR {station} 281553Z {wind:03d}10KT 10SM CLR",
    }


def test_neighbor_provider_queries_configured_airports_without_settlement_role() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.params["ids"] == "KDFW,KRBD,KAFW,KADS,KHQZ,KTKI"
        return httpx.Response(
            200,
            json=[
                _metar("KDFW", 35, 21, 350),
                _metar("KRBD", 38, 18, 180),
                _metar("KAFW", 37, 18, 300),
                _metar("KADS", 38, 18, 110),
                _metar("KHQZ", 38, 18, 110),
                _metar("KTKI", 38, 18, 110),
            ],
        )

    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(handler), base_url="https://aviation.test"
    )
    provider = NeighborMetarEvidenceProvider(AviationWeatherClient(http_client))
    profile = StationProfileRepository().load("KDAL")

    package = asyncio.run(provider.collect("KDAL", AS_OF, profile))
    asyncio.run(http_client.aclose())

    assert len(package.items) == 6
    assert {item.values["station"] for item in package.items} == {
        "KDFW",
        "KRBD",
        "KAFW",
        "KADS",
        "KHQZ",
        "KTKI",
    }
    assert all(
        item.source_group == "neighbor_surface_observation"
        and item.values["settlement_observation"] is False
        for item in package.items
    )


def test_upstream_network_flags_cool_moist_wind_shift_to_northwest() -> None:
    profile = StationProfileRepository().load("KDAL")
    focus = EvidenceItem(
        evidence_id="focus",
        source="test",
        source_group="surface_observation",
        observed_at=datetime(2026, 8, 28, 15, 53, tzinfo=UTC),
        available_at=datetime(2026, 8, 28, 15, 54, tzinfo=UTC),
        summary="KDAL",
        values={
            "station": "KDAL",
            "temperature_c": 38,
            "dewpoint_c": 18,
            "wind_direction": 300,
            "wind_speed": 10,
        },
    )
    neighbors = []
    for station, temperature, dewpoint, wind in (
        ("KDFW", 35, 21, 350),
        ("KRBD", 38, 18, 180),
        ("KAFW", 37, 18, 300),
    ):
        neighbors.append(
            EvidenceItem(
                evidence_id=f"neighbor:{station}",
                source="test",
                source_group="neighbor_surface_observation",
                observed_at=datetime(2026, 8, 28, 15, 53, tzinfo=UTC),
                available_at=datetime(2026, 8, 28, 15, 55, tzinfo=UTC),
                summary=station,
                values={
                    "station": station,
                    "temperature_c": temperature,
                    "dewpoint_c": dewpoint,
                    "wind_direction": wind,
                    "wind_speed": 10,
                },
            )
        )
    package = EvidencePackage(
        station="KDAL", as_of=AS_OF, items=[focus, *neighbors]
    )

    item = UpstreamSurfaceNetworkEnricher().enrich(package, profile)[0]

    assert "KDFW" in item.values["upstream_stations"]
    assert item.values["boundary_risk"] == "ELEVATED"
    assert item.values["boundary_supporting_stations"] == ["KDFW"]
