"""Small paid capability probe for the configured text model endpoint."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any, Literal

from agents import Agent, Runner
from pydantic import BaseModel, ConfigDict

from weather_agent.llm_resilience import run_with_transient_model_retry
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.structured_output import compatible_agent_output_type


class TextModelCapabilityResult(BaseModel):
    """Structured output exercises the same SDK path used by production agents."""

    model_config = ConfigDict(extra="forbid")

    capability: Literal["WEATHER_AGENT_TEXT_READY"]
    strict_gt_example_is_true: bool


async def probe_text_model(
    analyst: OpenAIWeatherAnalyst,
    *,
    run_agent: Callable[..., Awaitable[Any]] = Runner.run,
) -> TextModelCapabilityResult:
    """Verify connectivity and structured output without fetching weather data."""
    agent = Agent(
        name="Weather Agent text capability probe",
        instructions=(
            "Return only the required structured output. Set capability to "
            "WEATHER_AGENT_TEXT_READY. The strict comparison 30 > 29 is true, "
            "so set strict_gt_example_is_true to true."
        ),
        model=analyst.model,
        model_settings=analyst.model_settings,
        output_type=compatible_agent_output_type(
            TextModelCapabilityResult, base_url=analyst.base_url
        ),
    )
    result = await run_with_transient_model_retry(
        lambda: run_agent(
            agent,
            input="Run the text and structured-output capability probe.",
            max_turns=1,
        ),
        max_attempts=analyst.stage_max_attempts,
        backoff_seconds=analyst.stage_retry_backoff_seconds,
    )
    output = result.final_output
    if not isinstance(output, TextModelCapabilityResult):
        raise TypeError("Agents SDK returned an unexpected probe output type")
    if not output.strict_gt_example_is_true:
        raise ValueError("model failed the strict-GT capability assertion")
    return output
