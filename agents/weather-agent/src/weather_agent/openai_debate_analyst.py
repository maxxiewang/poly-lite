"""Case-file-driven threshold debate for same-day airport temperature tasks."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Awaitable, Callable
from typing import Any

from agents import Agent, Runner

from weather_agent.config import LLMConfig
from weather_agent.models import (
    AnalysisProposal,
    AnalysisRequest,
    AnalystDecision,
    AnalogApplicability,
    InvestigationCaseFile,
    ThresholdDecisionTrace,
    ThresholdScenarioCase,
    ThresholdScenarioSide,
    ThresholdVerdict,
)
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.openai_scientific_investigator import (
    OpenAIScientificWeatherInvestigator,
    cited_evidence_ids,
)
from weather_agent.profiles import StationProfile
from weather_agent.llm_resilience import ModelAttemptBudget, run_with_transient_model_retry
from weather_agent.structured_output import compatible_agent_output_type


THRESHOLD_DEBATE_STRATEGY_VERSION = "scientific-threshold-debate-v10"


def build_scenario_instructions(
    profile: StationProfile, side: ThresholdScenarioSide
) -> str:
    if side is ThresholdScenarioSide.EXCEEDS_THRESHOLD:
        role = "strictly-exceeds-threshold scenario researcher"
        objective = (
            "Construct the strongest physically coherent scenario in which the "
            "daily reported METAR maximum is strictly greater than threshold_c."
        )
    else:
        role = "does-not-exceed-threshold scenario researcher"
        objective = (
            "Construct the strongest physically coherent scenario in which the "
            "daily reported METAR maximum remains less than or equal to threshold_c."
        )
    return f"""You are the {role} for {profile.station}.

{objective}

Return only ThresholdScenarioCase and set side={side.value}. You receive one
neutral frozen InvestigationCaseFile, not raw observations. Accept its findings
as the shared factual record. Do not reinterpret unseen satellite pixels, invent
new observations, or cite an evidence id that the case file did not cite.

Use the Python-assigned evidence roles in evidence_catalog. Forecast guidance may
constrain a scenario but cannot by itself establish today's path or causal
mechanism. Treat causal_conclusion_status=UNRESOLVED as a
real limitation, not an invitation to complete the story yourself.

The recent METAR slope is descriptive, not a forward linear projection. Solar
geometry describes available sunlight, not the duration or magnitude of actual
air-temperature warming. Never create numeric SWR, slope, deadline, or peak-time
rules that are absent from the case file or station profile.
The analogue selection contains pre-cutoff similarity only. When
analog_outcome_context is present, its outcomes were revealed by Python only
after selection. Use them as conditional same-station historical context. Check
their completeness warnings and compare today's live mechanisms; never treat a
small sample as direct proof, a calibrated probability, or an exact projection.
When that context exists, you must set analog_applicability and
analog_applicability_rationale. Compare the Python-computed pre-cutoff
differences with today's live mechanism findings. Use PARTIALLY_APPLICABLE when
historical cloud, radiation, TAF, or another material driver is unavailable;
state exactly what does and does not transfer to today.
When taf_comparisons is present, compare only the TAFs that Python established
were available at each matched cutoff. Hazard-code or TX similarity is forecast
context, not proof that the historical or current mechanism occurred. Respect
AMD/COR differences and each comparison's limitations.

This is scenario construction, not a vote and not a forced conclusion. If the
assigned side needs several unsupported future developments, set case_strength
LOW and list those developments under required_future_conditions. Distinguish
observed facts from future conditions. State the strongest counterargument and
observable failure conditions fairly. Do not output a final verdict or an exact
maximum temperature.

When research_audit is present, use the physical diagnosis and inquiry answers
to test the necessary process for your scenario. Explain which conditions are
already observed versus still merely forecast. A TAF TX is not a physical cap;
arriving at TX before its forecast time is not evidence that warming is over.
Counter the other scenario's strongest actual evidence, not a weaker invented
scenario. Do not demand an exceptional breakout merely for exceeding TAF by 1 C.

Station profile:
{profile.model_dump_json(indent=2)}
"""


def build_threshold_manager_instructions(profile: StationProfile) -> str:
    return f"""You are the neutral Threshold Decision Manager for
{profile.station}. Return only AnalysisProposal.

You receive one frozen scientific case file plus an EXCEEDS_THRESHOLD scenario
and a DOES_NOT_EXCEED_THRESHOLD scenario. Decide the strict-GT weather event;
you do not make a trading or order decision.

Use these output values:
- EXCEEDS_THRESHOLD when the evidence makes it more likely that the maximum
  valid reported METAR temperature is strictly greater than threshold_c.
- DOES_NOT_EXCEED_THRESHOLD when the evidence makes it more likely that it
  remains less than or equal to threshold_c.
- NO_RECOMMENDATION only when the evidence cannot distinguish which direction is
  more likely: the two sides are genuinely balanced, or a decisive live
  observation is missing such that both directions remain equally plausible.

Decide by preponderance of evidence, like a working forecaster, not by demanding
proof of one side. A counter-scenario that is not 100% ruled out is NOT by
itself a reason to return NO_RECOMMENDATION: record it under
invalidation_conditions and watch_conditions instead. Likewise, an UNRESOLVED
causal attribution, a missing optional product, or a below-HIGH confidence does
not force NO_RECOMMENDATION when the remaining live observations still lean one
way. Reserve NO_RECOMMENDATION for the cases where the preponderance itself is
absent or the direction could genuinely go either way.

Respect task.operator='>' exactly. For an integer reported-METAR task, use the
case file's required_reported_temperature_c. For example, >29 C requires at
least one valid 30 C report; 29 C is not a crossing.

Judge evidence quality, causal consistency, timing, remaining heating required,
required future conditions, and falsifiability. Do not count arguments, reward
eloquence, or infer confidence from the assigned side. Cite only evidence ids
already cited in the case file. Preserve important counter-evidence and
unresolved questions. threshold_predictability expresses confidence in the
binary weather recommendation, not confidence in an exact maximum.
Treat recent METAR slope as descriptive only and do not linearly project it.
Solar-geometry minutes are not empirical temperature-heating minutes. Do not
invent SWR cutoffs, slope cutoffs, peak deadlines, or other numeric rules absent
from the frozen case file or station profile.
Do not infer selected analogue-day outcomes when analog_outcome_context is null.
When it is present, use its revealed remaining-warming range only as conditional
historical context. A one- or two-day sample is not a calibrated probability and
cannot override contradictory live cloud, radiation, precipitation, or advection
evidence.
When analog_outcome_context exists, populate analog_applicability and
analog_applicability_rationale. Arbitrate the two researchers' applicability
claims using the deterministic differences and missing historical dimensions.
Do not silently treat an analogue outcome as applicable.
When analog_outcome_context.temperature_corridor is present, it is a
deterministic same-station range anchored on today's own latest observation plus
each analogue's remaining warming. Use cold_cap_c, primary_lower_c,
primary_upper_c and hot_breakout_c only to place threshold_c relative to
plausible historical boundaries (clearly inside the range, near a boundary, or
requiring a hotter-than-every-analogue breakout). It is not a calibrated
probability and cannot by itself establish a crossing or override contradictory
live cloud, radiation, precipitation, or advection evidence.
Use taf_comparisons to distinguish matching versus changed forecast hazards and
optional TX guidance, but never let TAF alone establish today's causal path or
override current METAR, radiation, satellite, or radar observations.
If plausible_crossing_window is populated, express it in airport local time,
include the exact {profile.timezone} zone name, and never suffix a local clock
with Z. Leave it null when the frozen evidence cannot support a useful window.

Apply the evidence hierarchy in the frozen catalog. A formal directional
recommendation must be grounded in cited live observations, deterministic
derivations from those observations, or remote sensing. FORECAST_GUIDANCE is
contextual and cannot alone justify EXCEEDS_THRESHOLD or DOES_NOT_EXCEED_THRESHOLD.

Also provide the secondary heating-chain diagnosis fields in AnalysisProposal:
path_tendency, heating_phase, mechanism, invalidation/watch conditions and
rationale. HOT does not automatically mean exceeds; COLD does not automatically
mean does-not-exceed.

For case files with research_audit, threshold_reasoning is mandatory. It must
identify the decisive live evidence, the observed process, why the remaining
reported-temperature step is more or less likely, the role/departure of TAF,
and an explicit response to the strongest counterargument. Include those ids
in supporting_evidence_ids as well. For NO_RECOMMENDATION it may have no decisive
ids but must explain the unresolved discrimination. Do not assign a calibrated
probability to MEDIUM/HIGH or to one/two analogue outcomes. An observed 26 C,
TAF TX26, solar noon passed and a climatological peak time do not together prove
that another integer report cannot occur. Forecast maritime winds are not an
observed strengthening sea breeze. Evaluate the timestamped wind/temperature/
moisture sequence and satellite answers before asserting that process.

Station profile:
{profile.model_dump_json(indent=2)}
"""


def build_case_file_input(case_file: InvestigationCaseFile) -> str:
    return json.dumps(
        {"investigation_case_file": case_file.model_dump(mode="json")},
        ensure_ascii=False,
        separators=(",", ":"),
    )


def citable_case_file_evidence_ids(
    case_file: InvestigationCaseFile,
) -> set[str]:
    """Return Investigator citations plus Python's post-selection outcome fact."""
    evidence_ids = cited_evidence_ids(case_file.findings)
    if case_file.analog_outcome_context is not None:
        evidence_ids.add(case_file.analog_outcome_context.source_evidence_id)
    return evidence_ids


def analog_applicability_problems(
    case_file: InvestigationCaseFile,
    applicability: AnalogApplicability | None,
    rationale: str | None,
) -> list[str]:
    context = case_file.analog_outcome_context
    if context is None:
        if applicability not in (None, AnalogApplicability.UNAVAILABLE):
            return ["analogue applicability cannot be asserted without outcomes"]
        return []
    problems: list[str] = []
    if applicability is None or applicability is AnalogApplicability.UNAVAILABLE:
        problems.append("analog_applicability must assess the revealed outcomes")
    if not rationale:
        problems.append("analog_applicability_rationale is required")
    if (
        context.unavailable_historical_dimensions
        and applicability is AnalogApplicability.APPLICABLE
    ):
        problems.append(
            "APPLICABLE is too strong while historical comparison dimensions are missing"
        )
    return problems


class OpenAIThresholdDebateAnalyst:
    """Investigate first, then run two threshold scenarios and one manager."""

    def __init__(
        self,
        base_analyst: OpenAIWeatherAnalyst,
        *,
        investigator: OpenAIScientificWeatherInvestigator | None = None,
        run_agent: Callable[..., Awaitable[Any]] | None = None,
    ) -> None:
        self.base_analyst = base_analyst
        self.investigator = investigator or OpenAIScientificWeatherInvestigator(
            base_analyst
        )
        self.run_agent = run_agent or Runner.run
        self.model = base_analyst.model
        self.model_name = base_analyst.model_name
        self.max_turns = base_analyst.max_turns
        self.api_mode = base_analyst.api_mode
        self.base_url = base_analyst.base_url

    @classmethod
    def from_config(
        cls, config: LLMConfig, *, model_override: str | None = None
    ) -> "OpenAIThresholdDebateAnalyst":
        return cls(
            OpenAIWeatherAnalyst.from_config(config, model_override=model_override)
        )

    def build_scenario_agent(
        self, profile: StationProfile, side: ThresholdScenarioSide
    ) -> Agent[None]:
        return Agent(
            name=f"{profile.station} {side.value} Scenario Researcher",
            instructions=build_scenario_instructions(profile, side),
            model=self.model,
            model_settings=self.base_analyst.model_settings,
            output_type=compatible_agent_output_type(
                ThresholdScenarioCase, base_url=self.base_url
            ),
        )

    def build_manager_agent(self, profile: StationProfile) -> Agent[None]:
        return Agent(
            name=f"{profile.station} Threshold Decision Manager",
            instructions=build_threshold_manager_instructions(profile),
            model=self.model,
            model_settings=self.base_analyst.model_settings,
            output_type=compatible_agent_output_type(
                AnalysisProposal, base_url=self.base_url
            ),
        )

    def build_agents(
        self, profile: StationProfile
    ) -> tuple[Agent[None], Agent[None], Agent[None]]:
        return (
            self.build_scenario_agent(
                profile, ThresholdScenarioSide.EXCEEDS_THRESHOLD
            ),
            self.build_scenario_agent(
                profile, ThresholdScenarioSide.DOES_NOT_EXCEED_THRESHOLD
            ),
            self.build_manager_agent(profile),
        )

    async def analyze(
        self, request: AnalysisRequest, profile: StationProfile
    ) -> AnalystDecision:
        if request.threshold_question is None:
            raise ValueError("threshold debate requires --threshold-c")
        case_file = request.investigation_case_file
        if case_file is None:
            case_file = await self.investigator.investigate(request, profile)
        frozen_request = request.model_copy(
            update={"investigation_case_file": case_file}
        )
        base_input = build_case_file_input(case_file)
        exceeds_agent, does_not_exceed_agent, manager_agent = self.build_agents(profile)
        exceeds_case, does_not_exceed_case = await asyncio.gather(
            self._run_scenario(
                exceeds_agent,
                ThresholdScenarioSide.EXCEEDS_THRESHOLD,
                base_input,
                case_file,
            ),
            self._run_scenario(
                does_not_exceed_agent,
                ThresholdScenarioSide.DOES_NOT_EXCEED_THRESHOLD,
                base_input,
                case_file,
            ),
        )
        manager_payload = json.loads(build_case_file_input(case_file))
        manager_payload["threshold_scenarios"] = {
            "exceeds": exceeds_case.model_dump(mode="json"),
            "does_not_exceed": does_not_exceed_case.model_dump(mode="json"),
        }
        proposal = await self._run_manager(
            manager_agent, manager_payload, case_file, frozen_request
        )
        trace = ThresholdDecisionTrace(
            station=profile.station,
            as_of=request.evidence.as_of,
            strategy_version=THRESHOLD_DEBATE_STRATEGY_VERSION,
            investigation_case_file=case_file,
            exceeds_case=exceeds_case,
            does_not_exceed_case=does_not_exceed_case,
            final_proposal=proposal,
        )
        return AnalystDecision(proposal=proposal, trace=trace)

    async def _run_scenario(
        self,
        agent: Agent[None],
        expected_side: ThresholdScenarioSide,
        base_input: str,
        case_file: InvestigationCaseFile,
    ) -> ThresholdScenarioCase:
        payload = json.loads(base_input)
        allowed_ids = citable_case_file_evidence_ids(case_file)
        budget = ModelAttemptBudget(self.base_analyst.stage_max_attempts, model_name=self.base_analyst.model_name)
        for attempt in range(self.base_analyst.stage_max_attempts):
            result = await run_with_transient_model_retry(
                lambda: self.run_agent(
                    agent,
                    input=json.dumps(
                        payload, ensure_ascii=False, separators=(",", ":")
                    ),
                    max_turns=self.max_turns,
                ),
                budget=budget,
                max_attempts=self.base_analyst.stage_max_attempts,
                backoff_seconds=self.base_analyst.stage_retry_backoff_seconds,
            )
            scenario = result.final_output
            if not isinstance(scenario, ThresholdScenarioCase):
                raise TypeError("Agents SDK returned unexpected scenario output")
            cited = set(
                scenario.supporting_evidence_ids + scenario.counter_evidence_ids
            )
            unknown_ids = sorted(cited - allowed_ids)
            problems: list[str] = []
            if scenario.side is not expected_side:
                problems.append(f"side must be {expected_side.value}")
            problems.extend(
                analog_applicability_problems(
                    case_file,
                    scenario.analog_applicability,
                    scenario.analog_applicability_rationale,
                )
            )
            if unknown_ids:
                problems.append(
                    "ids not cited in case file: " + ", ".join(unknown_ids)
                )
            if not problems:
                return scenario
            payload["validation_feedback"] = "; ".join(problems)
            if (
                attempt + 1 >= self.base_analyst.stage_max_attempts
                or budget.remaining == 0
            ):
                raise budget.annotate(ValueError("invalid threshold scenario: " + "; ".join(problems)))
        raise AssertionError("unreachable scenario retry state")

    async def _run_manager(
        self,
        agent: Agent[None],
        payload: dict[str, Any],
        case_file: InvestigationCaseFile,
        request: AnalysisRequest,
    ) -> AnalysisProposal:
        allowed_ids = citable_case_file_evidence_ids(case_file)
        question = request.threshold_question
        assert question is not None
        budget = ModelAttemptBudget(self.base_analyst.stage_max_attempts, model_name=self.base_analyst.model_name)
        for attempt in range(self.base_analyst.stage_max_attempts):
            result = await run_with_transient_model_retry(
                lambda: self.run_agent(
                    agent,
                    input=json.dumps(
                        payload, ensure_ascii=False, separators=(",", ":")
                    ),
                    max_turns=self.max_turns,
                ),
                budget=budget,
                max_attempts=self.base_analyst.stage_max_attempts,
                backoff_seconds=self.base_analyst.stage_retry_backoff_seconds,
            )
            proposal = result.final_output
            if not isinstance(proposal, AnalysisProposal):
                raise TypeError("Agents SDK returned unexpected manager output")
            cited = set(
                proposal.supporting_evidence_ids + proposal.counter_evidence_ids
            )
            unknown_ids = sorted(cited - allowed_ids)
            problems: list[str] = []
            if unknown_ids:
                problems.append(
                    "ids not cited in case file: " + ", ".join(unknown_ids)
                )
            if proposal.threshold_c != question.threshold_c:
                problems.append(f"threshold_c must equal {question.threshold_c}")
            if proposal.threshold_verdict is None:
                problems.append("threshold_verdict is required")
            if proposal.threshold_predictability is None:
                problems.append("threshold_predictability is required")
            problems.extend(
                analog_applicability_problems(
                    case_file,
                    proposal.analog_applicability,
                    proposal.analog_applicability_rationale,
                )
            )
            if not proposal.threshold_rationale:
                problems.append("threshold_rationale is required")
            if case_file.research_audit is not None:
                reasoning = proposal.threshold_reasoning
                if reasoning is None:
                    problems.append("threshold_reasoning is required for the researched case file")
                else:
                    decisive = set(reasoning.decisive_evidence_ids)
                    if decisive - set(proposal.supporting_evidence_ids):
                        problems.append("decisive_evidence_ids must be included in supporting_evidence_ids")
                    if decisive - allowed_ids:
                        problems.append("decisive_evidence_ids must be cited in the case file")
                    if proposal.threshold_verdict is not ThresholdVerdict.NO_RECOMMENDATION:
                        from weather_agent.evidence_roles import has_formal_signal_grounding
                        if not has_formal_signal_grounding(request.evidence.items, decisive):
                            problems.append("directional reasoning requires decisive live evidence; TAF/solar/analogs alone are insufficient")
            if (
                question.already_crossed
                and proposal.threshold_verdict
                is not ThresholdVerdict.EXCEEDS_THRESHOLD
            ):
                problems.append("already_crossed requires EXCEEDS_THRESHOLD")
            if not problems:
                return proposal
            payload["validation_feedback"] = (
                "; ".join(problems)
                + ". Respect strict operator > and copy evidence ids exactly."
            )
            if (
                attempt + 1 >= self.base_analyst.stage_max_attempts
                or budget.remaining == 0
            ):
                raise budget.annotate(ValueError("invalid manager output: " + "; ".join(problems)))
        raise AssertionError("unreachable manager retry state")
