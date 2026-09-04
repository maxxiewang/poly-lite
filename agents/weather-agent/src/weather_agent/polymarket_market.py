"""Read-only Polymarket weather-market discovery and executable quotes."""

from __future__ import annotations

import asyncio
import json
import re
import sqlite3
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
from pydantic import BaseModel, ConfigDict, Field


GAMMA_EVENTS_URL = "https://gamma-api.polymarket.com/events"
CLOB_BOOK_URL = "https://clob.polymarket.com/book"
CLOB_MARKET_URL = "https://clob.polymarket.com/clob-markets"


class TemperatureBucket(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str
    unit: str | None = None
    lower_inclusive: float | None = None
    upper_inclusive: float | None = None


class OrderBookLevel(BaseModel):
    model_config = ConfigDict(extra="forbid")

    price: float = Field(gt=0, lt=1)
    size: float = Field(gt=0)


class OrderBookSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token_id: str
    best_bid: float | None = None
    best_bid_size: float | None = None
    best_ask: float | None = None
    best_ask_size: float | None = None
    spread: float | None = None
    tick_size: float | None = None
    min_order_size: float | None = None


class WeatherMarketQuote(BaseModel):
    model_config = ConfigDict(extra="forbid")

    market_id: str
    condition_id: str | None = None
    question: str
    slug: str
    bucket: TemperatureBucket
    yes_token_id: str
    no_token_id: str
    gamma_yes_probability: float | None = None
    gamma_no_probability: float | None = None
    yes_book: OrderBookSnapshot
    no_book: OrderBookSnapshot
    taker_fee_rate: float | None = Field(default=None, ge=0)
    volume: float | None = None
    liquidity: float | None = None
    accepting_orders: bool
    updated_at: datetime | None = None


class WeatherMarketSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station: str
    city_name: str
    local_date: date
    event_id: str
    event_slug: str
    event_title: str
    event_url: str
    event_description: str | None = None
    resolution_source: str | None = None
    resolution_station: str | None = None
    captured_at: datetime
    quotes: list[WeatherMarketQuote]


class PolymarketWeatherMarketClient:
    """Public Gamma + CLOB adapter; no wallet or trading credentials required."""

    def __init__(
        self,
        http_client: httpx.AsyncClient | None = None,
        *,
        gamma_events_url: str = GAMMA_EVENTS_URL,
        clob_book_url: str = CLOB_BOOK_URL,
        clob_market_url: str = CLOB_MARKET_URL,
        timeout_seconds: float = 15.0,
        max_retries: int = 2,
        max_concurrency: int = 5,
    ) -> None:
        if max_retries < 0:
            raise ValueError("max_retries must be non-negative")
        if max_concurrency < 1:
            raise ValueError("max_concurrency must be positive")
        self._http_client = http_client
        self.gamma_events_url = gamma_events_url
        self.clob_book_url = clob_book_url
        self.clob_market_url = clob_market_url
        self.timeout_seconds = timeout_seconds
        self.max_retries = max_retries
        self.max_concurrency = max_concurrency

    async def capture(
        self, *, station: str, city_name: str, local_date: date
    ) -> WeatherMarketSnapshot:
        slug = build_weather_event_slug(city_name, local_date)
        if self._http_client is not None:
            return await self._capture(self._http_client, station, city_name, local_date, slug)
        async with httpx.AsyncClient(
            timeout=self.timeout_seconds,
            follow_redirects=True,
            headers={"User-Agent": "weather-agent/polymarket-readonly-v1"},
        ) as client:
            return await self._capture(client, station, city_name, local_date, slug)

    async def _capture(self, client, station, city_name, local_date, slug):
        response = await self._get(
            client,
            self.gamma_events_url,
            params={"slug": slug},
            headers={"Accept": "application/json"},
        )
        response.raise_for_status()
        events = response.json()
        if not isinstance(events, list) or not events:
            raise LookupError(f"Polymarket weather event not found: {slug}")
        event = events[0]
        candidates = [
            market
            for market in event.get("markets", [])
            if market.get("active") is True
            and market.get("closed") is not True
            and market.get("archived") is not True
        ]
        parsed = [self._parse_market_identity(market) for market in candidates]
        identities = [identity for identity in parsed if identity is not None]
        semaphore = asyncio.Semaphore(self.max_concurrency)
        books = await asyncio.gather(
            *(
                self._limited(semaphore, self._fetch_book, client, token_id)
                for identity in identities
                for token_id in (identity["yes_token_id"], identity["no_token_id"])
            )
        )
        fee_rates = await asyncio.gather(
            *(
                self._limited(
                    semaphore,
                    self._fetch_fee_rate,
                    client,
                    identity["condition_id"],
                )
                for identity in identities
            )
        )
        quotes = []
        for index, identity in enumerate(identities):
            market = identity.pop("market")
            probabilities = _json_array(market.get("outcomePrices"))
            quotes.append(
                WeatherMarketQuote(
                    **identity,
                    gamma_yes_probability=_number_at(probabilities, 0),
                    gamma_no_probability=_number_at(probabilities, 1),
                    yes_book=books[index * 2],
                    no_book=books[index * 2 + 1],
                    taker_fee_rate=fee_rates[index],
                    volume=_number(market.get("volumeNum") or market.get("volume")),
                    liquidity=_number(
                        market.get("liquidityNum") or market.get("liquidity")
                    ),
                    accepting_orders=bool(market.get("acceptingOrders")),
                    updated_at=_datetime(market.get("updatedAt")),
                )
            )
        quotes.sort(key=_bucket_sort_key)
        captured_at = datetime.now(timezone.utc)
        event_description = _optional_text(event.get("description"))
        resolution_source = _optional_text(event.get("resolutionSource"))
        if resolution_source is None:
            resolution_source = next(
                (
                    value
                    for market in candidates
                    if (value := _optional_text(market.get("resolutionSource")))
                ),
                None,
            )
        if resolution_source is None:
            resolution_source = _resolution_source_from_description(event_description)
        resolution_station = _resolution_station(resolution_source)
        if resolution_station is not None and resolution_station != station.upper():
            raise ValueError(
                "Polymarket resolution station does not match requested station: "
                f"{resolution_station} != {station.upper()}"
            )
        return WeatherMarketSnapshot(
            station=station,
            city_name=city_name,
            local_date=local_date,
            event_id=str(event.get("id") or ""),
            event_slug=slug,
            event_title=str(event.get("title") or slug),
            event_url=f"https://polymarket.com/event/{slug}",
            event_description=event_description,
            resolution_source=resolution_source,
            resolution_station=resolution_station,
            captured_at=captured_at,
            quotes=quotes,
        )

    def _parse_market_identity(self, market: dict[str, Any]):
        outcomes = [str(value).lower() for value in _json_array(market.get("outcomes"))]
        token_ids = [str(value) for value in _json_array(market.get("clobTokenIds"))]
        try:
            yes_index = outcomes.index("yes")
            no_index = outcomes.index("no")
            yes_token_id = token_ids[yes_index]
            no_token_id = token_ids[no_index]
        except (ValueError, IndexError):
            return None
        label = str(
            market.get("groupItemTitle") or market.get("question") or "Unknown"
        )
        return {
            "market": market,
            "market_id": str(market.get("id") or ""),
            "condition_id": str(market.get("conditionId") or "") or None,
            "question": str(market.get("question") or label),
            "slug": str(market.get("slug") or ""),
            "bucket": parse_temperature_bucket(label),
            "yes_token_id": yes_token_id,
            "no_token_id": no_token_id,
        }

    async def _fetch_book(
        self, client: httpx.AsyncClient, token_id: str
    ) -> OrderBookSnapshot:
        response = await self._get(
            client,
            self.clob_book_url,
            params={"token_id": token_id},
            headers={"Accept": "application/json"},
        )
        response.raise_for_status()
        payload = response.json()
        bids = _levels(payload.get("bids"), reverse=True)
        asks = _levels(payload.get("asks"), reverse=False)
        best_bid = bids[0] if bids else None
        best_ask = asks[0] if asks else None
        return OrderBookSnapshot(
            token_id=token_id,
            best_bid=best_bid.price if best_bid else None,
            best_bid_size=best_bid.size if best_bid else None,
            best_ask=best_ask.price if best_ask else None,
            best_ask_size=best_ask.size if best_ask else None,
            spread=(
                round(best_ask.price - best_bid.price, 6)
                if best_bid and best_ask
                else None
            ),
            tick_size=_number(payload.get("tick_size")),
            min_order_size=_number(payload.get("min_order_size")),
        )

    async def _fetch_fee_rate(
        self, client: httpx.AsyncClient, condition_id: str | None
    ) -> float | None:
        if not condition_id:
            return None
        response = await self._get(
            client,
            f"{self.clob_market_url.rstrip('/')}/{condition_id}",
            headers={"Accept": "application/json"},
        )
        response.raise_for_status()
        fee_details = response.json().get("fd")
        return _number(fee_details.get("r")) if isinstance(fee_details, dict) else None

    async def _limited(self, semaphore, operation, *args):
        async with semaphore:
            return await operation(*args)

    async def _get(self, client, url, **kwargs):
        for attempt in range(self.max_retries + 1):
            try:
                return await client.get(url, **kwargs)
            except (httpx.ConnectError, httpx.TimeoutException):
                if attempt >= self.max_retries:
                    raise
                await asyncio.sleep(0.2 * (attempt + 1))
        raise AssertionError("unreachable retry loop")


class PolymarketMarketStore:
    """Append-only local market snapshots for price history and later replay."""

    def __init__(self, database_path: str | Path) -> None:
        self.database_path = str(database_path)
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.database_path)
        connection.execute("PRAGMA foreign_keys = ON")
        return connection

    def _initialize(self) -> None:
        with self._connect() as connection:
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS polymarket_weather_snapshots (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    station TEXT NOT NULL,
                    local_date TEXT NOT NULL,
                    event_slug TEXT NOT NULL,
                    captured_at TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    UNIQUE (event_slug, captured_at)
                )
                """
            )
            connection.execute(
                """
                CREATE INDEX IF NOT EXISTS polymarket_weather_station_date
                ON polymarket_weather_snapshots (station, local_date, captured_at)
                """
            )
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS polymarket_weather_quote_snapshots (
                    snapshot_id INTEGER NOT NULL,
                    market_id TEXT NOT NULL,
                    bucket_label TEXT NOT NULL,
                    yes_token_id TEXT NOT NULL,
                    no_token_id TEXT NOT NULL,
                    gamma_yes_probability REAL,
                    yes_best_bid REAL,
                    yes_best_ask REAL,
                    yes_best_ask_size REAL,
                    no_best_bid REAL,
                    no_best_ask REAL,
                    no_best_ask_size REAL,
                    taker_fee_rate REAL,
                    PRIMARY KEY (snapshot_id, market_id),
                    FOREIGN KEY (snapshot_id)
                        REFERENCES polymarket_weather_snapshots(id) ON DELETE CASCADE
                )
                """
            )
            columns = {
                row[1]
                for row in connection.execute(
                    "PRAGMA table_info(polymarket_weather_quote_snapshots)"
                )
            }
            if "taker_fee_rate" not in columns:
                connection.execute(
                    "ALTER TABLE polymarket_weather_quote_snapshots "
                    "ADD COLUMN taker_fee_rate REAL"
                )

    def save(self, snapshot: WeatherMarketSnapshot) -> int:
        payload = snapshot.model_dump_json()
        with self._connect() as connection:
            cursor = connection.execute(
                """
                INSERT INTO polymarket_weather_snapshots (
                    station, local_date, event_slug, captured_at, payload_json
                ) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(event_slug, captured_at) DO UPDATE SET
                    payload_json = excluded.payload_json
                """,
                (
                    snapshot.station,
                    snapshot.local_date.isoformat(),
                    snapshot.event_slug,
                    snapshot.captured_at.isoformat(),
                    payload,
                ),
            )
            snapshot_id = cursor.lastrowid
            if not snapshot_id:
                row = connection.execute(
                    """
                    SELECT id FROM polymarket_weather_snapshots
                    WHERE event_slug = ? AND captured_at = ?
                    """,
                    (snapshot.event_slug, snapshot.captured_at.isoformat()),
                ).fetchone()
                snapshot_id = int(row[0])
            connection.executemany(
                """
                INSERT OR REPLACE INTO polymarket_weather_quote_snapshots (
                    snapshot_id, market_id, bucket_label, yes_token_id, no_token_id,
                    gamma_yes_probability, yes_best_bid, yes_best_ask,
                    yes_best_ask_size, no_best_bid, no_best_ask, no_best_ask_size,
                    taker_fee_rate
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        snapshot_id,
                        quote.market_id,
                        quote.bucket.label,
                        quote.yes_token_id,
                        quote.no_token_id,
                        quote.gamma_yes_probability,
                        quote.yes_book.best_bid,
                        quote.yes_book.best_ask,
                        quote.yes_book.best_ask_size,
                        quote.no_book.best_bid,
                        quote.no_book.best_ask,
                        quote.no_book.best_ask_size,
                        quote.taker_fee_rate,
                    )
                    for quote in snapshot.quotes
                ],
            )
        return int(snapshot_id)

    def latest(self, station: str, local_date: date) -> WeatherMarketSnapshot | None:
        with self._connect() as connection:
            row = connection.execute(
                """
                SELECT payload_json FROM polymarket_weather_snapshots
                WHERE station = ? AND local_date = ?
                ORDER BY captured_at DESC LIMIT 1
                """,
                (station, local_date.isoformat()),
            ).fetchone()
        return WeatherMarketSnapshot.model_validate_json(row[0]) if row else None

    def list_snapshots(
        self, station: str, local_date: date
    ) -> list[WeatherMarketSnapshot]:
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT payload_json FROM polymarket_weather_snapshots
                WHERE station = ? AND local_date = ?
                ORDER BY captured_at, id
                """,
                (station, local_date.isoformat()),
            ).fetchall()
        return [WeatherMarketSnapshot.model_validate_json(row[0]) for row in rows]

    def count(self, station: str | None = None) -> int:
        with self._connect() as connection:
            if station is None:
                row = connection.execute(
                    "SELECT COUNT(*) FROM polymarket_weather_snapshots"
                ).fetchone()
            else:
                row = connection.execute(
                    "SELECT COUNT(*) FROM polymarket_weather_snapshots WHERE station = ?",
                    (station,),
                ).fetchone()
        return int(row[0])


def build_weather_event_slug(city_name: str, local_date: date) -> str:
    city = re.sub(r"[^a-z0-9]+", "-", city_name.lower()).strip("-")
    month = local_date.strftime("%B").lower()
    return (
        f"highest-temperature-in-{city}-on-{month}-"
        f"{local_date.day}-{local_date.year}"
    )


def parse_temperature_bucket(label: str) -> TemperatureBucket:
    numbers = [
        float(value)
        for value in re.findall(r"(?<!\d)-?\d+(?:\.\d+)?", label)
    ]
    normalized = label.lower()
    unit = (
        "F"
        if "°f" in normalized or "fahrenheit" in normalized
        else "C"
        if "°c" in normalized or "celsius" in normalized
        else None
    )
    if not numbers:
        return TemperatureBucket(label=label, unit=unit)
    if any(term in normalized for term in ("or below", "or less", "or lower")):
        return TemperatureBucket(label=label, unit=unit, upper_inclusive=numbers[0])
    if any(term in normalized for term in ("or above", "or more", "or higher")):
        return TemperatureBucket(label=label, unit=unit, lower_inclusive=numbers[0])
    if len(numbers) >= 2:
        return TemperatureBucket(
            label=label,
            unit=unit,
            lower_inclusive=min(numbers),
            upper_inclusive=max(numbers),
        )
    return TemperatureBucket(
        label=label,
        unit=unit,
        lower_inclusive=numbers[0],
        upper_inclusive=numbers[0],
    )


def _json_array(value: Any) -> list[Any]:
    if isinstance(value, list):
        return value
    if not isinstance(value, str):
        return []
    try:
        parsed = json.loads(value)
    except json.JSONDecodeError:
        return []
    return parsed if isinstance(parsed, list) else []


def _number(value: Any) -> float | None:
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed == parsed else None


def _optional_text(value: Any) -> str | None:
    text = str(value).strip() if value is not None else ""
    return text or None


def _resolution_station(source: str | None) -> str | None:
    if source is None:
        return None
    parsed = urlparse(source)
    values = parse_qs(parsed.query).get("site") or []
    station = values[0].strip().upper() if values else ""
    host = (parsed.hostname or "").lower()
    if not station and (
        host == "wunderground.com" or host.endswith(".wunderground.com")
    ):
        segments = [segment for segment in parsed.path.split("/") if segment]
        station = segments[-1].strip().upper() if segments else ""
    return station if len(station) == 4 and station.isalnum() else None


def _resolution_source_from_description(description: str | None) -> str | None:
    """Recover a station-bearing settlement URL when Gamma omits its field."""
    if description is None:
        return None
    for match in re.findall(r"https?://[^\s<>\"']+", description):
        candidate = match.rstrip(".,;:!?)]}")
        if _resolution_station(candidate) is not None:
            return candidate
    return None


def _number_at(values: list[Any], index: int) -> float | None:
    return _number(values[index]) if index < len(values) else None


def _datetime(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _levels(value: Any, *, reverse: bool) -> list[OrderBookLevel]:
    if not isinstance(value, list):
        return []
    parsed = []
    for item in value:
        if not isinstance(item, dict):
            continue
        price = _number(item.get("price"))
        size = _number(item.get("size"))
        if price is not None and 0 < price < 1 and size is not None and size > 0:
            parsed.append(OrderBookLevel(price=price, size=size))
    return sorted(parsed, key=lambda item: item.price, reverse=reverse)


def _bucket_sort_key(quote: WeatherMarketQuote):
    lower = quote.bucket.lower_inclusive
    return float("-inf") if lower is None else lower
