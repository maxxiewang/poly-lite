import asyncio
from datetime import datetime, timezone

import httpx
import pytest

from weather_agent.himawari import JaxaHimawariClient, JaxaHimawariEvidenceProvider
from weather_agent.observation_store import SQLiteRawWeatherStore
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc


def test_jaxa_timeout_allows_bounded_connection_pool_queueing() -> None:
    client = JaxaHimawariClient(timeout_seconds=30.0, max_connections=2)

    timeout = client._timeout()

    assert timeout.connect == 5.0
    assert timeout.pool == 30.0


def test_point_series_retries_transient_supplier_failure() -> None:
    request_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal request_count
        request_count += 1
        if request_count == 1:
            return httpx.Response(503, headers={"Retry-After": "0"}, request=request)
        return httpx.Response(200, text="1787891400000,220.0\n", request=request)

    async def no_sleep(_: float) -> None:
        return None

    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(handler), base_url="https://jaxa.test"
    )
    client = JaxaHimawariClient(
        http_client, sleep=no_sleep, random_source=lambda: 0.0
    )
    series = asyncio.run(
        client.fetch_point_series(
            product="SWR",
            start=datetime(2026, 8, 28, 0, 0, tzinfo=UTC),
            end=datetime(2026, 8, 28, 1, 0, tzinfo=UTC),
            latitude=40.082,
            longitude=116.603,
        )
    )
    asyncio.run(http_client.aclose())

    assert request_count == 2
    assert series.retry_count == 1
    assert series.points[0].value == 220.0


def test_point_series_retries_html_maintenance_page() -> None:
    request_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal request_count
        request_count += 1
        if request_count == 1:
            return httpx.Response(
                200,
                headers={"Content-Type": "text/html"},
                text="<html>maintenance</html>",
                request=request,
            )
        return httpx.Response(200, text="1787891400000,12.5\n", request=request)

    async def no_sleep(_: float) -> None:
        return None

    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(handler), base_url="https://jaxa.test"
    )
    client = JaxaHimawariClient(
        http_client, sleep=no_sleep, random_source=lambda: 0.0
    )
    series = asyncio.run(
        client.fetch_point_series(
            product="CLOT",
            start=datetime(2026, 8, 28, 0, 0, tzinfo=UTC),
            end=datetime(2026, 8, 28, 1, 0, tzinfo=UTC),
            latitude=40.082,
            longitude=116.603,
        )
    )
    asyncio.run(http_client.aclose())

    assert request_count == 2
    assert series.retry_count == 1
    assert series.points[0].value == 12.5


def test_point_series_stops_after_bounded_attempts() -> None:
    request_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal request_count
        request_count += 1
        return httpx.Response(503, request=request)

    async def no_sleep(_: float) -> None:
        return None

    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(handler), base_url="https://jaxa.test"
    )
    client = JaxaHimawariClient(
        http_client,
        max_attempts=3,
        sleep=no_sleep,
        random_source=lambda: 0.0,
    )
    with pytest.raises(httpx.HTTPStatusError):
        asyncio.run(
            client.fetch_point_series(
                product="SWR",
                start=datetime(2026, 8, 28, 0, 0, tzinfo=UTC),
                end=datetime(2026, 8, 28, 1, 0, tzinfo=UTC),
                latitude=40.082,
                longitude=116.603,
            )
        )
    asyncio.run(http_client.aclose())

    assert request_count == 3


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
    provider = JaxaHimawariEvidenceProvider(
        client, store, maximum_data_age_minutes=120
    )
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
    assert swr.values["supplier_retry_count"] == 0
    assert swr.values["endpoint_contract"] == (
        "UNDOCUMENTED_P_TREE_CGI_BEST_EFFORT"
    )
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


def test_himawari_provider_does_not_publish_stale_clot_as_current() -> None:
    current_timestamp_ms = int(
        datetime(2026, 8, 28, 5, 10, tzinfo=UTC).timestamp() * 1000
    )
    stale_timestamp_ms = int(
        datetime(2026, 8, 28, 0, 0, tzinfo=UTC).timestamp() * 1000
    )

    def handler(request: httpx.Request) -> httpx.Response:
        product = request.url.params["prod"]
        if request.url.path.endswith("dataread_T10m_v1r2.py"):
            if product == "SWR":
                return httpx.Response(200, text=f"{current_timestamp_ms},450.0\n")
            return httpx.Response(200, text=f"{stale_timestamp_ms},12.5\n")
        assert product == "CLOT"
        return httpx.Response(200, text="nan\n")

    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(handler), base_url="https://jaxa.test"
    )
    provider = JaxaHimawariEvidenceProvider(
        JaxaHimawariClient(http_client), snapshot_fallback_lookback_minutes=60
    )
    package = asyncio.run(
        provider.collect(
            "ZBAA",
            datetime(2026, 8, 28, 5, 40, tzinfo=UTC),
            StationProfileRepository().load("ZBAA"),
        )
    )
    asyncio.run(http_client.aclose())

    assert [item.values["product"] for item in package.items] == ["SWR"]
    assert package.items[0].values["data_age_minutes"] == 30
    assert package.items[0].values["freshness"] == "CURRENT"


def test_himawari_provider_labels_supplier_lag_as_bounded_fallback() -> None:
    fallback_timestamp_ms = int(
        datetime(2026, 8, 28, 4, 50, tzinfo=UTC).timestamp() * 1000
    )

    def handler(request: httpx.Request) -> httpx.Response:
        product = request.url.params["prod"]
        value = 500.0 if product == "SWR" else 8.5
        return httpx.Response(200, text=f"{fallback_timestamp_ms},{value}\n")

    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(handler), base_url="https://jaxa.test"
    )
    provider = JaxaHimawariEvidenceProvider(JaxaHimawariClient(http_client))
    package = asyncio.run(
        provider.collect(
            "ZBAA",
            datetime(2026, 8, 28, 5, 45, tzinfo=UTC),
            StationProfileRepository().load("ZBAA"),
        )
    )
    asyncio.run(http_client.aclose())

    assert {item.values["freshness"] for item in package.items} == {"FALLBACK"}
    assert {item.values["data_quality_status"] for item in package.items} == {
        "USABLE_WITH_FALLBACK"
    }
    assert {item.values["data_age_minutes"] for item in package.items} == {55}
    assert {item.values["maximum_data_age_minutes"] for item in package.items} == {
        70
    }
