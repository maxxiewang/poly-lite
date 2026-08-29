"""Market-blind forecast freezing and deterministic investment policy."""

from __future__ import annotations

import math
import sqlite3
from datetime import date, datetime
from enum import Enum
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, model_validator

from weather_agent.models import EvidencePackage, PathTendency, Predictability, WeatherSignal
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


class ShadowBucketProbability(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bucket_label: str
    probability: float = Field(ge=0, le=1)
    sample_weight: float = Field(ge=0)


class ShadowDistributionAdjustment(BaseModel):
    """Uncalibrated mechanism sensitivity; never used as executable fair value."""

    model_config = ConfigDict(extra="forbid")

    policy_version: str = "kdal-mechanism-shadow-v1"
    direction: str
    strength: str
    uncertainty: str
    reason_codes: list[str] = Field(default_factory=list)
    effective_sample_size: float = Field(gt=0)
    calibrated: bool = False
    execution_eligible: bool = False
    bucket_probabilities: list[ShadowBucketProbability]

    @model_validator(mode="after")
    def validate_shadow_distribution(self) -> "ShadowDistributionAdjustment":
        total = sum(item.probability for item in self.bucket_probabilities)
        if abs(total - 1.0) > 1e-6:
            raise ValueError(f"shadow bucket probabilities must sum to 1, got {total}")
        if self.calibrated or self.execution_eligible:
            raise ValueError("shadow distribution cannot be executable or calibrated")
        return self


class PrimaryProbabilityCorridor(BaseModel):
    """Smallest adjacent bucket corridor carrying the target forecast mass."""

    model_config = ConfigDict(extra="forbid")

    bucket_labels: list[str] = Field(min_length=1)
    probability: float = Field(ge=0, le=1)
    target_probability: float = Field(gt=0, le=1)
    top_bucket_label: str
    top_bucket_probability: float = Field(ge=0, le=1)
    runner_up_probability: float = Field(ge=0, le=1)
    top_bucket_margin: float = Field(ge=0, le=1)
    exact_bucket_resolved: bool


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
    primary_corridor: PrimaryProbabilityCorridor | None = None
    shadow_adjustment: ShadowDistributionAdjustment | None = None

    @model_validator(mode="after")
    def validate_distribution(self) -> "FrozenWeatherForecast":
        total = sum(item.probability for item in self.bucket_probabilities)
        if abs(total - 1.0) > 1e-6:
            raise ValueError(f"bucket probabilities must sum to 1, got {total}")
        if not self.market_blind:
            raise ValueError("weather forecast must be frozen before seeing market prices")
        if self.primary_corridor is not None:
            labels = {item.bucket_label for item in self.bucket_probabilities}
            if not set(self.primary_corridor.bucket_labels).issubset(labels):
                raise ValueError("primary corridor contains an unknown market bucket")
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
    require_exact_resolution_inside_primary_corridor: bool = True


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

    def list_forecasts(
        self, station: str, local_date: date
    ) -> list[FrozenWeatherForecast]:
        """Return immutable forecasts in the order they became available."""
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT forecast_json FROM frozen_weather_forecasts
                WHERE station = ? AND local_date = ?
                ORDER BY frozen_at, forecast_id
                """,
                (station, local_date.isoformat()),
            ).fetchall()
        return [FrozenWeatherForecast.model_validate_json(row[0]) for row in rows]


def freeze_forecast_for_market(
    signal: WeatherSignal,
    market: WeatherMarketSnapshot,
    forecast_sample_highs_c: list[float],
    *,
    nwp_ready: bool = False,
    calibration_ready: bool = False,
    evidence: EvidencePackage | None = None,
) -> FrozenWeatherForecast:
    if signal.station != market.station:
        raise ValueError("weather signal and market station must match")
    if not forecast_sample_highs_c:
        raise ValueError("forecast samples are required")
    assignments = _assign_samples_to_buckets(forecast_sample_highs_c, market)
    counts = {quote.bucket.label: 0 for quote in market.quotes}
    unmatched = sum(label is None for label in assignments)
    for label in assignments:
        if label is not None:
            counts[label] += 1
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
        primary_corridor=build_primary_probability_corridor(probabilities),
        shadow_adjustment=(
            build_shadow_distribution_adjustment(
                signal, evidence, market, forecast_sample_highs_c, assignments
            )
            if evidence is not None and signal.station == "KDAL"
            else None
        ),
    )


def build_primary_probability_corridor(
    probabilities: list[BucketProbability] | list[ShadowBucketProbability],
    *,
    target_probability: float = 0.60,
    minimum_top_probability: float = 0.50,
    minimum_top_margin: float = 0.15,
) -> PrimaryProbabilityCorridor:
    """Find the shortest adjacent interval that contains the target probability."""
    if not probabilities:
        raise ValueError("primary probability corridor requires buckets")
    if not 0 < target_probability <= 1:
        raise ValueError("target_probability must be between 0 and 1")
    total = sum(item.probability for item in probabilities)
    if abs(total - 1.0) > 1e-6:
        raise ValueError("bucket probabilities must sum to 1 before corridor selection")

    candidates: list[tuple[int, float, int, int]] = []
    for start in range(len(probabilities)):
        mass = 0.0
        for end in range(start, len(probabilities)):
            mass += probabilities[end].probability
            if mass + 1e-12 >= target_probability:
                candidates.append((end - start + 1, -mass, start, end))
                break
    if not candidates:
        raise ValueError("no adjacent bucket corridor reaches the target probability")
    _, negative_mass, start, end = min(candidates)
    ordered = sorted(
        probabilities, key=lambda item: item.probability, reverse=True
    )
    top = ordered[0]
    runner_up = ordered[1].probability if len(ordered) > 1 else 0.0
    margin = top.probability - runner_up
    return PrimaryProbabilityCorridor(
        bucket_labels=[item.bucket_label for item in probabilities[start : end + 1]],
        probability=-negative_mass,
        target_probability=target_probability,
        top_bucket_label=top.bucket_label,
        top_bucket_probability=top.probability,
        runner_up_probability=runner_up,
        top_bucket_margin=margin,
        exact_bucket_resolved=(
            top.probability >= minimum_top_probability
            and margin >= minimum_top_margin
        ),
    )


def build_shadow_distribution_adjustment(
    signal: WeatherSignal,
    evidence: EvidencePackage,
    market: WeatherMarketSnapshot,
    samples_c: list[float],
    assignments: list[str | None] | None = None,
) -> ShadowDistributionAdjustment:
    """Produce an auditable sensitivity distribution without changing fair value."""
    if signal.station != evidence.station or signal.station != market.station:
        raise ValueError("shadow distribution station identity mismatch")
    if not samples_c:
        raise ValueError("shadow distribution requires samples")
    assigned = assignments or _assign_samples_to_buckets(samples_c, market)
    if any(label is None for label in assigned):
        raise ValueError("market buckets do not cover shadow forecast samples")

    direction, strength, uncertainty, reasons = _mechanism_shadow_policy(
        signal, evidence
    )
    ordered = sorted(range(len(samples_c)), key=lambda index: (samples_c[index], index))
    ranks = [0.5] * len(samples_c)
    if len(samples_c) > 1:
        for rank, index in enumerate(ordered):
            ranks[index] = rank / (len(samples_c) - 1)
    tilt_by_strength = {"NONE": 0.0, "MILD": 0.25, "MODERATE": 0.5, "STRONG": 0.85}
    tilt = tilt_by_strength[strength]
    sign = 1 if direction == "WARM" else -1 if direction == "COLD" else 0
    spread = 0.35 if uncertainty == "WIDER" else -0.15 if uncertainty == "NARROWER" else 0.0
    weights = []
    for rank in ranks:
        directional_weight = math.exp(sign * tilt * (rank - 0.5) * 2)
        tail_weight = max(0.25, 1 + spread * (abs(rank - 0.5) * 2 - 0.5))
        weights.append(directional_weight * tail_weight)

    weight_by_bucket = {quote.bucket.label: 0.0 for quote in market.quotes}
    for label, weight in zip(assigned, weights):
        assert label is not None
        weight_by_bucket[label] += weight
    total_weight = sum(weights)
    effective_sample_size = total_weight**2 / sum(weight**2 for weight in weights)
    return ShadowDistributionAdjustment(
        direction=direction,
        strength=strength,
        uncertainty=uncertainty,
        reason_codes=reasons,
        effective_sample_size=round(effective_sample_size, 2),
        bucket_probabilities=[
            ShadowBucketProbability(
                bucket_label=quote.bucket.label,
                probability=weight_by_bucket[quote.bucket.label] / total_weight,
                sample_weight=round(weight_by_bucket[quote.bucket.label], 6),
            )
            for quote in market.quotes
        ],
    )


def _mechanism_shadow_policy(
    signal: WeatherSignal, evidence: EvidencePackage
) -> tuple[str, str, str, list[str]]:
    reasons: list[str] = []
    boundary = _latest_group_values(evidence, "upstream_surface_network")
    features = _latest_group_values(evidence, "heating_chain_features")
    recovery = _latest_group_values(evidence, "recovery_capacity")
    forecast_hazards = {
        hazard
        for item in evidence.items
        if item.source_group == "forecast_context"
        for hazard in item.values.get("hazard_codes") or []
    }
    if boundary.get("boundary_risk") == "ELEVATED":
        reasons.append("UPSTREAM_COLD_MOIST_BOUNDARY")
        return "COLD", "STRONG", "WIDER", reasons
    if features.get("latest_precipitation_reported") is True:
        reasons.append("FOCUS_PRECIPITATION_INTERRUPTION")
        return "COLD", "STRONG", "WIDER", reasons

    direction = {
        PathTendency.HOT: "WARM",
        PathTendency.COLD: "COLD",
    }.get(signal.path_tendency, "NEUTRAL")
    if direction != "NEUTRAL":
        reasons.append(f"WEATHER_SIGNAL_{direction}")
    strength = "MILD" if direction != "NEUTRAL" else "NONE"
    if direction == "WARM" and recovery.get("hot_breakout_potential") == "HIGH":
        strength = "MODERATE"
        reasons.append("HOT_BREAKOUT_CAPACITY_HIGH")
    elif direction == "COLD" and recovery.get("capacity") == "LOW":
        strength = "MODERATE"
        reasons.append("RECOVERY_CAPACITY_LOW")

    uncertainty = "UNCHANGED"
    if forecast_hazards & {"CONVECTION", "PRECIPITATION", "HEATING_LIMITING_CLOUD"}:
        uncertainty = "WIDER"
        reasons.append("TAF_INTERRUPTION_RISK")
    elif (
        direction == "WARM"
        and recovery.get("capacity") == "HIGH"
        and not forecast_hazards
    ):
        uncertainty = "NARROWER"
        reasons.append("CLEAR_RECOVERY_CONSENSUS")
    if not reasons:
        reasons.append("NO_DIRECTIONAL_MECHANISM")
    return direction, strength, uncertainty, reasons


def _assign_samples_to_buckets(
    samples_c: list[float], market: WeatherMarketSnapshot
) -> list[str | None]:
    assignments: list[str | None] = []
    for temperature_c in samples_c:
        label = None
        for quote in market.quotes:
            settlement_value = _settlement_value(temperature_c, quote)
            if _contains(quote, settlement_value):
                label = quote.bucket.label
                break
        assignments.append(label)
    return assignments


def _latest_group_values(evidence: EvidencePackage, source_group: str) -> dict:
    items = [item for item in evidence.items if item.source_group == source_group]
    if not items:
        return {}
    return max(items, key=lambda item: item.available_at).values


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
    corridor = forecast.primary_corridor or build_primary_probability_corridor(
        forecast.bucket_probabilities
    )
    if (
        policy.require_exact_resolution_inside_primary_corridor
        and proposal.bucket_label in corridor.bucket_labels
        and len(corridor.bucket_labels) > 1
        and not corridor.exact_bucket_resolved
    ):
        reasons.append("ADJACENT_BUCKET_RESOLUTION_INSUFFICIENT")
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


def settlement_bucket_label(
    temperature_c: float, market: WeatherMarketSnapshot
) -> str:
    """Map a verified settlement temperature through the market's own rules."""
    matches = []
    for quote in market.quotes:
        settlement_value = _settlement_value(temperature_c, quote)
        if _contains(quote, settlement_value):
            matches.append(quote.bucket.label)
    if len(matches) != 1:
        raise ValueError(
            "market buckets must map the settlement temperature exactly once; "
            f"matched={matches}"
        )
    return matches[0]


def _contains(quote: WeatherMarketQuote, value: float) -> bool:
    lower = quote.bucket.lower_inclusive
    upper = quote.bucket.upper_inclusive
    return (lower is None or value >= lower) and (upper is None or value <= upper)


def _quote(market: WeatherMarketSnapshot, label: str) -> WeatherMarketQuote:
    for quote in market.quotes:
        if quote.bucket.label == label:
            return quote
    raise ValueError(f"unknown market bucket: {label}")
