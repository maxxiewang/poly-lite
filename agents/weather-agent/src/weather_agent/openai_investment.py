"""OpenAI Agents SDK adapter for the market-aware second-stage analyst."""

from __future__ import annotations

import json
from dataclasses import dataclass

from agents import Agent, ModelSettings, Runner

from weather_agent.config import LLMConfig
from weather_agent.investment import FrozenWeatherForecast, InvestmentProposal, TradeSignal
from weather_agent.models import WeatherSignal
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.polymarket_market import WeatherMarketSnapshot
from weather_agent.structured_output import compatible_agent_output_type


@dataclass(frozen=True)
class InvestmentHandoff:
    """Application-controlled handoff after the weather distribution is frozen."""

    weather_forecast: FrozenWeatherForecast
    weather_signal: WeatherSignal
    market_snapshot: WeatherMarketSnapshot
    previous_trade_signal: TradeSignal | None = None


def build_investment_instructions() -> str:
    return """You are the second-stage airport weather investment analyst.

The application has already frozen a market-blind weather probability
distribution. You must not alter, smooth, or invent those probabilities. Select
at most one candidate bucket and side using the frozen probabilities and the
actual executable ask prices. Your task is semantic: explain the information
edge, why it may exist now, the principal uncertainty, and observable
invalidation conditions. Python independently recomputes price, fees, edge,
eligibility, confirmations, and the final action after your proposal.

The forecast may also contain shadow_adjustment. It is an uncalibrated,
non-executable sensitivity analysis showing how weather mechanisms would tilt
the caller-supplied frozen samples. You may discuss it as uncertainty or research context, but
must use bucket_probabilities—not shadow_adjustment.bucket_probabilities—as the
formal fair probabilities and must never claim the shadow values are tradable.

The forecast also contains primary_corridor. It is the smallest contiguous set
of temperature buckets carrying at least 60% of the frozen probability. When it
contains multiple adjacent buckets and exact_bucket_resolved is false, the
weather model has identified a useful temperature corridor but has not resolved
the one- or two-degree market boundary. Recommend WATCH for every single-bucket
trade inside that corridor, on either YES or NO. In particular, do not turn the
inability to distinguish two adjacent central buckets into a NO thesis against
one of them. HOT/COLD describes a qualitative live path tendency; it does not by
itself imply the next hotter/colder market bucket.

Do not claim a formal trade merely because raw model-market divergence is
large. Treat missing calibration, missing fees, inadequate sample
size, stale books, or insufficient confirmations as reasons to recommend WATCH.
Avoid switching sides merely because adjacent bucket probabilities change
slightly. A previous trade signal is context for stability, not permission to
override the frozen forecast. Invalidation conditions must be side-aware: for
a NO thesis, weather moving farther outside the selected bucket supports the
thesis rather than invalidating it. State conditions that move probability into
the selected bucket or remove the executable price edge. Return only
InvestmentProposal."""


class OpenAIInvestmentAnalyst:
    def __init__(
        self,
        model,
        *,
        model_name: str,
        max_turns: int = 4,
        base_url: str | None = None,
        model_settings: ModelSettings | None = None,
    ) -> None:
        self.model = model
        self.model_name = model_name
        self.max_turns = max_turns
        self.base_url = base_url
        self.model_settings = model_settings or ModelSettings()

    @classmethod
    def from_config(
        cls, config: LLMConfig, *, model_override: str | None = None
    ) -> "OpenAIInvestmentAnalyst":
        analyst = OpenAIWeatherAnalyst.from_config(config, model_override=model_override)
        return cls(
            analyst.model,
            model_name=analyst.model_name,
            max_turns=min(analyst.max_turns, 4),
            base_url=analyst.base_url,
            model_settings=analyst.model_settings,
        )

    def build_agent(self) -> Agent:
        return Agent(
            name="Weather Investment Analyst",
            handoff_description=(
                "Analyze a frozen airport-temperature distribution against "
                "Polymarket executable quotes after weather analysis is complete."
            ),
            instructions=build_investment_instructions(),
            model=self.model,
            model_settings=self.model_settings,
            output_type=compatible_agent_output_type(
                InvestmentProposal, base_url=self.base_url
            ),
        )

    async def analyze(self, handoff: InvestmentHandoff) -> InvestmentProposal:
        payload = {
            "handoff_type": "FROZEN_WEATHER_TO_INVESTMENT",
            "weather_forecast": handoff.weather_forecast.model_dump(mode="json"),
            "weather_signal": handoff.weather_signal.model_dump(mode="json"),
            "market_snapshot": handoff.market_snapshot.model_dump(mode="json"),
            "previous_trade_signal": (
                handoff.previous_trade_signal.model_dump(mode="json")
                if handoff.previous_trade_signal
                else None
            ),
        }
        result = await Runner.run(
            self.build_agent(),
            input=json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
            max_turns=self.max_turns,
        )
        if not isinstance(result.final_output, InvestmentProposal):
            raise TypeError("Agents SDK returned an unexpected investment output")
        return result.final_output
