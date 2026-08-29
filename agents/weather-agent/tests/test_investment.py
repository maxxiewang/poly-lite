from datetime import date, datetime, timezone

import pytest

from weather_agent.investment import (
    InvestmentRepository,
    InvestmentAction,
    InvestmentProposal,
    TradeSide,
    TradePolicyConfig,
    evaluate_investment_proposal,
    freeze_forecast_for_market,
)
from weather_agent.models import (
    EvidenceItem,
    EvidencePackage,
    HeatingPhase,
    PathTendency,
    Predictability,
    WeatherSignal,
)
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
    assert forecast.primary_corridor.bucket_labels == ["98-99°F"]
    assert forecast.primary_corridor.exact_bucket_resolved is True


def test_adjacent_primary_corridor_blocks_single_bucket_trade_on_both_sides() -> None:
    market = _four_bucket_market()
    samples = [36.3] * 5 + [36.8] * 18 + [38.0] * 23 + [39.0] * 17
    forecast = freeze_forecast_for_market(
        _signal(), market, samples, nwp_ready=True, calibration_ready=True
    )

    assert forecast.primary_corridor.bucket_labels == ["98-99°F", "100-101°F"]
    assert forecast.primary_corridor.probability == pytest.approx(41 / 63)
    assert forecast.primary_corridor.exact_bucket_resolved is False

    for side in (TradeSide.YES, TradeSide.NO):
        proposal = InvestmentProposal(
            bucket_label="100-101°F",
            side=side,
            recommended_action=InvestmentAction.ENTER,
            thesis="A raw single-bucket divergence appears large.",
            why_now="The market differs from the unresolved adjacent corridor.",
        )
        result = evaluate_investment_proposal(
            forecast, market, proposal, fee_rate=0.05, confirmations=2
        )
        assert result.action is InvestmentAction.WATCH
        assert "ADJACENT_BUCKET_RESOLUTION_INSUFFICIENT" in result.rejection_reasons


def test_unresolved_corridor_does_not_block_a_bucket_outside_the_corridor() -> None:
    market = _four_bucket_market()
    forecast = freeze_forecast_for_market(
        _signal(),
        market,
        [36.3] * 5 + [36.8] * 18 + [38.0] * 23 + [39.0] * 17,
        nwp_ready=True,
        calibration_ready=True,
    )
    proposal = InvestmentProposal(
        bucket_label="102°F or higher",
        side=TradeSide.NO,
        recommended_action=InvestmentAction.ENTER,
        thesis="The forecast corridor rejects the outer hot tail.",
        why_now="The executable price remains below calibrated fair value.",
    )

    result = evaluate_investment_proposal(
        forecast, market, proposal, fee_rate=0.05, confirmations=2
    )

    assert "ADJACENT_BUCKET_RESOLUTION_INSUFFICIENT" not in result.rejection_reasons
    assert result.action is InvestmentAction.ENTER


def test_old_forecast_without_corridor_is_recomputed_before_policy_evaluation() -> None:
    market = _four_bucket_market()
    current = freeze_forecast_for_market(
        _signal(),
        market,
        [36.3] * 5 + [36.8] * 18 + [38.0] * 23 + [39.0] * 17,
        nwp_ready=True,
        calibration_ready=True,
    )
    payload = current.model_dump(mode="json", exclude={"primary_corridor"})
    legacy = type(current).model_validate(payload)
    assert legacy.primary_corridor is None
    proposal = InvestmentProposal(
        bucket_label="100-101°F",
        side=TradeSide.NO,
        recommended_action=InvestmentAction.ENTER,
        thesis="Legacy raw edge.",
        why_now="Legacy forecast lacks the persisted corridor field.",
    )

    result = evaluate_investment_proposal(
        legacy, market, proposal, fee_rate=0.05, confirmations=2
    )

    assert "ADJACENT_BUCKET_RESOLUTION_INSUFFICIENT" in result.rejection_reasons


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


def test_hot_mechanism_creates_non_executable_warm_shadow_distribution() -> None:
    market = _market()
    signal = _signal().model_copy(update={"path_tendency": PathTendency.HOT})
    samples = [36.3] * 20 + [37.2] * 20 + [38.0] * 20

    forecast = freeze_forecast_for_market(
        signal, market, samples, evidence=_mechanism_evidence()
    )

    shadow = forecast.shadow_adjustment
    assert shadow is not None
    assert shadow.direction == "WARM"
    assert shadow.strength == "MODERATE"
    assert shadow.calibrated is False
    assert shadow.execution_eligible is False
    baseline_hot = forecast.bucket_probabilities[-1].probability
    shadow_hot = shadow.bucket_probabilities[-1].probability
    assert shadow_hot > baseline_hot


def test_upstream_boundary_overrides_hot_signal_in_shadow_only() -> None:
    market = _market()
    signal = _signal().model_copy(update={"path_tendency": PathTendency.HOT})
    samples = [36.3] * 20 + [37.2] * 20 + [38.0] * 20

    forecast = freeze_forecast_for_market(
        signal, market, samples, evidence=_mechanism_evidence(boundary=True)
    )

    shadow = forecast.shadow_adjustment
    assert shadow is not None
    assert shadow.direction == "COLD"
    assert shadow.strength == "STRONG"
    assert "UPSTREAM_COLD_MOIST_BOUNDARY" in shadow.reason_codes
    assert shadow.bucket_probabilities[-1].probability < 1 / 3
    # Formal fair probabilities remain the unadjusted historical distribution.
    assert forecast.bucket_probabilities[-1].probability == 1 / 3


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


def _mechanism_evidence(*, boundary: bool = False) -> EvidencePackage:
    def item(group: str, values: dict) -> EvidenceItem:
        return EvidenceItem(
            evidence_id=group,
            source="fixture",
            source_group=group,
            observed_at=AT,
            available_at=AT,
            summary=group,
            values=values,
        )

    return EvidencePackage(
        station="KDAL",
        as_of=AT,
        items=[
            item(
                "upstream_surface_network",
                {"boundary_risk": "ELEVATED" if boundary else "NOT_DETECTED"},
            ),
            item(
                "heating_chain_features",
                {"latest_precipitation_reported": False},
            ),
            item(
                "recovery_capacity",
                {"capacity": "HIGH", "hot_breakout_potential": "HIGH"},
            ),
            item("forecast_context", {"hazard_codes": []}),
        ],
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


def _four_bucket_market() -> WeatherMarketSnapshot:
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
        event_id="event-four",
        event_slug="dallas-four",
        event_title="Dallas high",
        event_url="https://polymarket.com/event/dallas-four",
        captured_at=AT,
        quotes=[
            quote("96-97°F", None, 97, 0.04, 0.97),
            quote("98-99°F", 98, 99, 0.25, 0.78),
            quote("100-101°F", 100, 101, 0.64, 0.39),
            quote("102°F or higher", 102, None, 0.45, 0.50),
        ],
    )
