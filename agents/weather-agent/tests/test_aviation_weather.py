import asyncio
from datetime import datetime, timezone

import httpx
import pytest

from weather_agent.aviation_weather import (
    AviationWeatherClient,
    AviationWeatherEvidenceProvider,
    normalize_metar,
    normalize_taf,
)
from weather_agent.observation_store import SQLiteRawWeatherStore
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc
AS_OF = datetime(2026, 8, 28, 6, 0, tzinfo=UTC)


def _metar(report_time: str, receipt_time: str, temperature: int) -> dict:
    return {
        "icaoId": "ZBAA",
        "reportTime": report_time,
        "receiptTime": receipt_time,
        "temp": temperature,
        "dewp": 18,
        "wdir": 180,
        "wspd": 3,
        "visib": "6+",
        "altim": 1012,
        "wxString": "-RA",
        "clouds": [{"cover": "OVC", "base": 4000}],
        "rawOb": f"METAR ZBAA 280530Z 18003MPS 9999 -RA OVC040 {temperature}/18 Q1012",
    }


def _taf() -> dict:
    return {
        "icaoId": "ZBAA",
        "issueTime": "2026-08-28T03:09:00Z",
        "dbPopTime": "2026-08-28T03:10:00Z",
        "validTimeFrom": 1787896800,
        "validTimeTo": 1788004800,
        "rawTAF": "TAF ZBAA 280309Z 2806/2912 18003MPS 3500 BR NSC",
        "fcsts": [{"timeFrom": 1787896800, "wxString": "BR"}],
    }


def test_provider_fetches_normalizes_freezes_and_archives(tmp_path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/metar"):
            assert request.url.params["ids"] == "ZBAA"
            return httpx.Response(
                200,
                json=[
                    _metar(
                        "2026-08-28T05:30:00Z", "2026-08-28T05:35:00Z", 20
                    ),
                    _metar(
                        "2026-08-28T05:50:00Z", "2026-08-28T06:10:00Z", 21
                    ),
                ],
            )
        if request.url.path.endswith("/taf"):
            return httpx.Response(200, json=[_taf()])
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    http_client = httpx.AsyncClient(
        transport=transport, base_url="https://aviationweather.test"
    )
    raw_store = SQLiteRawWeatherStore(tmp_path / "raw.sqlite3")
    client = AviationWeatherClient(
        http_client,
        clock=lambda: datetime(2026, 8, 28, 6, 1, tzinfo=UTC),
    )
    provider = AviationWeatherEvidenceProvider(client, raw_store)
    profile = StationProfileRepository().load("ZBAA")

    package = asyncio.run(provider.collect("ZBAA", AS_OF, profile))
    asyncio.run(http_client.aclose())

    assert len(package.items) == 2
    assert {item.source_group for item in package.items} == {
        "surface_observation",
        "forecast_context",
    }
    metar = next(
        item for item in package.items if item.source_group == "surface_observation"
    )
    assert metar.values["temperature_c"] == 20
    assert metar.values["raw_report"].startswith("METAR ZBAA")
    assert all(item.available_at <= AS_OF for item in package.items)
    assert raw_store.count("ZBAA") == 3


def test_client_rejects_non_array_responses() -> None:
    transport = httpx.MockTransport(
        lambda request: httpx.Response(200, json={"unexpected": "object"})
    )
    http_client = httpx.AsyncClient(
        transport=transport, base_url="https://aviationweather.test"
    )
    client = AviationWeatherClient(http_client)

    try:
        asyncio.run(client.fetch_metars("ZBAA"))
    except ValueError as error:
        assert "JSON array" in str(error)
    else:
        raise AssertionError("non-array upstream response should fail")
    finally:
        asyncio.run(http_client.aclose())


def test_historical_metar_fetch_batches_and_deduplicates() -> None:
    requests: list[httpx.Request] = []
    duplicate = _metar(
        "2026-08-28T05:30:00Z", "2026-08-28T05:35:00Z", 20
    )

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200, json=[duplicate], request=request)

    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(handler),
        base_url="https://aviationweather.test",
    )
    client = AviationWeatherClient(
        http_client,
        clock=lambda: datetime(2026, 8, 30, 0, 0, tzinfo=UTC),
    )
    records = asyncio.run(
        client.fetch_metar_history(
            "ZBAA",
            start_at=datetime(2026, 8, 20, 0, 0, tzinfo=UTC),
            end_at=datetime(2026, 8, 30, 0, 0, tzinfo=UTC),
            chunk_hours=72,
        )
    )
    asyncio.run(http_client.aclose())

    assert len(requests) == 4
    assert requests[0].url.params["hours"] == "72"
    assert requests[0].url.params["date"] == "2026-08-30T00:00:00Z"
    assert len(records.records) == 1


def test_historical_taf_fetch_uses_issue_time_and_explicit_date() -> None:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200, json=[_taf()], request=request)

    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(handler),
        base_url="https://aviationweather.test",
    )
    client = AviationWeatherClient(http_client)
    records = asyncio.run(
        client.fetch_tafs_at(
            "ZBAA", at=datetime(2026, 8, 28, 2, 15, tzinfo=UTC)
        )
    )
    asyncio.run(http_client.aclose())

    assert len(records.records) == 1
    assert requests[0].url.params["time"] == "issue"
    assert requests[0].url.params["date"] == "2026-08-28T02:15:00Z"


def test_client_treats_no_content_as_empty_records() -> None:
    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(lambda request: httpx.Response(204, request=request)),
        base_url="https://aviationweather.test",
    )
    client = AviationWeatherClient(http_client)

    records = asyncio.run(client.fetch_metars("ZBAA"))
    asyncio.run(http_client.aclose())

    assert records.records == []


@pytest.mark.parametrize("failure", ["503", "timeout", "html"])
def test_client_retries_transient_awc_failures(failure: str) -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            if failure == "503":
                return httpx.Response(
                    503, headers={"Retry-After": "0"}, request=request
                )
            if failure == "timeout":
                raise httpx.ReadTimeout("temporary AWC timeout", request=request)
            return httpx.Response(
                200,
                headers={"Content-Type": "text/html"},
                text="<html>maintenance</html>",
                request=request,
            )
        return httpx.Response(200, json=[_metar(
            "2026-08-28T05:30:00Z", "2026-08-28T05:35:00Z", 20
        )], request=request)

    async def no_sleep(_: float) -> None:
        return None

    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(handler),
        base_url="https://aviationweather.test",
    )
    client = AviationWeatherClient(
        http_client, sleep=no_sleep, random_source=lambda: 0.0
    )

    records = asyncio.run(client.fetch_metars("ZBAA"))
    asyncio.run(http_client.aclose())

    assert calls == 2
    assert len(records.records) == 1


def test_client_uses_longer_bounded_backoff_for_repeated_429() -> None:
    calls = 0
    delays: list[float] = []

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls < 5:
            return httpx.Response(429, request=request)
        return httpx.Response(
            200,
            json=[_metar("2026-08-28T05:30:00Z", "2026-08-28T05:35:00Z", 20)],
            request=request,
        )

    async def record_sleep(delay: float) -> None:
        delays.append(delay)

    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(handler),
        base_url="https://aviationweather.test",
    )
    client = AviationWeatherClient(
        http_client,
        sleep=record_sleep,
        random_source=lambda: 1.0,
    )

    records = asyncio.run(client.fetch_metars("ZBAA"))
    asyncio.run(http_client.aclose())

    assert calls == 5
    assert delays == [2.0, 4.0, 8.0, 16.0]
    assert len(records.records) == 1


def test_metar_prefers_exact_obs_time_over_rounded_report_time() -> None:
    item = normalize_metar(
        {
            "icaoId": "KDAL",
            "reportTime": "2026-08-28T13:00:00Z",
            "obsTime": 1787921580,
            "receiptTime": "2026-08-28T12:56:28Z",
            "temp": 28,
            "rawOb": "METAR KDAL 281253Z 12003KT 10SM CLR 28/21 A3005",
        },
        datetime(2026, 8, 28, 13, 1, tzinfo=UTC),
    )

    assert item.observed_at == datetime(2026, 8, 28, 12, 53, tzinfo=UTC)
    assert item.available_at == datetime(2026, 8, 28, 12, 56, 28, tzinfo=UTC)


def test_metar_clamps_inconsistent_early_receipt_to_observation_time() -> None:
    item = normalize_metar(
        {
            "icaoId": "KADS",
            "obsTime": "2026-08-28T15:47:00Z",
            "receiptTime": "2026-08-28T15:40:55Z",
            "temp": 32,
            "rawOb": "METAR KADS 281547Z 10004KT 10SM SKC 32/20 A3008",
        },
        datetime(2026, 8, 28, 16, 0, tzinfo=UTC),
    )

    assert item.available_at == datetime(2026, 8, 28, 15, 47, tzinfo=UTC)
    assert item.values["source_receipt_at"] == "2026-08-28T15:40:55+00:00"
    assert item.values["availability_adjusted_to_observation"] is True


def test_taf_periods_expose_mechanism_hazards() -> None:
    record = _taf()
    record["fcsts"] = [
        {
            "timeFrom": 1787929200,
            "timeTo": 1787940000,
            "fcstChange": "TEMPO",
            "probability": 30,
            "wdir": 180,
            "wspd": 12,
            "wgst": 24,
            "wxString": "TSRA",
            "clouds": [{"cover": "BKN", "base": 3000, "type": "CB"}],
        }
    ]

    item = normalize_taf(
        record, datetime(2026, 8, 28, 6, 1, tzinfo=UTC)
    )

    period = item.values["forecast_periods"][0]
    assert set(period["hazard_codes"]) == {
        "CONVECTION",
        "PRECIPITATION",
        "HEATING_LIMITING_CLOUD",
        "STRONG_WIND",
        "CHANGE_WINDOW",
    }
    assert item.values["hazard_codes"] == sorted(period["hazard_codes"])


def test_taf_extracts_report_type_and_tx_groups() -> None:
    record = _taf()
    record["rawTAF"] = (
        "TAF AMD ZBAA 280309Z 2806/2912 18003MPS 9999 NSC "
        "TX35/2807Z TX33/2907Z"
    )

    item = normalize_taf(
        record, datetime(2026, 8, 28, 6, 1, tzinfo=UTC)
    )

    assert item.values["report_type"] == "AMD"
    assert item.values["temperature_highs"] == [
        {"temperature_c": 35.0, "valid_at": "2026-08-28T07:00:00+00:00"},
        {"temperature_c": 33.0, "valid_at": "2026-08-29T07:00:00+00:00"},
    ]
