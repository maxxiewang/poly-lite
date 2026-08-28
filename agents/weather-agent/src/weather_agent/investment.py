"""Market-blind forecast freezing and deterministic investment policy."""

from __future__ import annotations

import math
import sqlite3
from datetime import date, datetime
from enum import Enum
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, model_validator

from weather_agent.models import Predictability, WeatherSignal
from weather_agent.polymarket_market import WeatherMarketQuote, WeatherMarketSnapshot


class InvestmentAction(str, Enum):
    WATCH = "WATCH"
    ENTER = "ENTER"
    HOLD = "HOLD"
    REDUCE = "REDUCE"
    EXIT = "EXIT"
    FLIP = "FLIP"
    NO_TRADE = "NO_TRADE"


class TradeSide(str, Enum):
    YES = "YES"
    NO = "NO"


class BucketProbability(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bucket_label: str
    probability: float = Field(ge=0, le=1)
    sample_count: int = Field(ge=0)


class FrozenWeatherForecast(BaseModel):
    model_config = ConfigDict(extra="forbid")

    forecast_id: str
    station: str
    local_date: date
    frozen_at: datetime
    weather_signal_eligible: bool
    predictability: Predictability
    market_blind: bool = True
    nwp_ready: bool = False
    calibration_ready: bool = False
    sample_days: int = Field(ge=1)
    bucket_probabilities: list[BucketProbability]

    @model_validator(mode="after")
    def validate_distribution(self) -> "FrozenWeatherForecast":
        total = sum(item.probability for item in self.bucket_probabilities)
        if abs(total - 1.0) > 1e-6:
            raise ValueError(f"bucket probabilities must sum to 1, got {total}")
        if not self.market_blind:
            raise ValueError("weather forecast must be frozen before seeing market prices")
        return self


class InvestmentProposal(BaseModel):
    """Semantic proposal from the Investment Agent; arithmetic is not trusted."""

    model_config = ConfigDict(extra="forbid")

    bucket_label: str
    side: TradeSide
    recommended_action: InvestmentAction
    thesis: str = Field(min_length=1)
    why_now: str = Field(min_length=1)
    invalidation_conditions: list[str] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)


class TradeSignal(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station: str
    local_date: date
    forecast_id: str
    market_captured_at: datetime
    bucket_label: str
    side: TradeSide
    fair_probability: float = Field(ge=0, le=1)
    executable_price: float | None = Field(default=None, ge=0, le=1)
    estimated_fee: float | None = Field(default=None, ge=0)
    gross_edge: float | None = None
    net_edge: float | None = None
    action: InvestmentAction
    trade_signal_eligible: bool
    rejection_reasons: list[str] = Field(default_factory=list)
    thesis: str
    invalidation_conditions: list[str] = Field(default_factory=list)


class TradePolicyConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    entry_edge: float = Field(default=0.08, gt=0, lt=1)
    minimum_sample_days: int = Field(default=50, ge=1)
    required_confirmations: int = Field(default=2, ge=1)
    require_nwp: bool = True


class InvestmentRepository:
    """Append-only forecasts and trade decisions; no order execution state."""

    def __init__(self, database_path: str | Path) -> None:
        self.database_path = str(database_path)
        self._initialize()

    def _connect(self):
        return sqlite3.connect(self.database_path)

    def _initialize(self) -> None:
        with self._connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS frozen_weather_forecasts (
                    forecast_id TEXT PRIMARY KEY,
                    station TEXT NOT NULL,
                    local_date TEXT NOT NULL,
                    frozen_at TEXT NOT NULL,
                    forecast_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS frozen_weather_station_date
                ON frozen_weather_forecasts (station, local_date, frozen_at);
                CREATE TABLE IF NOT EXISTS trade_signals (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    station TEXT NOT NULL,
                    local_date TEXT NOT NULL,
                    forecast_id TEXT NOT NULL,
                    market_captured_at TEXT NOT NULL,
                    signal_json TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE INDEX IF NOT EXISTS trade_signal_station_date
                ON trade_signals (station, local_date, market_captured_at);
                """
            )

    def save_forecast(self, forecast: FrozenWeatherForecast) -> None:
        with self._connect() as connection:
            connection.execute(
                """
                INSERT INTO frozen_weather_forecasts (
                    forecast_id, station, local_date, frozen_at, forecast_json
                ) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(forecast_id) DO NOTHING
                """,
                (
                    forecast.forecast_id,
                    forecast.station,
                    forecast.local_date.isoformat(),
                    forecast.frozen_at.isoformat(),
                    forecast.model_dump_json(),
                ),
            )

    def save_trade_signal(self, signal: TradeSignal) -> int:
        with self._connect() as connection:
            cursor = connection.execute(
                """
                INSERT INTO trade_signals (
                    station, local_date, forecast_id, market_captured_at, signal_json
                ) VALUES (?, ?, ?, ?, ?)
                """,
                (
                    signal.station,
                    signal.local_date.isoformat(),
                    signal.forecast_id,
                    signal.market_captured_at.isoformat(),
                    signal.model_dump_json(),
                ),
            )
        return int(cursor.lastrowid)

    def latest_trade_signal(self, station: str, local_date: date) -> TradeSignal | None:
        with self._connect() as connection:
            row = connection.execute(
                """
                SELECT signal_json FROM trade_signals
                WHERE station = ? AND local_date = ?
                ORDER BY market_captured_at DESC, id DESC LIMIT 1
                """,
                (station, local_date.isoformat()),
            ).fetchone()
        return TradeSignal.model_validate_json(row[0]) if row else None


def freeze_forecast_for_market(
    signal: WeatherSignal,
    market: WeatherMarketSnapshot,
    forecast_sample_highs_c: list[float],
    *,
    nwp_ready: bool = False,
    calibration_ready: bool = False,
) -> FrozenWeatherForecast:
    if signal.station != market.station:
        raise ValueError("weather signal and market station must match")
    if not forecast_sample_highs_c:
        raise ValueError("forecast samples are required")
    counts = {quote.bucket.label: 0 for quote in market.quotes}
    unmatched = 0
    for temperature_c in forecast_sample_highs_c:
        matched = False
        for quote in market.quotes:
            settlement_value = _settlement_value(temperature_c, quote)
            if _contains(quote, settlement_value):
                counts[quote.bucket.label] += 1
                matched = True
                break
        if not matched:
            unmatched += 1
    if unmatched:
        raise ValueError(f"market buckets do not cover {unmatched} forecast samples")
    total = len(forecast_sample_highs_c)
    probabilities = [
        BucketProbability(
            bucket_label=quote.bucket.label,
            probability=counts[quote.bucket.label] / total,
            sample_count=counts[quote.bucket.label],
        )
        for quote in market.quotes
    ]
    return FrozenWeatherForecast(
        forecast_id=f"{signal.station}:{signal.as_of.strftime('%Y%m%dT%H%M%SZ')}",
        station=signal.station,
        local_date=market.local_date,
        frozen_at=signal.as_of,
        weather_signal_eligible=signal.signal_eligible,
        predictability=signal.predictability,
        nwp_ready=nwp_ready,
        calibration_ready=calibration_ready,
        sample_days=total,
        bucket_probabilities=probabilities,
    )


def evaluate_investment_proposal(
    forecast: FrozenWeatherForecast,
    market: WeatherMarketSnapshot,
    proposal: InvestmentProposal,
    *,
    fee_rate: float | None,
    confirmations: int,
    config: TradePolicyConfig | None = None,
) -> TradeSignal:
    policy = config or TradePolicyConfig()
    quote = _quote(market, proposal.bucket_label)
    yes_probability = next(
        item.probability
        for item in forecast.bucket_probabilities
        if item.bucket_label == proposal.bucket_label
    )
    fair_probability = (
        yes_probability if proposal.side is TradeSide.YES else 1 - yes_probability
    )
    book = quote.yes_book if proposal.side is TradeSide.YES else quote.no_book
    price = book.best_ask
    fee = (
        fee_rate * price * (1 - price)
        if fee_rate is not None and price is not None
        else None
    )
    gross_edge = fair_probability - price if price is not None else None
    net_edge = (
        fair_probability - price - fee
        if price is not None and fee is not None
        else None
    )
    reasons = []
    if not forecast.weather_signal_eligible:
        reasons.append("WEATHER_SIGNAL_INELIGIBLE")
    if forecast.predictability is Predictability.LOW:
        reasons.append("WEATHER_PREDICTABILITY_LOW")
    if policy.require_nwp and not forecast.nwp_ready:
        reasons.append("NWP_NOT_READY")
    if not forecast.calibration_ready:
        reasons.append("PROBABILITY_CALIBRATION_NOT_READY")
    if forecast.sample_days < policy.minimum_sample_days:
        reasons.append("INSUFFICIENT_SAMPLE_DAYS")
    if price is None:
        reasons.append("EXECUTABLE_ASK_MISSING")
    if fee_rate is None:
        reasons.append("FEE_RATE_MISSING")
    if net_edge is None or net_edge < policy.entry_edge:
        reasons.append("NET_EDGE_BELOW_ENTRY_THRESHOLD")
    if confirmations < policy.required_confirmations:
        reasons.append("SIGNAL_CONFIRMATIONS_INSUFFICIENT")
    eligible = not reasons and proposal.recommended_action is InvestmentAction.ENTER
    action = InvestmentAction.ENTER if eligible else InvestmentAction.WATCH
    return TradeSignal(
        station=forecast.station,
        local_date=forecast.local_date,
        forecast_id=forecast.forecast_id,
        market_captured_at=market.captured_at,
        bucket_label=proposal.bucket_label,
        side=proposal.side,
        fair_probability=round(fair_probability, 6),
        executable_price=price,
        estimated_fee=round(fee, 6) if fee is not None else None,
        gross_edge=round(gross_edge, 6) if gross_edge is not None else None,
        net_edge=round(net_edge, 6) if net_edge is not None else None,
        action=action,
        trade_signal_eligible=eligible,
        rejection_reasons=reasons,
        thesis=proposal.thesis,
        invalidation_conditions=proposal.invalidation_conditions,
    )


def _settlement_value(temperature_c: float, quote: WeatherMarketQuote) -> int:
    unit = quote.bucket.unit
    if unit == "F":
        return math.floor((temperature_c * 9 / 5 + 32) + 0.5)
    if unit == "C":
        return math.floor(temperature_c + 0.5)
    raise ValueError(f"unsupported or missing market temperature unit: {unit}")


def _contains(quote: WeatherMarketQuote, value: float) -> bool:
    lower = quote.bucket.lower_inclusive
    upper = quote.bucket.upper_inclusive
    return (lower is None or value >= lower) and (upper is None or value <= upper)


def _quote(market: WeatherMarketSnapshot, label: str) -> WeatherMarketQuote:
    for quote in market.quotes:
        if quote.bucket.label == label:
            return quote
    raise ValueError(f"unknown market bucket: {label}")
