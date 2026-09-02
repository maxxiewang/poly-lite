"""OpenAI Agents SDK adapter for bounded, tool-using weather investigation."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

from agents import Agent, ModelSettings, Runner, RunContextWrapper, function_tool

from weather_agent.config import LLMConfig
from weather_agent.investigation import (
    HypothesisStatus,
    InvestigationSession,
    ToolCallStatus,
    compact_session_status,
)
from weather_agent.models import AnalysisProposal, WeatherState
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.profiles import StationProfile
from weather_agent.structured_output import compatible_agent_output_type


@dataclass(frozen=True)
class InvestigatorRunContext:
    session: InvestigationSession
    inspected_source_groups: set[str] = field(default_factory=set)


@function_tool
def list_investigation_tools(
    ctx: RunContextWrapper[InvestigatorRunContext],
) -> str:
    """List the evidence tools available in this investigation."""
    session = ctx.context.session
    result = {
        "tools": session.registry.catalog(),
        "remaining_tool_calls": session.remaining_tool_calls,
    }
    session.record_action(tool_name="list_investigation_tools", arguments={})
    return json.dumps(
        result,
        ensure_ascii=False,
        separators=(",", ":"),
    )


@function_tool
async def collect_investigation_evidence(
    ctx: RunContextWrapper[InvestigatorRunContext], tool_name: str
) -> str:
    """Run one registered evidence tool and append its facts to the frozen-time ledger.

    Args:
        tool_name: Exact tool name returned in the investigation tool catalog.
    """
    result = await ctx.context.session.collect(tool_name)
    return json.dumps(result, ensure_ascii=False, separators=(",", ":"))


@function_tool
def inspect_investigation_evidence(
    ctx: RunContextWrapper[InvestigatorRunContext], source_group: str
) -> str:
    """Inspect the current derived snapshot for one exact evidence source group.

    Args:
        source_group: Exact source_group name present in the investigation status.
    """
    session = ctx.context.session
    if source_group in ctx.context.inspected_source_groups:
        session.record_action(
            tool_name="inspect_investigation_evidence",
            arguments={"source_group": source_group, "duplicate": True},
            status=ToolCallStatus.SKIPPED,
        )
        return (
            "This source group was already inspected. Use the previous tool "
            "result and finish the structured investigation findings."
        )
    ctx.context.inspected_source_groups.add(source_group)
    items = [
        item.model_dump(mode="json")
        for item in session.snapshot().items
        if item.source_group == source_group
    ]
    session.record_action(
        tool_name="inspect_investigation_evidence",
        arguments={"source_group": source_group},
    )
    if not items:
        return "No evidence exists in that source group."
    return json.dumps(items, ensure_ascii=False, separators=(",", ":"))


@function_tool
def record_investigation_hypothesis(
    ctx: RunContextWrapper[InvestigatorRunContext],
    hypothesis_id: str,
    statement: str,
    status: HypothesisStatus,
    supporting_evidence_ids: list[str],
    counter_evidence_ids: list[str],
) -> str:
    """Create or update one auditable physical hypothesis.

    Args:
        hypothesis_id: Stable short identifier reused when updating the hypothesis.
        statement: Concrete, falsifiable physical explanation.
        status: Current assessment of the hypothesis.
        supporting_evidence_ids: Existing evidence ids supporting it.
        counter_evidence_ids: Existing evidence ids contradicting it.
    """
    session = ctx.context.session
    started_at = session.clock()
    try:
        hypothesis = session.record_hypothesis(
            hypothesis_id=hypothesis_id,
            statement=statement,
            status=status,
            supporting_evidence_ids=supporting_evidence_ids,
            counter_evidence_ids=counter_evidence_ids,
        )
    except Exception as error:
        session.record_action(
            tool_name="record_investigation_hypothesis",
            arguments={"hypothesis_id": hypothesis_id, "status": status.value},
            status=ToolCallStatus.FAILED,
            started_at=started_at,
            error_type=type(error).__name__,
        )
        raise
    session.record_action(
        tool_name="record_investigation_hypothesis",
        arguments={"hypothesis_id": hypothesis_id, "status": status.value},
        started_at=started_at,
    )
    return hypothesis.model_dump_json()


def build_investigator_instructions(profile: StationProfile) -> str:
    if profile.himawari_supported:
        satellite_guidance = """surface_radiation SWR with
qualifies_as_scalar_swr=true is quantitative scalar evidence. Regional rendered
SWR PNG tiles are spatial imagery only and must never satisfy or be described as
a scalar W/m^2 measurement. Use regional imagery to assess cloud morphology and
rendered feature motion, and explicitly preserve the scalar-SWR gap when it
remains. Common satellite_scene evidence separates deterministic rendered-image
facts from optional semantic vision. Only semantic_status=SUCCEEDED means a
vision backend actually inspected the images. NOT_CONFIGURED or FAILED must
never be described as model image recognition; deterministic sector metrics
remain usable. If semantic_validation_warnings is non-empty, preserve those
conflicts and do not use the semantic interpretation as sole support for a
physical hypothesis. Whenever himawari_region_sequence succeeds, inspect the
exact satellite_scene source group before recording the leading hypothesis. If
its semantic result is not material, state why rather than silently ignoring a
paid visual analysis."""
    else:
        provider_name = {
            "meteosat": "Meteosat",
            "goes": "GOES",
        }.get(profile.satellite_provider, profile.satellite_provider)
        satellite_guidance = """This station is outside the registered Himawari
coverage. Never request, require, or claim Himawari evidence for this station,
and do not list its absence as an uncertainty or evidence gap. Use only the
station policy's required groups and the tools actually listed in the session.
Use registered {provider_name} satellite_scene evidence together with METAR/TAF.
Only semantic_status=SUCCEEDED means a vision backend interpreted rendered
imagery; otherwise do not infer cloud types from RGB colours or brightness.""".format(
            provider_name=provider_name
        )
    radar_guidance = ""
    if profile.radar_site:
        radar_guidance = f"""Use the registered {profile.radar_site} radar tool when
convection, precipitation, a cold pool or an outflow boundary could change the
temperature path. Only semantic_status=SUCCEEDED means vision inspected radar
images. Reflectivity alone does not prove surface cooling; corroborate boundary
arrival with METAR wind, dewpoint or temperature changes."""
    return f"""You are a bounded same-day airport heating-chain investigator.

The Python application owns timestamps, evidence, arithmetic, and publication
checks. You own hypothesis formation and evidence-tool selection. Treat as_of as
frozen: never ask for or infer later observations. Start from the supplied
status, identify competing physical explanations, and call only tools that can
materially reduce uncertainty. Do not call a tool twice after it succeeds.

If a required source group is missing and a relevant registered tool exists,
collect it before producing an eligible directional conclusion. Record the
leading physical hypothesis with record_investigation_hypothesis after the
relevant evidence exists. A hypothesis must be falsifiable and cite only known
evidence ids. Exact mechanism uncertainty does not imply low predictability
when all plausible mechanisms support the same final path.

{satellite_guidance}
{radar_guidance}

Return only AnalysisProposal. path_tendency predicts the final same-day path.
Keep current heating_phase separate from final path. Include counter evidence,
uncertainties, observable invalidation conditions, and next-watch conditions.
METAR CAVOK, NSC, NCD, or an empty clouds list is not evidence of a cloud-free
column or strong surface shortwave radiation. Keep total and elevated cloud
state unknown until satellite, scalar radiation, or explicit cloud-layer
evidence resolves it, and never use CAVOK as positive radiative support.

Station policy:
{profile.model_dump_json(indent=2)}
"""


class OpenAIWeatherInvestigator:
    def __init__(
        self,
        model: str | Any,
        *,
        model_name: str,
        max_turns: int = 6,
        api_mode: str = "chat_completions",
        base_url: str | None = None,
        model_settings: ModelSettings | None = None,
    ) -> None:
        self.model = model
        self.model_name = model_name
        self.max_turns = max_turns
        self.api_mode = api_mode
        self.base_url = base_url
        self.model_settings = model_settings or ModelSettings()

    @classmethod
    def from_config(
        cls, config: LLMConfig, *, model_override: str | None = None
    ) -> "OpenAIWeatherInvestigator":
        analyst = OpenAIWeatherAnalyst.from_config(
            config, model_override=model_override
        )
        return cls(
            analyst.model,
            model_name=analyst.model_name,
            max_turns=config.max_turns,
            api_mode=analyst.api_mode,
            base_url=analyst.base_url,
            model_settings=analyst.model_settings,
        )

    def build_agent(
        self, profile: StationProfile
    ) -> Agent[InvestigatorRunContext]:
        return Agent[InvestigatorRunContext](
            name=f"{profile.station} Weather Investigator",
            instructions=build_investigator_instructions(profile),
            model=self.model,
            model_settings=self.model_settings,
            tools=[
                list_investigation_tools,
                collect_investigation_evidence,
                inspect_investigation_evidence,
                record_investigation_hypothesis,
            ],
            output_type=compatible_agent_output_type(
                AnalysisProposal, base_url=self.base_url
            ),
        )

    async def investigate(
        self, session: InvestigationSession, previous_state: WeatherState | None
    ) -> AnalysisProposal:
        input_payload = json.loads(compact_session_status(session))
        input_payload["previous_state"] = (
            previous_state.model_dump(mode="json") if previous_state else None
        )
        result = await Runner.run(
            self.build_agent(session.profile),
            input=json.dumps(
                input_payload, ensure_ascii=False, separators=(",", ":")
            ),
            context=InvestigatorRunContext(session=session),
            max_turns=self.max_turns,
        )
        output = result.final_output
        if not isinstance(output, AnalysisProposal):
            raise TypeError("Agents SDK returned an unexpected output type")
        return normalize_proposal_evidence_references(output, session)


def normalize_proposal_evidence_references(
    proposal: AnalysisProposal,
    session: InvestigationSession,
) -> AnalysisProposal:
    """Discard unknown citations without guessing which evidence the model meant."""
    known_ids = {item.evidence_id for item in session.snapshot().items}
    cited_ids = set(
        proposal.supporting_evidence_ids + proposal.counter_evidence_ids
    )
    unknown_ids = sorted(cited_ids - known_ids)
    if not unknown_ids:
        return proposal
    session.record_action(
        tool_name="normalize_proposal_evidence_references",
        arguments={"discarded_unknown_evidence_ids": unknown_ids},
    )
    uncertainty = (
        "The model returned unknown evidence references; Python discarded them "
        "without attempting fuzzy ID correction."
    )
    return proposal.model_copy(
        update={
            "supporting_evidence_ids": [
                evidence_id
                for evidence_id in proposal.supporting_evidence_ids
                if evidence_id in known_ids
            ],
            "counter_evidence_ids": [
                evidence_id
                for evidence_id in proposal.counter_evidence_ids
                if evidence_id in known_ids
            ],
            "uncertainties": list(dict.fromkeys(proposal.uncertainties + [uncertainty])),
        }
    )
