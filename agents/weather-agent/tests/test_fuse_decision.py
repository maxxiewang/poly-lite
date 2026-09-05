import asyncio
from types import SimpleNamespace

import pytest

from weather_agent.fuse_decision import (
    CityFuseAction,
    CityFuseDecision,
    CityFuseDecisionRequest,
    FuseDecision,
    FuseDecisionAction,
    FuseDecisionRequest,
    FuseMarketState,
    FusePositionSnapshot,
    FuseSpeciContext,
    OpenAICityFuseDecisionAnalyst,
    OpenAIFuseDecisionAnalyst,
    build_city_fuse_decision_prompt,
    build_fuse_decision_prompt,
)
from weather_agent.openai_analyst import OpenAIWeatherAnalyst


def _request() -> FuseDecisionRequest:
    return FuseDecisionRequest(
        request_id="fuse-test",
        station="ZBAA",
        city_name="Beijing",
        local_date="2026-09-04",
        position=FusePositionSnapshot(
            asset_id="no-30",
            bucket_label="30C",
            size=5.0,
            average_price=0.85,
            current_price=0.82,
            expires_at="2026-09-04T23:59:59Z",
        ),
        market=FuseMarketState(best_bid=0.80, best_ask=0.83, fused=False),
        speci=FuseSpeciContext(
            speci_count=4,
            count_threshold=3,
            is_bucket_shift=True,
            previous_prediction_c=30.2,
            current_prediction_c=30.8,
            trigger_type="SPECI_NEW",
            latest_report="ZBAA 040900Z 18006KT 9999 TSRA SCT030CB 31/24 Q1008",
        ),
    )


def test_hold_may_be_indefinite_or_recheck() -> None:
    indefinite = FuseDecision(action=FuseDecisionAction.HOLD, reason="wait", recheck_in_minutes=None)
    assert indefinite.recheck_in_minutes is None
    scheduled = FuseDecision(action=FuseDecisionAction.HOLD, reason="wait", recheck_in_minutes=10)
    assert scheduled.recheck_in_minutes == 10
    with pytest.raises(ValueError):
        FuseDecision(action=FuseDecisionAction.EXIT, reason="go", recheck_in_minutes=10)


def test_exit_decision_rejects_recheck() -> None:
    decision = FuseDecision(action=FuseDecisionAction.EXIT, reason="invalidate")
    assert decision.recheck_in_minutes is None


def test_prompt_includes_speci_report_and_position() -> None:
    prompt = build_fuse_decision_prompt(_request())
    assert "ZBAA 040900Z" in prompt
    assert "no-30" in prompt
    assert "30C" in prompt


def test_fuse_context_preserves_generic_risk_identity() -> None:
    request = _request()
    request.speci.risk_type = "signal_condition_invalidated"
    request.speci.trigger_reason = "three-source floor entered held bucket"
    request.speci.frozen_facts = {"floor_temperature_c": 30, "bucket": "30C"}

    prompt = build_fuse_decision_prompt(request)

    assert "signal_condition_invalidated" in prompt
    assert "three-source floor entered held bucket" in prompt


def test_decide_returns_structured_output() -> None:
    async def fake_run(agent, *, input, max_turns):
        assert agent.tools == []
        return SimpleNamespace(
            final_output=FuseDecision(action=FuseDecisionAction.EXIT, reason="invalidated")
        )

    analyst = OpenAIFuseDecisionAnalyst(
        OpenAIWeatherAnalyst(model="test-model"), run_agent=fake_run
    )
    decision = asyncio.run(analyst.decide(_request()))
    assert decision.action is FuseDecisionAction.EXIT


def test_decide_fail_safe_exit_after_reconnects() -> None:
    calls = 0

    async def failing_run(agent, *, input, max_turns):
        nonlocal calls
        calls += 1
        raise RuntimeError("boom")

    analyst = OpenAIFuseDecisionAnalyst(
        OpenAIWeatherAnalyst(model="test-model"),
        reconnect_attempts=2,
        reconnect_backoff_seconds=0.0,
        run_agent=failing_run,
    )
    decision = asyncio.run(analyst.decide(_request()))
    # One initial attempt plus two reconnects, then fail-safe exit.
    assert calls == 3
    assert decision.action is FuseDecisionAction.EXIT
    assert "兜底" in decision.reason


def _city_request() -> CityFuseDecisionRequest:
    return CityFuseDecisionRequest(
        request_id="city-fuse-test",
        station="ZBAA",
        city_name="Beijing",
        local_date="2026-09-04",
        speci=FuseSpeciContext(
            speci_count=4,
            count_threshold=3,
            is_bucket_shift=True,
            previous_prediction_c=30.2,
            current_prediction_c=30.8,
            trigger_type="SPECI_NEW",
            latest_report="SPECI ZBAA 040900Z 18006KT 9999 TSRA SCT030CB 31/24 Q1008=",
        ),
    )


def test_city_fuse_rejects_recheck_on_fuse() -> None:
    with pytest.raises(ValueError):
        CityFuseDecision(action=CityFuseAction.FUSE, reason="go", recheck_in_minutes=10)


def test_city_fuse_pass_may_be_indefinite_or_recheck() -> None:
    assert CityFuseDecision(action=CityFuseAction.PASS, reason="wait").recheck_in_minutes is None
    assert CityFuseDecision(action=CityFuseAction.PASS, reason="wait", recheck_in_minutes=10).recheck_in_minutes == 10


def test_city_fuse_prompt_includes_speci_report() -> None:
    prompt = build_city_fuse_decision_prompt(_city_request())
    assert "SPECI ZBAA" in prompt


def test_city_fuse_decide_fail_safe_fuse_after_reconnects() -> None:
    calls = 0

    async def failing_run(agent, *, input, max_turns):
        nonlocal calls
        calls += 1
        raise RuntimeError("boom")

    analyst = OpenAICityFuseDecisionAnalyst(
        OpenAIWeatherAnalyst(model="test-model"),
        reconnect_attempts=2,
        reconnect_backoff_seconds=0.0,
        run_agent=failing_run,
    )
    decision = asyncio.run(analyst.decide(_city_request()))
    assert calls == 3
    assert decision.action is CityFuseAction.FUSE
    assert "兜底" in decision.reason
