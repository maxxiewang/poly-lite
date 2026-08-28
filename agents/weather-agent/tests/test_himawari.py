import asyncio
from datetime import datetime, timezone

import httpx

from weather_agent.himawari import JaxaHimawariClient, JaxaHimawariEvidenceProvider
from weather_agent.observation_store import SQLiteRawWeatherStore
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc


def test_himawari_provider_parses_filters_and_archives_point_series(tmp_path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        product = request.url.params["prod"]
        if product == "SWR":
            body = "\n".join(
                [
                    "1787891400000,100.0",
                    "1787892000000,nan",
                    "1787892600000,220.0",
                ]
            )
        else:
            body = "\n".join(
                [
                    "1787891400000,-327.660",
                    "1787892000000,12.5",
                    "1787892600000,18.0",
                ]
            )
        return httpx.Response(200, text=body)

    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(handler), base_url="https://jaxa.test"
    )
    client = JaxaHimawariClient(
        http_client,
        clock=lambda: datetime(2026, 8, 28, 5, 35, tzinfo=UTC),
    )
    store = SQLiteRawWeatherStore(tmp_path / "himawari.sqlite3")
    provider = JaxaHimawariEvidenceProvider(client, store)
    profile = StationProfileRepository().load("ZBAA")
    as_of = datetime(2026, 8, 28, 5, 45, tzinfo=UTC)

    package = asyncio.run(provider.collect("ZBAA", as_of, profile))
    asyncio.run(http_client.aclose())

    assert len(package.items) == 2
    assert {item.values["product"] for item in package.items} == {"SWR", "CLOT"}
    assert {item.source_group for item in package.items} == {
        "radiation_cloud",
        "surface_radiation",
    }
    assert all(item.available_at <= as_of for item in package.items)
    swr = next(item for item in package.items if item.values["product"] == "SWR")
    assert swr.values["latest_value"] == 220.0
    assert swr.values["valid_point_count"] == 2
    assert swr.values["qualifies_as_scalar_swr"] is False
    assert store.count("ZBAA") == 2


def test_himawari_provider_falls_back_to_official_point_pick_for_swr() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        product = request.url.params["prod"]
        if request.url.path.endswith("dataread_T10m_v1r2.py"):
            if product == "SWR":
                return httpx.Response(200, text="1787891400000,nan\n")
            return httpx.Response(200, text="1787891400000,12.5\n")
        assert request.url.path.endswith("pickData_T10m_v2r1.py")
        minute = int(request.url.params["sdate"][-2:])
        return httpx.Response(200, text=f"{200 + minute:.1f}\n")

    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(handler), base_url="https://jaxa.test"
    )
    client = JaxaHimawariClient(
        http_client,
        clock=lambda: datetime(2026, 8, 28, 5, 35, tzinfo=UTC),
    )
    provider = JaxaHimawariEvidenceProvider(
        client,
        snapshot_fallback_lookback_minutes=60,
    )
    profile = StationProfileRepository().load("ZBAA")
    as_of = datetime(2026, 8, 28, 5, 40, tzinfo=UTC)

    package = asyncio.run(provider.collect("ZBAA", as_of, profile))
    asyncio.run(http_client.aclose())
    swr = next(item for item in package.items if item.source_group == "surface_radiation")

    assert swr.values["retrieval_method"] == "snapshot_point_pick_fallback"
    assert swr.values["quality_status"] == "USABLE"
    assert swr.values["qualifies_as_scalar_swr"] is True
    assert swr.values["unit"] == "W/m^2"
    assert swr.values["valid_point_count"] == 7
