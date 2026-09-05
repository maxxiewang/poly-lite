"""Independent position-fuse exit decision for an already-held NO position.

This is deliberately a separate, single-call flow from the weather signal
analysis chain. Next.js submits structured facts (the position, the current
latch state and the latest SPECI evidence); Python composes the prompt, runs a
single no-tool structured model call with bounded reconnect retries, and applies
the deterministic fail-safe default (exit) when the model is unavailable.

The model only decides whether a SPECI shock materially invalidates the current
NO thesis. It must not guess airport facts, fetch data, or change the trigger
thresholds. Order placement remains entirely in Next.js.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Awaitable, Callable
from enum import Enum
from typing import Any

from agents import Agent, ModelSettings, Runner
from pydantic import BaseModel, ConfigDict, Field, model_validator

from weather_agent.config import LLMConfig
from weather_agent.llm_resilience import run_with_transient_model_retry
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.structured_output import compatible_agent_output_type


class FuseDecisionAction(str, Enum):
    EXIT = "exit"
    HOLD = "hold"


class FusePositionSnapshot(BaseModel):
    """Frozen facts about the held position supplied by Next.js."""

    model_config = ConfigDict(extra="forbid")

    asset_id: str = Field(min_length=1)
    bucket_label: str = Field(min_length=1)
    size: float = Field(gt=0)
    average_price: float = Field(ge=0)
    current_price: float = Field(ge=0)
    expires_at: str | None = Field(default=None, min_length=1)


class FuseMarketState(BaseModel):
    """Current executable book and fuse latch at decision time."""

    model_config = ConfigDict(extra="forbid")

    best_bid: float | None = None
    best_ask: float | None = None
    fused: bool = False


class FuseSpeciContext(BaseModel):
    """Frozen deterministic facts for one position-risk question.

    The name is retained for HTTP compatibility with the existing SPECI client.
    ``risk_type`` makes the trigger explicit, allowing the same narrow contract
    to assess an abnormal METAR or a three-source thesis invalidation. Python
    does not discover the trigger or recompute its thresholds.
    """

    model_config = ConfigDict(extra="forbid")

    speci_count: int = Field(ge=0)
    count_threshold: int = Field(ge=1)
    is_bucket_shift: bool = False
    previous_prediction_c: float | None = None
    current_prediction_c: float | None = None
    trigger_type: str = Field(default="SPECI_NEW", min_length=1)
    latest_report: str = Field(min_length=1)
    risk_type: str = Field(default="speci_impact", min_length=1)
    trigger_reason: str | None = Field(default=None)
    frozen_facts: dict[str, Any] = Field(default_factory=dict)


class FuseDecisionRequest(BaseModel):
    """Stable external contract for one fuse exit decision."""

    model_config = ConfigDict(extra="forbid")

    request_id: str = Field(min_length=1, max_length=200)
    station: str = Field(min_length=1)
    city_name: str = Field(min_length=1)
    local_date: str = Field(min_length=1)
    position: FusePositionSnapshot
    market: FuseMarketState
    speci: FuseSpeciContext


class FuseDecision(BaseModel):
    """The only business output exposed to the calling application."""

    model_config = ConfigDict(extra="forbid")

    action: FuseDecisionAction
    reason: str = Field(min_length=1)
    recheck_in_minutes: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def action_recheck_consistency(self) -> "FuseDecision":
        # HOLD may recheck after N minutes, or hold indefinitely (recheck null).
        if self.action is FuseDecisionAction.EXIT and self.recheck_in_minutes is not None:
            raise ValueError("an EXIT decision cannot request a recheck")
        return self


def build_fuse_decision_prompt(request: FuseDecisionRequest) -> str:
    return """You are a position risk assistant. Decide whether the current NO
position should be sold because of the supplied frozen risk event. You are
given deterministic facts; you have no tools and must not fetch data, guess
airport facts, revise trigger thresholds, or create trading rules.

Answer only the given structured decision. Decide EXIT when the supplied event
materially invalidates the current NO thesis (for example it makes the
temperature clearly move into the held bucket, makes the three-source thesis
invalid, or is a persistent change rather than a transient blip). Decide HOLD
only when the supplied event does not materially invalidate the position. A
HOLD may either wait a number of minutes before rechecking
(recheck_in_minutes set) or hold indefinitely without a further recheck
(recheck_in_minutes null).

Facts:
{payload}""".format(payload=json.dumps(request.model_dump(mode="json"), ensure_ascii=False))


def _default_exit(reason: str) -> FuseDecision:
    return FuseDecision(
        action=FuseDecisionAction.EXIT,
        reason=f"熔断决策模型不可用，按兜底规则退出：{reason}",
        recheck_in_minutes=None,
    )


class CityFuseAction(str, Enum):
    FUSE = "fuse"
    PASS = "pass"


class CityFuseDecisionRequest(BaseModel):
    """Stable external contract for one city-level SPECI fuse decision."""

    model_config = ConfigDict(extra="forbid")

    request_id: str = Field(min_length=1, max_length=200)
    station: str = Field(min_length=1)
    city_name: str = Field(min_length=1)
    local_date: str = Field(min_length=1)
    speci: FuseSpeciContext


class CityFuseDecision(BaseModel):
    """Whether a SPECI shock should stop this city's buying for the day."""

    model_config = ConfigDict(extra="forbid")

    action: CityFuseAction
    reason: str = Field(min_length=1)
    recheck_in_minutes: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def action_recheck_consistency(self) -> "CityFuseDecision":
        if self.action is CityFuseAction.FUSE and self.recheck_in_minutes is not None:
            raise ValueError("a FUSE decision cannot request a recheck")
        return self


def build_city_fuse_decision_prompt(request: CityFuseDecisionRequest) -> str:
    return """You are a city-level weather risk gatekeeper. Decide whether the
supplied frozen risk event should stop today's buying for this city. You are
given deterministic facts; you have no tools and must not fetch data, guess
airport facts, revise trigger thresholds, or create trading rules.

Answer only the given structured decision. Decide FUSE when the supplied event
indicates a persistent or material change (for example the temperature clearly
crosses a trading bucket, the three-source thesis is invalid, or repeated
reports show the situation is unstable). Decide PASS only when the supplied
event does not materially change the city-level entry thesis. A PASS may either
wait a number of minutes before rechecking (recheck_in_minutes set) or pass
indefinitely without a further recheck (recheck_in_minutes null).

Facts:
{payload}""".format(payload=json.dumps(request.model_dump(mode="json"), ensure_ascii=False))


def _default_city_fuse(reason: str) -> CityFuseDecision:
    return CityFuseDecision(
        action=CityFuseAction.FUSE,
        reason=f"城市熔断决策模型不可用，按兜底规则熔断：{reason}",
        recheck_in_minutes=None,
    )


class OpenAICityFuseDecisionAnalyst:
    """Single structured city-fuse call with reconnect retries and fail-safe fuse."""

    def __init__(
        self,
        base_analyst: OpenAIWeatherAnalyst,
        *,
        reconnect_attempts: int = 2,
        reconnect_backoff_seconds: float = 1.0,
        run_agent: Callable[..., Awaitable[Any]] | None = None,
    ) -> None:
        if reconnect_attempts < 1:
            raise ValueError("city fuse reconnect_attempts must be positive")
        self.base_analyst = base_analyst
        self.reconnect_attempts = reconnect_attempts
        self.reconnect_backoff_seconds = reconnect_backoff_seconds
        self.run_agent = run_agent or Runner.run

    @classmethod
    def from_config(
        cls,
        config: LLMConfig,
        *,
        reconnect_attempts: int = 2,
        model_override: str | None = None,
    ) -> "OpenAICityFuseDecisionAnalyst":
        analyst = OpenAIWeatherAnalyst.from_config(config, model_override=model_override)
        return cls(analyst, reconnect_attempts=reconnect_attempts)

    def build_agent(self) -> Agent:
        return Agent(
            name="City Fuse Decision Analyst",
            instructions=(
                "Decide FUSE or PASS for a city given a SPECI shock. "
                "Return only the structured CityFuseDecision; never guess airport facts."
            ),
            model=self.base_analyst.model,
            model_settings=self.base_analyst.model_settings,
            output_type=compatible_agent_output_type(
                CityFuseDecision, base_url=self.base_analyst.base_url
            ),
        )

    async def decide(self, request: CityFuseDecisionRequest) -> CityFuseDecision:
        payload = build_city_fuse_decision_prompt(request)
        last_error: str | None = None
        total_attempts = 1 + self.reconnect_attempts
        for attempt in range(total_attempts):
            try:
                result = await run_with_transient_model_retry(
                    lambda: self.run_agent(
                        self.build_agent(),
                        input=payload,
                        max_turns=1,
                    ),
                    max_attempts=self.base_analyst.stage_max_attempts,
                    backoff_seconds=self.base_analyst.stage_retry_backoff_seconds,
                )
                decision = result.final_output
                if not isinstance(decision, CityFuseDecision):
                    raise TypeError("Agents SDK returned an unexpected city fuse output")
                return decision
            except asyncio.CancelledError:
                raise
            except Exception as error:
                last_error = type(error).__name__
                if attempt < total_attempts - 1:
                    await asyncio.sleep(self.reconnect_backoff_seconds)
        return _default_city_fuse(last_error or "unknown")


class OpenAIFuseDecisionAnalyst:
    """Single structured model call with reconnect retries and a fail-safe exit."""

    def __init__(
        self,
        base_analyst: OpenAIWeatherAnalyst,
        *,
        reconnect_attempts: int = 2,
        reconnect_backoff_seconds: float = 1.0,
        run_agent: Callable[..., Awaitable[Any]] | None = None,
    ) -> None:
        if reconnect_attempts < 1:
            raise ValueError("fuse reconnect_attempts must be positive")
        self.base_analyst = base_analyst
        self.reconnect_attempts = reconnect_attempts
        self.reconnect_backoff_seconds = reconnect_backoff_seconds
        self.run_agent = run_agent or Runner.run

    @classmethod
    def from_config(
        cls,
        config: LLMConfig,
        *,
        reconnect_attempts: int = 2,
        model_override: str | None = None,
    ) -> "OpenAIFuseDecisionAnalyst":
        analyst = OpenAIWeatherAnalyst.from_config(config, model_override=model_override)
        return cls(analyst, reconnect_attempts=reconnect_attempts)

    def build_agent(self) -> Agent:
        return Agent(
            name="Position Fuse Decision Analyst",
            instructions=(
                "Decide EXIT or HOLD for a held NO position given a SPECI shock. "
                "Return only the structured FuseDecision; never guess airport facts."
            ),
            model=self.base_analyst.model,
            model_settings=self.base_analyst.model_settings,
            output_type=compatible_agent_output_type(
                FuseDecision, base_url=self.base_analyst.base_url
            ),
        )

    async def decide(self, request: FuseDecisionRequest) -> FuseDecision:
        payload = build_fuse_decision_prompt(request)
        last_error: str | None = None
        total_attempts = 1 + self.reconnect_attempts
        for attempt in range(total_attempts):
            try:
                result = await run_with_transient_model_retry(
                    lambda: self.run_agent(
                        self.build_agent(),
                        input=payload,
                        max_turns=1,
                    ),
                    max_attempts=self.base_analyst.stage_max_attempts,
                    backoff_seconds=self.base_analyst.stage_retry_backoff_seconds,
                )
                decision = result.final_output
                if not isinstance(decision, FuseDecision):
                    raise TypeError("Agents SDK returned an unexpected fuse output")
                return decision
            except asyncio.CancelledError:
                raise
            except Exception as error:
                last_error = type(error).__name__
                if attempt < total_attempts - 1:
                    await asyncio.sleep(self.reconnect_backoff_seconds)
        return _default_exit(last_error or "unknown")
