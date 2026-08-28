from datetime import date, datetime, timezone

from weather_agent.investment import (
    InvestmentRepository,
    InvestmentAction,
    InvestmentProposal,
    TradeSide,
    TradePolicyConfig,
    evaluate_investment_proposal,
    freeze_forecast_for_market,
)
from weather_agent.models import HeatingPhase, PathTendency, Predictability, WeatherSignal
from weather_agent.polymarket_market import (
    OrderBookSnapshot,
    TemperatureBucket,
    WeatherMarketQuote,
    WeatherMarketSnapshot,
)


UTC = timezone.utc
AT = datetime(2026, 8, 28, 15, 0, tzinfo=UTC)


def test_market_blind_samples_are_bucketed_using_integer_fahrenheit_rules() -> None:
    market = _market()
    signal = _signal()

    forecast = freeze_forecast_for_market(
        signal,
        market,
        [36.3, 36.8, 37.0, 37.4, 38.0],
    )

    probabilities = {
        item.bucket_label: item.probability for item in forecast.bucket_probabilities
    }
    assert probabilities == {"96-97°F": 0.2, "98-99°F": 0.6, "100-101°F": 0.2}
    assert forecast.market_blind is True


def test_policy_keeps_large_raw_edge_on_watch_until_formal_gates_pass() -> None:
    market = _market()
    forecast = freeze_forecast_for_market(
        _signal(),
        market,
        [36.8] * 35 + [37.4] * 15 + [38.0] * 13,
    )
    proposal = InvestmentProposal(
        bucket_label="100-101°F",
        side=TradeSide.NO,
        recommended_action=InvestmentAction.ENTER,
        thesis="The market overweights the hot bucket.",
        why_now="The frozen weather distribution differs from the executable book.",
        invalidation_conditions=["Subsequent NWP supports the hot bucket."],
    )

    signal = evaluate_investment_proposal(
        forecast,
        market,
        proposal,
        fee_rate=None,
        confirmations=1,
    )

    assert signal.fair_probability == round(1 - 13 / 63, 6)
    assert signal.executable_price == 0.39
    assert signal.gross_edge > 0.40
    assert signal.action is InvestmentAction.WATCH
    assert signal.trade_signal_eligible is False
    assert "NWP_NOT_READY" in signal.rejection_reasons
    assert "PROBABILITY_CALIBRATION_NOT_READY" in signal.rejection_reasons
    assert "FEE_RATE_MISSING" in signal.rejection_reasons
    assert "SIGNAL_CONFIRMATIONS_INSUFFICIENT" in signal.rejection_reasons


def test_policy_emits_enter_only_after_all_gates_pass() -> None:
    market = _market()
    forecast = freeze_forecast_for_market(
        _signal(),
        market,
        [36.8] * 40 + [37.4] * 10 + [38.0] * 13,
        nwp_ready=True,
        calibration_ready=True,
    )
    proposal = InvestmentProposal(
        bucket_label="100-101°F",
        side=TradeSide.NO,
        recommended_action=InvestmentAction.ENTER,
        thesis="Multiple independent inputs reject the market-leading bucket.",
        why_now="The edge persists after calibration and costs.",
    )

    result = evaluate_investment_proposal(
        forecast,
        market,
        proposal,
        fee_rate=0.05,
        confirmations=2,
    )

    assert result.action is InvestmentAction.ENTER
    assert result.trade_signal_eligible is True
    assert result.rejection_reasons == []
    assert result.net_edge is not None and result.net_edge > 0.08


def test_station_policy_can_treat_nwp_as_non_blocking_context() -> None:
    market = _market()
    forecast = freeze_forecast_for_market(
        _signal(),
        market,
        [36.8] * 40 + [37.4] * 10 + [38.0] * 13,
        calibration_ready=True,
    )
    proposal = InvestmentProposal(
        bucket_label="100-101°F",
        side=TradeSide.NO,
        recommended_action=InvestmentAction.ENTER,
        thesis="Observed heating chain is sufficient without NWP.",
        why_now="The station policy treats NWP as context.",
    )

    result = evaluate_investment_proposal(
        forecast,
        market,
        proposal,
        fee_rate=0.05,
        confirmations=2,
        config=TradePolicyConfig(require_nwp=False),
    )

    assert "NWP_NOT_READY" not in result.rejection_reasons
    assert result.trade_signal_eligible is True


def test_investment_repository_persists_frozen_forecast_and_signal(tmp_path) -> None:
    market = _market()
    forecast = freeze_forecast_for_market(
        _signal(), market, [36.8] * 40 + [37.4] * 10 + [38.0] * 13
    )
    proposal = InvestmentProposal(
        bucket_label="100-101°F",
        side=TradeSide.NO,
        recommended_action=InvestmentAction.WATCH,
        thesis="Candidate edge only.",
        why_now="Market differs from the frozen forecast.",
    )
    trade_signal = evaluate_investment_proposal(
        forecast, market, proposal, fee_rate=0.05, confirmations=1
    )
    repository = InvestmentRepository(tmp_path / "investment.sqlite3")

    repository.save_forecast(forecast)
    signal_id = repository.save_trade_signal(trade_signal)

    assert signal_id > 0
    assert repository.latest_trade_signal("KDAL", date(2026, 8, 28)) == trade_signal


def _signal() -> WeatherSignal:
    return WeatherSignal(
        path_tendency=PathTendency.BASELINE,
        heating_phase=HeatingPhase.RECOVERING,
        predictability=Predictability.HIGH,
        supporting_evidence_ids=["metar"],
        rationale="Heating remains near baseline.",
        station="KDAL",
        as_of=AT,
        signal_eligible=True,
        policy_version="kdal-v1",
    )


def _market() -> WeatherMarketSnapshot:
    def quote(label, lower, upper, yes_ask, no_ask):
        return WeatherMarketQuote(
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
                token_id=f"yes-{label}", best_bid=yes_ask - 0.02, best_ask=yes_ask
            ),
            no_book=OrderBookSnapshot(
                token_id=f"no-{label}", best_bid=no_ask - 0.02, best_ask=no_ask
            ),
            accepting_orders=True,
        )

    return WeatherMarketSnapshot(
        station="KDAL",
        city_name="Dallas",
        local_date=date(2026, 8, 28),
        event_id="event",
        event_slug="dallas",
        event_title="Dallas high",
        event_url="https://polymarket.com/event/dallas",
        captured_at=AT,
        quotes=[
            quote("96-97°F", None, 97, 0.02, 0.99),
            quote("98-99°F", 98, 99, 0.28, 0.75),
            quote("100-101°F", 100, None, 0.65, 0.39),
        ],
    )
