"""Point-in-time replay for frozen weather distributions and market friction."""

from __future__ import annotations

import math
import sqlite3
from datetime import date, datetime, timezone
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, model_validator

from weather_agent.investment import (
    BucketProbability,
    FrozenWeatherForecast,
    ShadowBucketProbability,
    build_primary_probability_corridor,
    settlement_bucket_label,
)
from weather_agent.models import (
    AnalogCorridorCoverage,
    AnalogDayOutcome,
    AnalogOutcomeContext,
    AnalogSelectionFact,
    AnalogShadowVerification,
    HeatingDecisionTrace,
    ThresholdDecisionTrace,
)
from weather_agent.polymarket_market import (
    WeatherMarketQuote,
    WeatherMarketSnapshot,
)


class VerifiedSettlement(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station: str
    local_date: date
    high_temperature_c: float
    source: str = Field(min_length=1)
    verified_at: datetime

    @model_validator(mode="after")
    def validate_verified_at(self) -> "VerifiedSettlement":
        if self.verified_at.tzinfo is None:
            raise ValueError("verified_at must be timezone-aware")
        return self


def verify_analog_pipeline(
    settlement: VerifiedSettlement,
    analog_contexts: list[AnalogOutcomeContext],
) -> AnalogShadowVerification:
    """Build a shadow-only verification of the analogue pipeline for a settled day.

    Deterministic and non-mutating: it records corridor coverage plus each
    selected analogue's absolute error against the final observed maximum.
    ``causal_claim_allowed`` is always False so this can never auto-change
    production rules; it is a settlement-time review artifact.
    """
    actual = settlement.high_temperature_c
    context_with_corridor: AnalogOutcomeContext | None = None
    outcomes: list[AnalogDayOutcome] = []

    for context in analog_contexts:
        if context.temperature_corridor is not None:
            context_with_corridor = context
            outcomes = context.outcomes
            break
    if context_with_corridor is None and analog_contexts:
        outcomes = analog_contexts[-1].outcomes

    corridor = (
        context_with_corridor.temperature_corridor
        if context_with_corridor is not None
        else None
    )
    coverage = None
    if corridor is not None:
        coverage = AnalogCorridorCoverage(
            cold_cap_c=corridor.cold_cap_c,
            primary_lower_c=corridor.primary_lower_c,
            primary_upper_c=corridor.primary_upper_c,
            hot_breakout_c=corridor.hot_breakout_c,
            actual_max_temperature_c=actual,
            within_primary_range=(
                corridor.primary_lower_c <= actual <= corridor.primary_upper_c
            ),
            within_cold_cap_to_hot_breakout=(
                corridor.cold_cap_c <= actual <= corridor.hot_breakout_c
            ),
        )

    selection_facts = [
        AnalogSelectionFact(
            candidate_id=item.candidate_id,
            analogue_local_date=item.local_date,
            analogue_final_max_temperature_c=item.final_reported_metar_maximum_c,
            actual_max_temperature_c=actual,
            absolute_error_c=round(
                abs(item.final_reported_metar_maximum_c - actual), 2
            ),
        )
        for item in outcomes
    ]

    return AnalogShadowVerification(
        station=settlement.station,
        local_date=settlement.local_date,
        verified_at=settlement.verified_at,
        corridor_coverage=coverage,
        selection_facts=selection_facts,
    )


class DistributionReplayScore(BaseModel):
    model_config = ConfigDict(extra="forbid")

    brier_score: float = Field(ge=0)
    log_loss: float = Field(ge=0)
    winning_bucket_probability: float = Field(ge=0, le=1)
    top_bucket: str
    top_bucket_probability: float = Field(ge=0, le=1)
    top_bucket_hit: bool


class ReplayCandidate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bucket_label: str | None = None
    net_edge: float | None = None
    executable_ask: float | None = None
    fee_rate: float | None = None


class ForecastReplayPoint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    forecast_id: str
    frozen_at: datetime
    market_captured_at: datetime
    market_lag_seconds: float = Field(ge=0)
    winning_bucket: str
    base_score: DistributionReplayScore
    shadow_score: DistributionReplayScore | None = None
    base_candidate: ReplayCandidate
    shadow_candidate: ReplayCandidate | None = None
    shadow_direction: str | None = None


class StrategyFrictionResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    entry_edge: float
    recommendation_changes: int = Field(ge=0)
    executed_entries: int = Field(ge=0)
    executed_exits: int = Field(ge=0)
    executed_switches: int = Field(ge=0)
    unavailable_execution_count: int = Field(ge=0)
    total_fees: float = Field(ge=0)
    realized_pnl_per_one_share: float
    final_bucket: str | None = None
    final_bucket_won: bool | None = None


class ReplayReport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station: str
    local_date: date
    settlement: VerifiedSettlement
    generated_at: datetime
    paired_forecasts: int = Field(ge=0)
    skipped_forecasts: int = Field(ge=0)
    skipped_reasons: list[str] = Field(default_factory=list)
    mean_base_brier: float | None = None
    mean_shadow_brier: float | None = None
    shadow_minus_base_brier: float | None = None
    mean_base_log_loss: float | None = None
    mean_shadow_log_loss: float | None = None
    shadow_minus_base_log_loss: float | None = None
    base_top_bucket_hit_rate: float | None = None
    shadow_top_bucket_hit_rate: float | None = None
    shadow_direction_flips: int = Field(ge=0)
    base_strategy: StrategyFrictionResult | None = None
    shadow_strategy: StrategyFrictionResult | None = None
    points: list[ForecastReplayPoint] = Field(default_factory=list)


class CalibrationBin(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lower_inclusive: float
    upper_inclusive: float
    count: int = Field(ge=0)
    mean_confidence: float | None = None
    observed_hit_rate: float | None = None


class ReplayAggregate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station: str
    settled_days: int = Field(ge=0)
    forecast_points: int = Field(ge=0)
    shadow_forecast_points: int = Field(ge=0)
    mean_base_brier: float | None = None
    mean_shadow_brier: float | None = None
    shadow_minus_base_brier: float | None = None
    mean_base_log_loss: float | None = None
    mean_shadow_log_loss: float | None = None
    shadow_minus_base_log_loss: float | None = None
    base_top_bucket_hit_rate: float | None = None
    shadow_top_bucket_hit_rate: float | None = None
    base_top_label_ece: float | None = None
    shadow_top_label_ece: float | None = None
    base_calibration_bins: list[CalibrationBin]
    shadow_calibration_bins: list[CalibrationBin]
    total_shadow_direction_flips: int = Field(ge=0)
    total_base_executed_switches: int = Field(ge=0)
    total_shadow_executed_switches: int = Field(ge=0)
    total_base_simulated_pnl: float
    total_shadow_simulated_pnl: float


class ReplayRepository:
    """Persist verified outcomes and immutable replay reports."""

    def __init__(self, database_path: str | Path) -> None:
        self.database_path = str(database_path)
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(self.database_path)

    def _initialize(self) -> None:
        with self._connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS verified_weather_settlements (
                    station TEXT NOT NULL,
                    local_date TEXT NOT NULL,
                    settlement_json TEXT NOT NULL,
                    PRIMARY KEY (station, local_date)
                );
                CREATE TABLE IF NOT EXISTS weather_replay_reports (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    station TEXT NOT NULL,
                    local_date TEXT NOT NULL,
                    generated_at TEXT NOT NULL,
                    report_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS weather_replay_station_date
                ON weather_replay_reports (station, local_date, generated_at);
                CREATE TABLE IF NOT EXISTS analog_shadow_verifications (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    station TEXT NOT NULL,
                    local_date TEXT NOT NULL,
                    verified_at TEXT NOT NULL,
                    verification_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS analog_shadow_station_date
                ON analog_shadow_verifications (station, local_date, verified_at);
                """
            )

    def save_settlement(self, settlement: VerifiedSettlement) -> None:
        with self._connect() as connection:
            row = connection.execute(
                """
                SELECT settlement_json FROM verified_weather_settlements
                WHERE station = ? AND local_date = ?
                """,
                (settlement.station, settlement.local_date.isoformat()),
            ).fetchone()
            if row:
                existing = VerifiedSettlement.model_validate_json(row[0])
                if (
                    existing.high_temperature_c != settlement.high_temperature_c
                    or existing.source != settlement.source
                ):
                    raise ValueError(
                        "a different verified settlement already exists for this airport-day"
                    )
                return
            connection.execute(
                """
                INSERT INTO verified_weather_settlements (
                    station, local_date, settlement_json
                ) VALUES (?, ?, ?)
                """,
                (
                    settlement.station,
                    settlement.local_date.isoformat(),
                    settlement.model_dump_json(),
                ),
            )

    def save_report(self, report: ReplayReport) -> int:
        with self._connect() as connection:
            cursor = connection.execute(
                """
                INSERT INTO weather_replay_reports (
                    station, local_date, generated_at, report_json
                ) VALUES (?, ?, ?, ?)
                """,
                (
                    report.station,
                    report.local_date.isoformat(),
                    report.generated_at.isoformat(),
                    report.model_dump_json(),
                ),
            )
        return int(cursor.lastrowid)

    def list_reports(self, station: str) -> list[ReplayReport]:
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT report_json FROM weather_replay_reports
                WHERE station = ?
                ORDER BY local_date, generated_at, id
                """,
                (station,),
            ).fetchall()
        return [ReplayReport.model_validate_json(row[0]) for row in rows]

    def list_settlements(self, station: str) -> list[VerifiedSettlement]:
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT settlement_json FROM verified_weather_settlements
                WHERE station = ?
                ORDER BY local_date
                """,
                (station,),
            ).fetchall()
        return [VerifiedSettlement.model_validate_json(row[0]) for row in rows]


def collect_analog_contexts(
    traces: list[HeatingDecisionTrace | ThresholdDecisionTrace],
    local_date: date,
) -> list[AnalogOutcomeContext]:
    """Extract non-empty analogue contexts for one station-day, latest first."""
    contexts: list[tuple[datetime, AnalogOutcomeContext]] = []
    for trace in traces:
        if not isinstance(trace, ThresholdDecisionTrace):
            continue
        case_file = trace.investigation_case_file
        identity = case_file.task.identity
        if identity is None or identity.local_date != local_date:
            continue
        context = case_file.analog_outcome_context
        if context is not None:
            contexts.append((trace.as_of, context))
    contexts.sort(key=lambda item: item[0], reverse=True)
    return [context for _, context in contexts]


def replay_frozen_forecasts(
    forecasts: list[FrozenWeatherForecast],
    markets: list[WeatherMarketSnapshot],
    settlement: VerifiedSettlement,
    *,
    max_market_lag_minutes: int = 30,
    entry_edge: float = 0.08,
    assumed_fee_rate: float | None = None,
) -> ReplayReport:
    """Score forecasts and simulate one-share YES rotation without look-ahead."""
    if max_market_lag_minutes < 0:
        raise ValueError("max_market_lag_minutes must be non-negative")
    if not 0 <= entry_edge < 1:
        raise ValueError("entry_edge must be between 0 and 1")
    if assumed_fee_rate is not None and assumed_fee_rate < 0:
        raise ValueError("assumed_fee_rate must be non-negative")
    ordered_forecasts = sorted(forecasts, key=lambda item: item.frozen_at)
    ordered_markets = sorted(markets, key=lambda item: item.captured_at)
    _validate_identities(ordered_forecasts, ordered_markets, settlement)

    points: list[ForecastReplayPoint] = []
    skipped: list[str] = []
    market_by_point: list[WeatherMarketSnapshot] = []
    for forecast in ordered_forecasts:
        market = _first_market_after(
            forecast, ordered_markets, max_market_lag_minutes
        )
        if market is None:
            skipped.append(f"{forecast.forecast_id}:MARKET_SNAPSHOT_NOT_AVAILABLE_IN_WINDOW")
            continue
        winner = settlement_bucket_label(settlement.high_temperature_c, market)
        base_score = _score_distribution(forecast.bucket_probabilities, winner)
        shadow_score = (
            _score_distribution(forecast.shadow_adjustment.bucket_probabilities, winner)
            if forecast.shadow_adjustment is not None
            else None
        )
        base_corridor = (
            forecast.primary_corridor
            or build_primary_probability_corridor(forecast.bucket_probabilities)
        )
        shadow_corridor = (
            build_primary_probability_corridor(
                forecast.shadow_adjustment.bucket_probabilities
            )
            if forecast.shadow_adjustment is not None
            else None
        )
        points.append(
            ForecastReplayPoint(
                forecast_id=forecast.forecast_id,
                frozen_at=forecast.frozen_at,
                market_captured_at=market.captured_at,
                market_lag_seconds=(market.captured_at - forecast.frozen_at).total_seconds(),
                winning_bucket=winner,
                base_score=base_score,
                shadow_score=shadow_score,
                base_candidate=_candidate(
                    forecast.bucket_probabilities,
                    market,
                    entry_edge,
                    assumed_fee_rate,
                    blocked_bucket_labels=_unresolved_corridor_labels(base_corridor),
                ),
                shadow_candidate=(
                    _candidate(
                        forecast.shadow_adjustment.bucket_probabilities,
                        market,
                        entry_edge,
                        assumed_fee_rate,
                        blocked_bucket_labels=_unresolved_corridor_labels(
                            shadow_corridor
                        ),
                    )
                    if forecast.shadow_adjustment is not None
                    else None
                ),
                shadow_direction=(
                    forecast.shadow_adjustment.direction
                    if forecast.shadow_adjustment is not None
                    else None
                ),
            )
        )
        market_by_point.append(market)

    base_scores = [point.base_score for point in points]
    shadow_scores = [point.shadow_score for point in points if point.shadow_score]
    mean_base_brier = _mean([score.brier_score for score in base_scores])
    mean_shadow_brier = _mean([score.brier_score for score in shadow_scores])
    mean_base_log = _mean([score.log_loss for score in base_scores])
    mean_shadow_log = _mean([score.log_loss for score in shadow_scores])
    return ReplayReport(
        station=settlement.station,
        local_date=settlement.local_date,
        settlement=settlement,
        generated_at=datetime.now(timezone.utc),
        paired_forecasts=len(points),
        skipped_forecasts=len(skipped),
        skipped_reasons=skipped,
        mean_base_brier=mean_base_brier,
        mean_shadow_brier=mean_shadow_brier,
        shadow_minus_base_brier=_difference(mean_shadow_brier, mean_base_brier),
        mean_base_log_loss=mean_base_log,
        mean_shadow_log_loss=mean_shadow_log,
        shadow_minus_base_log_loss=_difference(mean_shadow_log, mean_base_log),
        base_top_bucket_hit_rate=_mean(
            [float(score.top_bucket_hit) for score in base_scores]
        ),
        shadow_top_bucket_hit_rate=_mean(
            [float(score.top_bucket_hit) for score in shadow_scores]
        ),
        shadow_direction_flips=_direction_flips(points),
        base_strategy=(
            _simulate_strategy(
                points,
                market_by_point,
                winner_kind="base",
                entry_edge=entry_edge,
                assumed_fee_rate=assumed_fee_rate,
            )
            if points
            else None
        ),
        shadow_strategy=(
            _simulate_strategy(
                points,
                market_by_point,
                winner_kind="shadow",
                entry_edge=entry_edge,
                assumed_fee_rate=assumed_fee_rate,
            )
            if points and all(point.shadow_candidate is not None for point in points)
            else None
        ),
        points=points,
    )


def summarize_replay_reports(
    reports: list[ReplayReport], station: str
) -> ReplayAggregate:
    """Aggregate the latest report per settled day into out-of-sample metrics."""
    latest_by_day: dict[date, ReplayReport] = {}
    for report in reports:
        if report.station != station:
            raise ValueError("aggregate reports must match the requested station")
        existing = latest_by_day.get(report.local_date)
        if existing is None or report.generated_at > existing.generated_at:
            latest_by_day[report.local_date] = report
    selected = [latest_by_day[day] for day in sorted(latest_by_day)]
    points = [point for report in selected for point in report.points]
    shadow_points = [point for point in points if point.shadow_score is not None]
    base_brier = [point.base_score.brier_score for point in points]
    shadow_brier = [point.shadow_score.brier_score for point in shadow_points]
    base_log = [point.base_score.log_loss for point in points]
    shadow_log = [point.shadow_score.log_loss for point in shadow_points]
    mean_base_brier = _mean(base_brier)
    mean_shadow_brier = _mean(shadow_brier)
    mean_base_log = _mean(base_log)
    mean_shadow_log = _mean(shadow_log)
    base_bins, base_ece = _top_label_calibration(
        [point.base_score for point in points]
    )
    shadow_bins, shadow_ece = _top_label_calibration(
        [point.shadow_score for point in shadow_points if point.shadow_score]
    )
    return ReplayAggregate(
        station=station,
        settled_days=len(selected),
        forecast_points=len(points),
        shadow_forecast_points=len(shadow_points),
        mean_base_brier=mean_base_brier,
        mean_shadow_brier=mean_shadow_brier,
        shadow_minus_base_brier=_difference(mean_shadow_brier, mean_base_brier),
        mean_base_log_loss=mean_base_log,
        mean_shadow_log_loss=mean_shadow_log,
        shadow_minus_base_log_loss=_difference(mean_shadow_log, mean_base_log),
        base_top_bucket_hit_rate=_mean(
            [float(point.base_score.top_bucket_hit) for point in points]
        ),
        shadow_top_bucket_hit_rate=_mean(
            [float(point.shadow_score.top_bucket_hit) for point in shadow_points]
        ),
        base_top_label_ece=base_ece,
        shadow_top_label_ece=shadow_ece,
        base_calibration_bins=base_bins,
        shadow_calibration_bins=shadow_bins,
        total_shadow_direction_flips=sum(
            report.shadow_direction_flips for report in selected
        ),
        total_base_executed_switches=sum(
            report.base_strategy.executed_switches
            for report in selected
            if report.base_strategy
        ),
        total_shadow_executed_switches=sum(
            report.shadow_strategy.executed_switches
            for report in selected
            if report.shadow_strategy
        ),
        total_base_simulated_pnl=round(
            sum(
                report.base_strategy.realized_pnl_per_one_share
                for report in selected
                if report.base_strategy
            ),
            8,
        ),
        total_shadow_simulated_pnl=round(
            sum(
                report.shadow_strategy.realized_pnl_per_one_share
                for report in selected
                if report.shadow_strategy
            ),
            8,
        ),
    )


def _validate_identities(
    forecasts: list[FrozenWeatherForecast],
    markets: list[WeatherMarketSnapshot],
    settlement: VerifiedSettlement,
) -> None:
    for item in [*forecasts, *markets]:
        if item.station != settlement.station or item.local_date != settlement.local_date:
            raise ValueError("replay inputs must share station and local_date")


def _first_market_after(
    forecast: FrozenWeatherForecast,
    markets: list[WeatherMarketSnapshot],
    max_lag_minutes: int,
) -> WeatherMarketSnapshot | None:
    max_lag_seconds = max_lag_minutes * 60
    for market in markets:
        lag = (market.captured_at - forecast.frozen_at).total_seconds()
        if 0 <= lag <= max_lag_seconds:
            return market
    return None


def _score_distribution(
    probabilities: list[BucketProbability] | list[ShadowBucketProbability],
    winning_bucket: str,
) -> DistributionReplayScore:
    by_bucket = {item.bucket_label: item.probability for item in probabilities}
    if winning_bucket not in by_bucket:
        raise ValueError(f"winning bucket missing from distribution: {winning_bucket}")
    brier = sum(
        (probability - float(label == winning_bucket)) ** 2
        for label, probability in by_bucket.items()
    )
    winner_probability = by_bucket[winning_bucket]
    top_bucket = max(by_bucket, key=lambda label: (by_bucket[label], label))
    return DistributionReplayScore(
        brier_score=round(brier, 8),
        log_loss=round(-math.log(max(winner_probability, 1e-12)), 8),
        winning_bucket_probability=winner_probability,
        top_bucket=top_bucket,
        top_bucket_probability=by_bucket[top_bucket],
        top_bucket_hit=top_bucket == winning_bucket,
    )


def _candidate(
    probabilities: list[BucketProbability] | list[ShadowBucketProbability],
    market: WeatherMarketSnapshot,
    entry_edge: float,
    assumed_fee_rate: float | None,
    blocked_bucket_labels: set[str],
) -> ReplayCandidate:
    by_bucket = {item.bucket_label: item.probability for item in probabilities}
    choices = []
    for quote in market.quotes:
        ask = quote.yes_book.best_ask
        fee_rate = assumed_fee_rate if assumed_fee_rate is not None else quote.taker_fee_rate
        if (
            not quote.accepting_orders
            or ask is None
            or fee_rate is None
            or quote.bucket.label not in by_bucket
            or quote.bucket.label in blocked_bucket_labels
        ):
            continue
        fee = _fee(fee_rate, ask)
        net_edge = by_bucket[quote.bucket.label] - ask - fee
        choices.append((net_edge, quote.bucket.label, ask, fee_rate))
    if not choices:
        return ReplayCandidate()
    net_edge, bucket, ask, fee_rate = max(choices)
    if net_edge < entry_edge:
        return ReplayCandidate(net_edge=round(net_edge, 8))
    return ReplayCandidate(
        bucket_label=bucket,
        net_edge=round(net_edge, 8),
        executable_ask=ask,
        fee_rate=fee_rate,
    )


def _unresolved_corridor_labels(corridor) -> set[str]:
    if (
        corridor is not None
        and len(corridor.bucket_labels) > 1
        and not corridor.exact_bucket_resolved
    ):
        return set(corridor.bucket_labels)
    return set()


def _simulate_strategy(
    points: list[ForecastReplayPoint],
    markets: list[WeatherMarketSnapshot],
    *,
    winner_kind: str,
    entry_edge: float,
    assumed_fee_rate: float | None,
) -> StrategyFrictionResult:
    candidates = [
        point.base_candidate if winner_kind == "base" else point.shadow_candidate
        for point in points
    ]
    cash = 0.0
    fees = 0.0
    current: str | None = None
    entries = exits = switches = unavailable = recommendation_changes = 0
    previous_target: str | None = None
    has_previous_target = False
    for point, market, candidate in zip(points, markets, candidates):
        assert candidate is not None
        target = candidate.bucket_label
        if has_previous_target and target != previous_target:
            recommendation_changes += 1
        if target != previous_target or not has_previous_target:
            previous_target = target
            has_previous_target = True
        if target == current:
            continue
        old = current
        if old is not None:
            old_quote = _quote(market, old)
            bid = old_quote.yes_book.best_bid
            fee_rate = (
                assumed_fee_rate
                if assumed_fee_rate is not None
                else old_quote.taker_fee_rate
            )
            if bid is None or fee_rate is None:
                unavailable += 1
                continue
            exit_fee = _fee(fee_rate, bid)
            cash += bid - exit_fee
            fees += exit_fee
            exits += 1
            current = None
        if target is not None:
            quote = _quote(market, target)
            ask = quote.yes_book.best_ask
            fee_rate = candidate.fee_rate
            if ask is None or fee_rate is None:
                unavailable += 1
                continue
            entry_fee = _fee(fee_rate, ask)
            cash -= ask + entry_fee
            fees += entry_fee
            entries += 1
            current = target
            if old is not None:
                switches += 1
    final_won = None
    if current is not None:
        final_won = current == points[-1].winning_bucket
        cash += float(final_won)
    return StrategyFrictionResult(
        entry_edge=entry_edge,
        recommendation_changes=recommendation_changes,
        executed_entries=entries,
        executed_exits=exits,
        executed_switches=switches,
        unavailable_execution_count=unavailable,
        total_fees=round(fees, 8),
        realized_pnl_per_one_share=round(cash, 8),
        final_bucket=current,
        final_bucket_won=final_won,
    )


def _quote(market: WeatherMarketSnapshot, label: str) -> WeatherMarketQuote:
    for quote in market.quotes:
        if quote.bucket.label == label:
            return quote
    raise ValueError(f"market snapshot is missing bucket: {label}")


def _fee(rate: float, price: float) -> float:
    return rate * price * (1 - price)


def _direction_flips(points: list[ForecastReplayPoint]) -> int:
    directions = [
        point.shadow_direction
        for point in points
        if point.shadow_direction in {"WARM", "COLD"}
    ]
    return sum(left != right for left, right in zip(directions, directions[1:]))


def _mean(values: list[float]) -> float | None:
    return round(sum(values) / len(values), 8) if values else None


def _difference(left: float | None, right: float | None) -> float | None:
    return round(left - right, 8) if left is not None and right is not None else None


def _top_label_calibration(
    scores: list[DistributionReplayScore], bins: int = 10
) -> tuple[list[CalibrationBin], float | None]:
    calibration_bins = []
    weighted_gap = 0.0
    for index in range(bins):
        lower = index / bins
        upper = (index + 1) / bins
        members = [
            score
            for score in scores
            if lower <= score.top_bucket_probability < upper
            or (
                index == bins - 1
                and score.top_bucket_probability == 1.0
            )
        ]
        confidences = [score.top_bucket_probability for score in members]
        hit_rate = _mean([float(score.top_bucket_hit) for score in members])
        mean_confidence = _mean(confidences)
        calibration_bins.append(
            CalibrationBin(
                lower_inclusive=lower,
                upper_inclusive=upper,
                count=len(members),
                mean_confidence=mean_confidence,
                observed_hit_rate=hit_rate,
            )
        )
        if members and mean_confidence is not None and hit_rate is not None:
            weighted_gap += len(members) * abs(mean_confidence - hit_rate)
    return calibration_bins, round(weighted_gap / len(scores), 8) if scores else None
