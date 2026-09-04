import asyncio
from datetime import date

import httpx

from weather_agent.polymarket_market import (
    PolymarketMarketStore,
    PolymarketWeatherMarketClient,
    _resolution_station,
    build_weather_event_slug,
    parse_temperature_bucket,
)


def test_weather_event_slug_uses_city_and_local_calendar_date() -> None:
    assert build_weather_event_slug("Dallas", date(2026, 8, 28)) == (
        "highest-temperature-in-dallas-on-august-28-2026"
    )
    assert build_weather_event_slug("Hong Kong", date(2026, 12, 3)) == (
        "highest-temperature-in-hong-kong-on-december-3-2026"
    )
    assert build_weather_event_slug("Buenos Aires", date(2026, 9, 4)) == (
        "highest-temperature-in-buenos-aires-on-september-4-2026"
    )


def test_temperature_bucket_parser_handles_ranges_and_open_ends() -> None:
    ranged = parse_temperature_bucket("100-101°F")
    below = parse_temperature_bucket("91°F or below")
    above = parse_temperature_bucket("110°F or higher")

    assert (ranged.lower_inclusive, ranged.upper_inclusive, ranged.unit) == (
        100,
        101,
        "F",
    )
    assert below.lower_inclusive is None
    assert below.upper_inclusive == 91
    assert above.lower_inclusive == 110
    assert above.upper_inclusive is None


def test_resolution_station_supports_weather_underground_airport_paths() -> None:
    assert _resolution_station(
        "https://www.wunderground.com/history/daily/za/matroosfontein/FACT"
    ) == "FACT"


def test_resolution_station_supports_noaa_saez_query() -> None:
    assert _resolution_station(
        "https://www.weather.gov/wrh/timeseries?site=saez"
    ) == "SAEZ"


def test_client_discovers_event_reads_books_and_archives_snapshot(tmp_path) -> None:
    attempts = {"yes-100": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "gamma.test":
            assert request.url.params["slug"] == (
                "highest-temperature-in-dallas-on-august-28-2026"
            )
            return httpx.Response(
                200,
                json=[
                    {
                        "id": "event-1",
                        "title": "Highest temperature in Dallas on August 28?",
                        "description": (
                            "NOAA KDAL whole-degree settlement: "
                            "https://www.weather.gov/wrh/timeseries?site=kdal."
                        ),
                        "markets": [
                            {
                                "id": "market-100",
                                "conditionId": "condition-100",
                                "question": "Will the highest temperature be 100-101°F?",
                                "groupItemTitle": "100-101°F",
                                "slug": "dallas-100-101",
                                "outcomes": '["Yes","No"]',
                                "outcomePrices": '["0.65","0.35"]',
                                "clobTokenIds": '["yes-100","no-100"]',
                                "volumeNum": 3200,
                                "liquidityNum": 700,
                                "active": True,
                                "closed": False,
                                "archived": False,
                                "acceptingOrders": True,
                                "updatedAt": "2026-08-28T14:00:00Z",
                            }
                        ],
                    }
                ],
            )
        if request.url.host == "market.test":
            assert request.url.path == "/clob-markets/condition-100"
            return httpx.Response(200, json={"fd": {"r": 0.05, "e": 1, "to": True}})
        token_id = request.url.params["token_id"]
        if token_id == "yes-100":
            attempts[token_id] += 1
            if attempts[token_id] == 1:
                raise httpx.ConnectTimeout("transient CLOB timeout", request=request)
            return httpx.Response(
                200,
                json={
                    "bids": [{"price": "0.64", "size": "120"}],
                    "asks": [
                        {"price": "0.70", "size": "20"},
                        {"price": "0.66", "size": "80"},
                    ],
                    "tick_size": "0.01",
                    "min_order_size": "5",
                },
            )
        assert token_id == "no-100"
        return httpx.Response(
            200,
            json={
                "bids": [{"price": "0.36", "size": "70"}],
                "asks": [{"price": "0.38", "size": "55"}],
                "tick_size": "0.01",
                "min_order_size": "5",
            },
        )

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            return await PolymarketWeatherMarketClient(
                http,
                gamma_events_url="https://gamma.test/events",
                clob_book_url="https://clob.test/book",
                clob_market_url="https://market.test/clob-markets",
            ).capture(
                station="KDAL",
                city_name="Dallas",
                local_date=date(2026, 8, 28),
            )

    snapshot = asyncio.run(run())
    quote = snapshot.quotes[0]

    assert snapshot.station == "KDAL"
    assert snapshot.resolution_station == "KDAL"
    assert snapshot.resolution_source.endswith("site=kdal")
    assert snapshot.event_description == (
        "NOAA KDAL whole-degree settlement: "
        "https://www.weather.gov/wrh/timeseries?site=kdal."
    )
    assert quote.gamma_yes_probability == 0.65
    assert quote.yes_token_id == "yes-100"
    assert quote.no_token_id == "no-100"
    assert quote.yes_book.best_bid == 0.64
    assert quote.yes_book.best_ask == 0.66
    assert quote.yes_book.best_ask_size == 80
    assert quote.no_book.best_ask == 0.38
    assert quote.yes_book.spread == 0.02
    assert quote.taker_fee_rate == 0.05
    assert attempts["yes-100"] == 2

    store = PolymarketMarketStore(tmp_path / "market.sqlite3")
    snapshot_id = store.save(snapshot)
    restored = store.latest("KDAL", date(2026, 8, 28))

    assert snapshot_id > 0
    assert store.count("KDAL") == 1
    assert restored == snapshot
