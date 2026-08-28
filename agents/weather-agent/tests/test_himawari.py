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
    assert all(item.source_group == "radiation_cloud" for item in package.items)
    assert all(item.available_at <= as_of for item in package.items)
    swr = next(item for item in package.items if item.values["product"] == "SWR")
    assert swr.values["latest_value"] == 220.0
    assert swr.values["valid_point_count"] == 2
    assert store.count("ZBAA") == 2
