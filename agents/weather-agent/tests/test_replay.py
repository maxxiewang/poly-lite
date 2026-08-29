from datetime import date, datetime, timedelta, timezone

import pytest

from weather_agent.investment import (
    BucketProbability,
    FrozenWeatherForecast,
    ShadowBucketProbability,
    ShadowDistributionAdjustment,
)
from weather_agent.models import Predictability
from weather_agent.polymarket_market import (
    OrderBookSnapshot,
    TemperatureBucket,
    WeatherMarketQuote,
    WeatherMarketSnapshot,
)
from weather_agent.replay import (
    ReplayRepository,
    VerifiedSettlement,
    replay_frozen_forecasts,
    summarize_replay_reports,
)


UTC = timezone.utc
DAY = date(2026, 8, 28)
AT = datetime(2026, 8, 28, 15, 0, tzinfo=UTC)
LABELS = ["96-97°F", "98-99°F", "100-101°F"]


def test_replay_scores_base_and_shadow_and_simulates_switch_friction() -> None:
    forecasts = [
        _forecast(AT, [0.2, 0.3, 0.5], [0.1, 0.2, 0.7], "WARM"),
        _forecast(
            AT + timedelta(minutes=30),
            [0.1, 0.7, 0.2],
            [0.1, 0.3, 0.6],
            "COLD",
        ),
    ]
    markets = [
        _market(AT + timedelta(minutes=1)),
        _market(AT + timedelta(minutes=31)),
    ]

    report = replay_frozen_forecasts(
        forecasts, markets, _settlement(), entry_edge=0.08
    )

    assert report.paired_forecasts == 2
    assert report.points[0].winning_bucket == "100-101°F"
    assert report.points[0].shadow_score.winning_bucket_probability == 0.7
    assert report.shadow_minus_base_brier < 0
    assert report.shadow_minus_base_log_loss < 0
    assert report.shadow_direction_flips == 1
    assert report.base_strategy.executed_switches == 1
    assert report.base_strategy.total_fees > 0
    assert report.base_strategy.realized_pnl_per_one_share < 0


def test_replay_never_pairs_a_market_snapshot_that_precedes_freeze() -> None:
    report = replay_frozen_forecasts(
        [_forecast(AT, [0.2, 0.3, 0.5], None)],
        [_market(AT - timedelta(seconds=1))],
        _settlement(),
    )

    assert report.paired_forecasts == 0
    assert report.skipped_forecasts == 1
    assert "MARKET_SNAPSHOT_NOT_AVAILABLE_IN_WINDOW" in report.skipped_reasons[0]


def test_verified_settlement_cannot_be_silently_replaced(tmp_path) -> None:
    repository = ReplayRepository(tmp_path / "replay.sqlite3")
    settlement = _settlement()

    repository.save_settlement(settlement)
    repository.save_settlement(
        settlement.model_copy(update={"verified_at": AT + timedelta(hours=1)})
    )
    report = replay_frozen_forecasts(
        [_forecast(AT, [0.2, 0.3, 0.5], None)],
        [_market(AT + timedelta(minutes=1))],
        settlement,
    )
    assert repository.save_report(report) > 0
    assert repository.list_reports("KDAL") == [report]

    with pytest.raises(ValueError, match="different verified settlement"):
        repository.save_settlement(
            settlement.model_copy(update={"high_temperature_c": 39.0})
        )


def test_summary_uses_latest_report_per_day_and_builds_calibration_bins() -> None:
    report = replay_frozen_forecasts(
        [_forecast(AT, [0.2, 0.3, 0.5], [0.1, 0.2, 0.7], "WARM")],
        [_market(AT + timedelta(minutes=1))],
        _settlement(),
    )
    replacement = report.model_copy(
        update={"generated_at": report.generated_at + timedelta(seconds=1)}
    )

    summary = summarize_replay_reports([report, replacement], "KDAL")

    assert summary.settled_days == 1
    assert summary.forecast_points == 1
    assert sum(item.count for item in summary.base_calibration_bins) == 1
    assert summary.base_top_label_ece == 0.5
    assert summary.shadow_top_label_ece == 0.3


def _forecast(
    at: datetime,
    base: list[float],
    shadow: list[float] | None,
    direction: str = "NEUTRAL",
) -> FrozenWeatherForecast:
    return FrozenWeatherForecast(
        forecast_id=f"KDAL:{at.strftime('%H%M')}",
        station="KDAL",
        local_date=DAY,
        frozen_at=at,
        weather_signal_eligible=True,
        predictability=Predictability.HIGH,
        sample_days=100,
        bucket_probabilities=[
            BucketProbability(bucket_label=label, probability=value, sample_count=0)
            for label, value in zip(LABELS, base)
        ],
        shadow_adjustment=(
            ShadowDistributionAdjustment(
                direction=direction,
                strength="MILD",
                uncertainty="UNCHANGED",
                effective_sample_size=90,
                bucket_probabilities=[
                    ShadowBucketProbability(
                        bucket_label=label, probability=value, sample_weight=value
                    )
                    for label, value in zip(LABELS, shadow)
                ],
            )
            if shadow is not None
            else None
        ),
    )


def _market(captured_at: datetime) -> WeatherMarketSnapshot:
    bounds = [(None, 97), (98, 99), (100, None)]
    asks = [0.15, 0.25, 0.40]
    quotes = []
    for label, (lower, upper), ask in zip(LABELS, bounds, asks):
        quotes.append(
            WeatherMarketQuote(
                market_id=label,
                question=label,
                slug=label,
                bucket=TemperatureBucket(
                    label=label,
                    unit="F",
                    lower_inclusive=lower,
                    upper_inclusive=upper,
                ),
                yes_token_id=f"yes-{label}",
                no_token_id=f"no-{label}",
                yes_book=OrderBookSnapshot(
                    token_id=f"yes-{label}",
                    best_bid=ask - 0.04,
                    best_ask=ask,
                ),
                no_book=OrderBookSnapshot(
                    token_id=f"no-{label}", best_bid=0.50, best_ask=0.55
                ),
                taker_fee_rate=0.02,
                accepting_orders=True,
            )
        )
    return WeatherMarketSnapshot(
        station="KDAL",
        city_name="Dallas",
        local_date=DAY,
        event_id="event",
        event_slug="dallas",
        event_title="Dallas high",
        event_url="https://polymarket.com/event/dallas",
        captured_at=captured_at,
        quotes=quotes,
    )


def _settlement() -> VerifiedSettlement:
    return VerifiedSettlement(
        station="KDAL",
        local_date=DAY,
        high_temperature_c=38.0,
        source="verified settlement fixture",
        verified_at=AT + timedelta(days=1),
    )
