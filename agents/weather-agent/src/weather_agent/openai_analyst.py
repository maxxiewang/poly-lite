"""OpenAI Agents SDK adapter for weather mechanism analysis."""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

from agents import (
    ModelSettings,
    OpenAIChatCompletionsModel,
    OpenAIResponsesModel,
    RunContextWrapper,
    function_tool,
    set_tracing_disabled,
)
from openai import AsyncOpenAI
from openai.types.shared.reasoning import Reasoning

from weather_agent.config import LLMConfig
from weather_agent.models import AnalysisRequest


@dataclass(frozen=True)
class WeatherRunContext:
    request: AnalysisRequest


@function_tool
def inspect_evidence_group(
    ctx: RunContextWrapper[WeatherRunContext], source_group: str
) -> str:
    """Return frozen evidence belonging to one source group.

    Args:
        source_group: Exact source_group name from the supplied evidence package.
    """
    items = [
        item.model_dump(mode="json")
        for item in ctx.context.request.evidence.items
        if item.source_group == source_group
    ]
    if not items:
        return "No evidence exists in that source group."
    return json.dumps(items, ensure_ascii=False, separators=(",", ":"))


@function_tool
def inspect_prediction_inputs(ctx: RunContextWrapper[WeatherRunContext]) -> str:
    """Return deterministic live-path and solar-window inputs."""
    prediction_groups = {
        "solar_window",
        "satellite_region",
        "satellite_scene",
    }
    items = [
        {
            "evidence_id": item.evidence_id,
            "source_group": item.source_group,
            "summary": item.summary,
            "values": item.values,
        }
        for item in ctx.context.request.evidence.items
        if item.source_group in prediction_groups
    ]
    return json.dumps(items, ensure_ascii=False, separators=(",", ":"))


def build_agent_input(request: AnalysisRequest) -> str:
    """Send a compact catalog first; tools retain access to full frozen evidence."""
    detailed_groups = {
        "heating_chain_features",
        "recent_station_analog_candidates",
        "solar_window",
    }
    catalog = []
    for item in request.evidence.items:
        entry = {
            "evidence_id": item.evidence_id,
            "source_group": item.source_group,
            "observed_at": item.observed_at.isoformat(),
            "available_at": item.available_at.isoformat(),
            "summary": item.summary,
        }
        if item.source_group in detailed_groups:
            entry["values"] = item.values
        catalog.append(entry)
    return json.dumps(
        {
            "station": request.evidence.station,
            "as_of": request.evidence.as_of.isoformat(),
            "previous_state": (
                request.previous_state.model_dump(mode="json")
                if request.previous_state
                else None
            ),
            "observation_context": (
                request.observation_context.model_dump(mode="json")
                if request.observation_context
                else None
            ),
            "threshold_question": (
                request.threshold_question.model_dump(mode="json")
                if request.threshold_question
                else None
            ),
            "evidence_catalog": catalog,
            "instruction": (
                "Use inspect_evidence_group only when the catalog summary is "
                "insufficient. Never cite an id absent from this catalog."
            ),
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )


class OpenAIWeatherAnalyst:
    """Thin SDK boundary; no business state is stored in an SDK session."""

    def __init__(
        self,
        model: str | Any = "gpt-5.5",
        max_turns: int = 4,
        *,
        model_name: str | None = None,
        api_mode: str = "responses",
        base_url: str | None = None,
        stage_max_attempts: int = 2,
        stage_retry_backoff_seconds: float = 1.0,
        model_settings: ModelSettings | None = None,
    ) -> None:
        self.model = model
        self.model_name = model_name or str(model)
        self.max_turns = max_turns
        self.api_mode = api_mode
        self.base_url = base_url
        self.stage_max_attempts = stage_max_attempts
        self.stage_retry_backoff_seconds = stage_retry_backoff_seconds
        self.model_settings = model_settings or ModelSettings()

    @classmethod
    def from_config(
        cls, config: LLMConfig, *, model_override: str | None = None
    ) -> "OpenAIWeatherAnalyst":
        model_name = model_override or config.model
        client_options: dict[str, Any] = {
            "api_key": config.require_api_key(),
            "timeout": config.timeout_seconds,
            # Stage retry owns paid-call recovery. SDK retries would multiply
            # that budget invisibly (including on compatible gateways).
            "max_retries": 0,
            "default_headers": {
                "User-Agent": config.user_agent,
                "Accept": "application/json",
            },
        }
        if config.base_url:
            client_options["base_url"] = config.base_url
        client = AsyncOpenAI(**client_options)
        if config.api_mode == "chat_completions":
            sdk_model = OpenAIChatCompletionsModel(
                model=model_name, openai_client=client
            )
        else:
            sdk_model = OpenAIResponsesModel(model=model_name, openai_client=client)
        set_tracing_disabled(not config.tracing_enabled)
        model_settings = None
        if config.reasoning_effort is not None or config.max_output_tokens is not None:
            model_settings = ModelSettings(
                reasoning=(
                    Reasoning(effort=config.reasoning_effort)
                    if config.reasoning_effort is not None
                    else None
                ),
                max_tokens=config.max_output_tokens,
            )
        return cls(
            model=sdk_model,
            model_name=model_name,
            max_turns=config.max_turns,
            api_mode=config.api_mode,
            base_url=config.base_url,
            stage_max_attempts=config.stage_max_attempts,
            stage_retry_backoff_seconds=config.stage_retry_backoff_seconds,
            model_settings=model_settings,
        )
