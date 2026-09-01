"""OpenAI Agents SDK adapter for weather mechanism analysis."""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

from agents import (
    Agent,
    ModelSettings,
    OpenAIChatCompletionsModel,
    OpenAIResponsesModel,
    RunContextWrapper,
    Runner,
    function_tool,
    set_tracing_disabled,
)
from openai import AsyncOpenAI
from openai.types.shared.reasoning import Reasoning

from weather_agent.config import LLMConfig
from weather_agent.llm_resilience import run_with_transient_model_retry
from weather_agent.models import AnalysisProposal, AnalysisRequest
from weather_agent.profiles import StationProfile
from weather_agent.structured_output import compatible_agent_output_type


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
    """Return deterministic observed-path, solar-window and recovery inputs."""
    prediction_groups = {
        "observed_heating_status",
        "solar_window",
        "recovery_capacity",
        "upstream_surface_network",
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


def build_instructions(profile: StationProfile) -> str:
    profile_json = profile.model_dump_json(indent=2)
    coverage_guidance = ""
    if not profile.himawari_supported:
        provider_name = {
            "meteosat": "Meteosat",
            "goes": "GOES",
        }.get(profile.satellite_provider, profile.satellite_provider)
        coverage_guidance = """This station is outside registered Himawari
coverage. Never request, require, or claim Himawari evidence, and never list
its absence as an uncertainty, counter-signal, or evidence gap. Use the registered
{provider_name} satellite_scene evidence together with METAR/TAF. Only
semantic_status=SUCCEEDED means a vision backend interpreted the rendered
images; otherwise do not translate RGB colours or brightness into cloud types.
""".format(provider_name=provider_name)
    radar_guidance = ""
    if profile.radar_site:
        radar_guidance = f"""Use registered {profile.radar_site} radar_scene evidence
to screen precipitation, convection and possible outflow-boundary risk. Only
semantic_status=SUCCEEDED means vision interpreted radar images. Reflectivity
alone cannot prove a surface cold pool or temperature change; require corroborating
METAR wind, dewpoint or temperature changes before asserting airport arrival.
"""
    semantic_guidance = ""
    if profile.minimum_semantic_success_groups:
        required_groups = ", ".join(profile.minimum_semantic_success_groups)
        semantic_guidance = f"""A formal signal requires successful semantic review
of these groups: {required_groups}. Inspect each required group, use only records
with semantic_status=SUCCEEDED, and cite at least one successful evidence id from
every required group in supporting_evidence_ids or counter_evidence_ids. Summarize
what the imagery shows over the airport, relevant upstream sectors, its motion or
persistence, and its limitations. A downloaded image or contact sheet without a
successful semantic interpretation is not completed visual analysis.
"""
    return f"""You analyze the same-day airport temperature heating chain.

Return only the structured AnalysisProposal required by the output schema.
Use only evidence available in the supplied frozen request. Never invent an
observation or evidence id. Keep current heating phase separate from the
full-day path tendency. A recovering phase can still have a COLD path because
of accumulated heating debt. Predictability rates confidence in the final
same-day path tendency, not confidence in the exact physical attribution.
Uncertainty between two mechanisms that both support the same path must be
recorded under uncertainties, but must not by itself lower path predictability.
Use UNRESOLVED and LOW predictability only when the final path direction itself
is materially unresolved. Cite supporting and counter evidence ids, state
uncertainties, and give observable invalidation conditions. Treat
path_tendency as the predicted final same-day path, not merely the path already
observed. Read observed_heating_status, solar_window, and recovery_capacity
separately. Copy heating_debt_c from deterministic evidence; do not estimate it.
Use temperature_outlook when present as the deterministic historical numerical
high-temperature baseline. Do not replace its values with an invented number;
explain weather mechanisms that could invalidate or shift that baseline instead.
Use recovery_capacity and hot_breakout_potential to describe the remaining
future opportunity. Provide concrete next_watch_conditions for the next update.
Treat observation_context as the deterministic delta from the previous run.
Do not change path_tendency merely to vary wording or because confidence moved.
When proposing a different path from previous_state, identify materially changed
observations that invalidate the prior path. The application applies independent
multi-run hysteresis after your proposal, so never claim a reversal is confirmed.
When nwp_consensus is present, use its consensus_center_c and consensus_models
as numerical context. Treat outlier_models as a separate scenario rather than
averaging them into the center. CONSENSUS_WITH_OUTLIER or DISAGREEMENT_HIGH must
be stated as uncertainty and cannot by itself justify an exact market bucket.
METAR CAVOK, NSC, NCD, or an empty clouds list is not evidence of a cloud-free
column or strong surface shortwave radiation. Treat the total/elevated cloud
state as unknown unless satellite, scalar radiation, or explicit cloud-layer
evidence resolves it. Never cite CAVOK as positive radiative heating support.

{coverage_guidance}
{radar_guidance}
{semantic_guidance}

Station-specific policy:
{profile_json}
"""


def build_agent_input(request: AnalysisRequest) -> str:
    """Send a compact catalog first; tools retain access to full frozen evidence."""
    detailed_groups = {
        "heating_chain_features",
        "baseline_comparison",
        "temperature_outlook",
        "solar_window",
        "observed_heating_status",
        "recovery_capacity",
        "upstream_surface_network",
        "nwp_consensus",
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
            entry["values"] = (
                {
                    key: value
                    for key, value in item.values.items()
                    if key != "forecast_sample_highs_c"
                }
                if item.source_group == "temperature_outlook"
                else item.values
            )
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
            "max_retries": config.max_retries,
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

    def build_agent(self, profile: StationProfile) -> Agent[WeatherRunContext]:
        return Agent[WeatherRunContext](
            name=f"{profile.station} Weather Analyst",
            instructions=build_instructions(profile),
            model=self.model,
            model_settings=self.model_settings,
            tools=[inspect_evidence_group, inspect_prediction_inputs],
            output_type=compatible_agent_output_type(
                AnalysisProposal, base_url=self.base_url
            ),
        )

    async def analyze(
        self, request: AnalysisRequest, profile: StationProfile
    ) -> AnalysisProposal:
        result = await run_with_transient_model_retry(
            lambda: Runner.run(
                self.build_agent(profile),
                input=build_agent_input(request),
                context=WeatherRunContext(request=request),
                max_turns=self.max_turns,
            ),
            max_attempts=self.stage_max_attempts,
            backoff_seconds=self.stage_retry_backoff_seconds,
        )
        output = result.final_output
        if not isinstance(output, AnalysisProposal):
            raise TypeError("Agents SDK returned an unexpected output type")
        return output
