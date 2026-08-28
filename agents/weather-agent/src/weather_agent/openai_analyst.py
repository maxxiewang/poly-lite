"""OpenAI Agents SDK adapter for weather mechanism analysis."""

from __future__ import annotations

import json
from dataclasses import dataclass

from agents import Agent, RunContextWrapper, Runner, function_tool

from weather_agent.models import AnalysisProposal, AnalysisRequest
from weather_agent.profiles import StationProfile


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


def build_instructions(profile: StationProfile) -> str:
    profile_json = profile.model_dump_json(indent=2)
    return f"""You analyze the same-day airport temperature heating chain.

Return only the structured AnalysisProposal required by the output schema.
Use only evidence available in the supplied frozen request. Never invent an
observation or evidence id. Keep current heating phase separate from the
full-day path tendency. A recovering phase can still have a COLD path because
of accumulated heating debt. Prefer UNRESOLVED and LOW predictability when the
mechanism is not distinguishable. Cite supporting and counter evidence ids,
state uncertainties, and give observable invalidation conditions.

Station-specific policy:
{profile_json}
"""


class OpenAIWeatherAnalyst:
    """Thin SDK boundary; no business state is stored in an SDK session."""

    def __init__(self, model: str = "gpt-5.5", max_turns: int = 4) -> None:
        self.model = model
        self.max_turns = max_turns

    def build_agent(self, profile: StationProfile) -> Agent[WeatherRunContext]:
        return Agent[WeatherRunContext](
            name=f"{profile.station} Weather Analyst",
            instructions=build_instructions(profile),
            model=self.model,
            tools=[inspect_evidence_group],
            output_type=AnalysisProposal,
        )

    async def analyze(
        self, request: AnalysisRequest, profile: StationProfile
    ) -> AnalysisProposal:
        result = await Runner.run(
            self.build_agent(profile),
            input=request.model_dump_json(indent=2),
            context=WeatherRunContext(request=request),
            max_turns=self.max_turns,
        )
        output = result.final_output
        if not isinstance(output, AnalysisProposal):
            raise TypeError("Agents SDK returned an unexpected output type")
        return output
