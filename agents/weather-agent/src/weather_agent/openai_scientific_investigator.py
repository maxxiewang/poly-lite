"""Neutral scientific investigation before any threshold-side advocacy."""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable
from typing import Any

from agents import Agent, Runner

from weather_agent.models import (
    AnalysisRequest,
    AnalogDaySelectionStatus,
    InvestigationCaseFile,
    InvestigationFindings,
    StructuredInvestigationFindings,
    ThresholdQuestion,
    WeatherState,
    investigation_findings_v3_problems,
    normalize_structured_investigation_findings,
)
from weather_agent.evidence_roles import (
    build_evidence_catalog,
    evidence_role_for_source_group,
)
from weather_agent.openai_analyst import (
    OpenAIWeatherAnalyst,
    WeatherRunContext,
    build_agent_input,
    inspect_evidence_group,
    inspect_prediction_inputs,
)
from weather_agent.profiles import StationProfile
from weather_agent.llm_resilience import ModelAttemptBudget, run_with_transient_model_retry
from weather_agent.structured_output import compatible_agent_output_type
from weather_agent.investigation import (
    HypothesisStatus,
    InvestigationSession,
    compact_session_status,
)
from weather_agent.openai_investigator import InvestigatorRunContext
from weather_agent.research_models import PhysicalDiagnosis
from weather_agent.research import diagnosis_problems, execute_research, physical_diagnosis_input


CASE_FILE_VERSION = "scientific-case-file-v5"
RESEARCH_CASE_FILE_VERSION = "scientific-case-file-v10"


class InvestigationOutputValidationError(ValueError):
    """A safe, auditable failure of the provider's scientific output."""

    failure_code = "INVESTIGATION_OUTPUT_INVALID"

    def __init__(self, problems: list[str]) -> None:
        self.failure_details = tuple(problems)
        super().__init__("; ".join(problems))

def build_scientific_investigator_instructions(profile: StationProfile) -> str:
    profile_context = {
        "station": profile.station,
        "name": profile.name,
        "timezone": profile.timezone,
        "policy_version": profile.policy_version,
        "expected_peak_local_hour_median": profile.expected_peak_local_hour_median,
        "dry_heating_dewpoint_depression_c": profile.dry_heating_dewpoint_depression_c,
        "wind_shift_watch_degrees": profile.wind_shift_watch_degrees,
        "radar_site": profile.radar_site,
        "climate_notes": profile.climate_notes,
        "priority_mechanisms": profile.priority_mechanisms,
        "minimum_evidence_groups": profile.minimum_evidence_groups,
        "minimum_evidence_products": profile.minimum_evidence_products,
        "minimum_semantic_success_groups": profile.minimum_semantic_success_groups,
        "conditional_semantic_success_groups": profile.conditional_semantic_success_groups,
    }
    return f"""You are the neutral Scientific Weather Investigator for a
same-day airport reported-METAR temperature threshold task.

You do not decide the final threshold recommendation and you do not advocate
either side. Produce only the requested structured scientific findings. The
Python application binds
the station, as_of time, strict-GT task, and complete evidence-id allowlist.

Python has collected the configured evidence and, in production, executed one
bounded supplement batch requested by a threshold-blind physical diagnosis.
Read research_audit: it contains the original competing explanations, the exact
questions, retrieved facts and remaining gaps. Evaluate what each answer changed.
You have no transport tools and cannot request another collection round. A missing
source is an auditable limitation, not a reason to invent evidence or loop.
When a configured source failed or returned only a partial product, still fill
all four mandatory hypothesis slots, record the gap in missing_evidence, and use
PARTIAL or UNRESOLVED attribution unless the remaining independent evidence is
sufficient for a stronger causal conclusion.

The recent METAR temperature slope is descriptive only. Never extrapolate it
linearly to the daily maximum. Solar-window minute fields describe solar
geometry, not an empirical guarantee that air temperature keeps rising. When
the station has no configured expected peak time or calibrated remaining-
warming envelope, record that limitation instead of inventing one.

Investigate in this order:
1. First characterize the observed temperature path from the live station
   sequence. Reject sensor-lock claims unless the observations support one.
2. Check spatial consistency using the registered satellite or radar sequence
   around the focus airport when that evidence exists. Do not infer the focus
   station's temperature path from another airport's observations.
3. Quantify surface energy using scalar SWR when available. A rendered SWR PNG
   is spatial imagery, not a scalar W/m^2 measurement.
4. Attribute an energy anomaly to cloud only when cloud products, imagery, or
   direct radiation evidence support it. CAVOK/NSC/NCD never proves a clear
   atmospheric column.
5. Seek independent verification. Distinguish a genuinely independent channel
   or provider from two fields produced by the same upstream algorithm.
6. Assess background modifiers such as air mass, wind shift, boundary-layer
   mixing, precipitation/cold pool, and surface moisture only when evidence
   exists.
7. Evaluate the remaining heating requirement and solar geometry for the exact
   strict-GT task. Do not call solar-geometry time an empirical heating window.
   Compare current evolution with forecast_comparison, especially TX valid time
   versus when the station already reached TX. TX is not a physical ceiling;
   reaching it early may expose a forecast departure and does not prove a cap.
   A climatological peak time is a prior, not evidence that today's peak passed.
   A short unchanged integer report does not establish a plateau mechanism.
   Increasing maritime moderation requires time-evolving wind/temperature/moisture
   or spatial evidence; forecast winds and a single wind bearing cannot confirm it.
8. When recent_station_analog_candidates exists, treat its scores only as a
   Python pre-filter. Using only the pre-cutoff paths supplied, select at most
   two candidate_ids in analog_day_selection or return NO_RELIABLE_ANALOG.
   Select by the observed pre-cutoff path and physical conditions, independently
   of the requested threshold. Never infer, guess, or discuss their withheld
   post-cutoff temperatures or final maxima. When the source group is absent,
   use UNAVAILABLE.
9. Populate all four mandatory_hypotheses fields: normal_variability (the
   mandatory H0), heating_limiting, heating_enhancing, and
   observation_or_data_quality. Python assigns their ids and categories. For
   each, state expected
   observable signatures, supporting and counter evidence, and missing evidence;
   classify it OPEN, SUPPORTED, WEAKENED, or REJECTED. Put any additional
   material explanation in alternative_explanations. ESTABLISHED attribution
   additionally
   requires a supported limiting/enhancing hypothesis while H0 and data-quality
   explanations are weakened or rejected.

Evidence roles are assigned by Python in the catalog. DIRECT_OBSERVATION and
REMOTE_SENSING describe today's atmosphere; DETERMINISTIC_DERIVATION is a
reproducible calculation. FORECAST_GUIDANCE is context. It cannot alone
establish today's phenomenon or causal mechanism.

Every assertion must cite exact ids from the frozen evidence catalog. UNKNOWN
is the correct status when evidence is absent; never fill a section by guessing.
Keep the final structured findings compact and machine-safe: use one concise
sentence per prose field, normally cite no more than three strongest ids per
list, emit exactly the four mandatory hypotheses unless another is materially
necessary, and keep causal/unresolved/signature lists to the fewest useful
items. Return only the schema object, without markdown or commentary.
The initial payload already contains the complete evidence catalog and compact
prediction inputs. Return the requested schema object in the first response; do not
ask to inspect, collect, or retry anything.
For each assessment, status describes the finding's effect on additional heating
and strict threshold crossing: SUPPORTIVE favors crossing, LIMITING opposes it,
MIXED contains material effects in both directions, and NOT_APPLICABLE means the
mechanism is irrelevant to the frozen task. It is not a label for whether a
hypothesis itself is true; use competing_hypotheses for that.
Do not predict an exact daily maximum. Set causal_conclusion_status to ESTABLISHED only when a
coherent mechanism is directly supported and alternatives are materially
weakened; use PARTIAL when only part of the chain is supported; otherwise use
UNRESOLVED. UNRESOLVED is a valid scientific result and must have an empty
causal_chain. Never invent a cause merely to fill that field. End with unresolved
questions, overall evidence quality, and a concrete reason why the investigation
can stop at the current as_of time.

Station profile and local mechanisms:
{json.dumps(profile_context, ensure_ascii=False, separators=(',', ':'))}
"""


def cited_evidence_ids(findings: InvestigationFindings) -> set[str]:
    cited: set[str] = set()
    assessments = [
        findings.phenomenon,
        findings.regional_consistency,
        findings.surface_energy,
        findings.cloud_attribution,
        findings.independent_verification,
        findings.background_modifiers,
        findings.remaining_heating_assessment,
    ]
    for assessment in assessments:
        cited.update(assessment.supporting_evidence_ids)
        cited.update(assessment.counter_evidence_ids)
    for explanation in findings.alternative_explanations:
        cited.update(explanation.supporting_evidence_ids)
        cited.update(explanation.counter_evidence_ids)
    for hypothesis in findings.competing_hypotheses:
        cited.update(hypothesis.supporting_evidence_ids)
        cited.update(hypothesis.counter_evidence_ids)
    if findings.analog_day_selection is not None:
        source_id = findings.analog_day_selection.source_evidence_id
        if source_id is not None:
            cited.add(source_id)
    return cited


def analog_selection_problems(
    findings: InvestigationFindings, evidence_items: list[Any]
) -> list[str]:
    selection = findings.analog_day_selection
    pools = [
        item
        for item in evidence_items
        if item.source_group == "recent_station_analog_candidates"
    ]
    if pools and selection is None:
        return ["analogue candidate pool requires analog_day_selection"]
    if selection is None:
        return []
    if not pools:
        return (
            []
            if selection.status is AnalogDaySelectionStatus.UNAVAILABLE
            else ["analogue selection must be UNAVAILABLE without a candidate pool"]
        )
    if selection.source_evidence_id is None:
        return ["analogue selection must cite its candidate pool"]
    source = next(
        (
            item
            for item in evidence_items
            if item.evidence_id == selection.source_evidence_id
        ),
        None,
    )
    if source is None:
        return []  # The ordinary unknown-evidence check reports this precisely.
    if source.source_group != "recent_station_analog_candidates":
        return ["analogue selection source must be an analogue candidate pool"]
    available_candidates = {
        str(candidate.get("candidate_id"))
        for candidate in source.values.get("candidates", [])
        if isinstance(candidate, dict) and candidate.get("candidate_id")
    }
    unknown_candidates = sorted(
        set(selection.selected_candidate_ids) - available_candidates
    )
    if unknown_candidates:
        return [
            "unknown analogue candidate ids: " + ", ".join(unknown_candidates)
        ]
    if selection.status is AnalogDaySelectionStatus.UNAVAILABLE:
        return ["analogue selection cannot be UNAVAILABLE when a pool exists"]
    return []


def _annotate_catalog_roles(payload: dict[str, Any]) -> None:
    for entry in payload.get("evidence_catalog", []):
        source_group = str(entry.get("source_group", ""))
        entry["evidence_role"] = evidence_role_for_source_group(source_group).value


class OpenAIScientificWeatherInvestigator:
    """Build one frozen, neutral case file from the complete evidence snapshot."""

    def __init__(
        self,
        base_analyst: OpenAIWeatherAnalyst,
        *,
        run_agent: Callable[..., Awaitable[Any]] | None = None,
    ) -> None:
        self.base_analyst = base_analyst
        self.run_agent = run_agent or Runner.run
        self.model = base_analyst.model
        self.model_name = base_analyst.model_name
        self.max_turns = base_analyst.max_turns

    def build_agent(self, profile: StationProfile) -> Agent[WeatherRunContext]:
        return Agent[WeatherRunContext](
            name=f"{profile.station} Scientific Weather Investigator",
            instructions=build_scientific_investigator_instructions(profile),
            model=self.model,
            model_settings=self.base_analyst.model_settings,
            tools=[inspect_evidence_group, inspect_prediction_inputs],
            output_type=compatible_agent_output_type(
                StructuredInvestigationFindings, base_url=self.base_analyst.base_url
            ),
        )

    def build_session_agent(
        self, profile: StationProfile
    ) -> Agent[InvestigatorRunContext]:
        """Build the production investigator over Python-frozen evidence only."""
        return Agent[InvestigatorRunContext](
            name=f"{profile.station} Scientific Weather Investigator",
            instructions=build_scientific_investigator_instructions(profile),
            model=self.model,
            model_settings=self.base_analyst.model_settings,
            tools=[],
            output_type=compatible_agent_output_type(
                StructuredInvestigationFindings, base_url=self.base_analyst.base_url
            ),
        )

    @staticmethod
    def _normalize_output(output: object) -> InvestigationFindings:
        # Accept the persisted shape from test doubles and older custom runners,
        # while production providers receive the fixed-slot structured schema.
        if isinstance(output, StructuredInvestigationFindings):
            return normalize_structured_investigation_findings(output)
        if isinstance(output, InvestigationFindings):
            return output
        raise TypeError("Agents SDK returned unexpected investigation output")

    async def investigate(
        self, request: AnalysisRequest, profile: StationProfile
    ) -> InvestigationCaseFile:
        if request.threshold_question is None:
            raise ValueError("scientific threshold investigation requires a task")
        context = WeatherRunContext(request=request)
        payload = json.loads(build_agent_input(request))
        _annotate_catalog_roles(payload)
        payload["instruction"] = (
            "Create a neutral scientific case file. Inspect evidence as needed; "
            "do not issue the final threshold recommendation."
        )
        known_ids = {item.evidence_id for item in request.evidence.items}
        budget = ModelAttemptBudget(self.base_analyst.stage_max_attempts, model_name=self.base_analyst.model_name)
        for attempt in range(self.base_analyst.stage_max_attempts):
            result = await run_with_transient_model_retry(
                lambda: self.run_agent(
                    self.build_agent(profile),
                    input=json.dumps(
                        payload, ensure_ascii=False, separators=(",", ":")
                    ),
                    context=context,
                    max_turns=self.max_turns,
                ),
                budget=budget,
                max_attempts=self.base_analyst.stage_max_attempts,
                backoff_seconds=self.base_analyst.stage_retry_backoff_seconds,
            )
            findings = self._normalize_output(result.final_output)
            unknown_ids = sorted(cited_evidence_ids(findings) - known_ids)
            problems = investigation_findings_v3_problems(findings)
            problems.extend(
                analog_selection_problems(findings, request.evidence.items)
            )
            if unknown_ids:
                problems.append("unknown evidence ids: " + ", ".join(unknown_ids))
            if not problems:
                return InvestigationCaseFile(
                    station=request.evidence.station,
                    as_of=request.evidence.as_of,
                    case_file_version=CASE_FILE_VERSION,
                    task=request.threshold_question,
                    evidence_ids=sorted(known_ids),
                    evidence_catalog=build_evidence_catalog(request.evidence.items),
                    findings=findings,
                )
            payload["validation_feedback"] = "; ".join(problems)
            if (
                attempt + 1 >= self.base_analyst.stage_max_attempts
                or budget.remaining == 0
            ):
                raise budget.annotate(InvestigationOutputValidationError(problems))
        raise AssertionError("unreachable scientific-investigation retry state")

    async def investigate_session(
        self,
        session: InvestigationSession,
        threshold_question: ThresholdQuestion,
        previous_state: WeatherState | None,
    ) -> InvestigationCaseFile:
        """Diagnose first, supplement once, then freeze the shared case file."""
        diagnosis = await self._diagnose_physics(session)
        research_audit = await execute_research(diagnosis, session)
        payload = json.loads(compact_session_status(session))
        # The registry remains part of the persisted Python trace, but formal
        # model execution cannot invoke collection after prefetch/retry has
        # frozen the evidence boundary.
        payload["configured_collection_tools"] = payload.pop("available_tools")
        payload["collection_tools_available_to_investigator"] = False
        payload["research_audit"] = research_audit.model_dump(mode="json")
        _annotate_catalog_roles(payload)
        payload["threshold_question"] = threshold_question.model_dump(mode="json")
        payload["previous_state"] = (
            previous_state.model_dump(mode="json") if previous_state else None
        )
        payload["instruction"] = (
            "Investigate the strict-GT task from the supplied frozen catalog and "
            "compact prediction inputs. You have no tools. Return the neutral "
            "findings now; do not issue the final threshold recommendation."
        )
        context = InvestigatorRunContext(session=session)
        # The investigator has no tools, so this remains a bounded structured
        # interaction over the already frozen case.  Some compatible Responses
        # providers use a second SDK turn to finish a structured response; one
        # turn incorrectly converted that protocol detail into a failed weather
        # task.  Two turns permits that completion without reopening evidence
        # collection or allowing an unbounded conversation.
        investigator_max_turns = min(2, self.max_turns)
        budget = ModelAttemptBudget(self.base_analyst.stage_max_attempts, model_name=self.base_analyst.model_name)
        for attempt in range(self.base_analyst.stage_max_attempts):
            result = await run_with_transient_model_retry(
                lambda: self.run_agent(
                    self.build_session_agent(session.profile),
                    input=json.dumps(
                        payload, ensure_ascii=False, separators=(",", ":")
                    ),
                    context=context,
                    max_turns=investigator_max_turns,
                ),
                budget=budget,
                max_attempts=self.base_analyst.stage_max_attempts,
                backoff_seconds=self.base_analyst.stage_retry_backoff_seconds,
            )
            findings = self._normalize_output(result.final_output)
            snapshot = session.snapshot()
            known_ids = {item.evidence_id for item in snapshot.items}
            unknown_ids = sorted(cited_evidence_ids(findings) - known_ids)
            problems = investigation_findings_v3_problems(findings)
            problems.extend(analog_selection_problems(findings, snapshot.items))
            if unknown_ids:
                problems.append("unknown evidence ids: " + ", ".join(unknown_ids))
            if not problems:
                for hypothesis in findings.competing_hypotheses:
                    session.record_hypothesis(
                        hypothesis_id=hypothesis.hypothesis_id,
                        statement=hypothesis.statement,
                        status=HypothesisStatus(hypothesis.status.value),
                        supporting_evidence_ids=hypothesis.supporting_evidence_ids,
                        counter_evidence_ids=hypothesis.counter_evidence_ids,
                    )
                for index, explanation in enumerate(
                    findings.alternative_explanations, start=1
                ):
                    session.record_hypothesis(
                        hypothesis_id=f"case-file-alternative-{index}",
                        statement=explanation.explanation,
                        status=HypothesisStatus(explanation.status.value),
                        supporting_evidence_ids=explanation.supporting_evidence_ids,
                        counter_evidence_ids=explanation.counter_evidence_ids,
                    )
                return InvestigationCaseFile(
                    station=session.trace.station,
                    as_of=session.trace.as_of,
                    investigation_id=session.trace.investigation_id,
                    case_file_version=RESEARCH_CASE_FILE_VERSION,
                    task=threshold_question,
                    evidence_ids=sorted(known_ids),
                    evidence_catalog=build_evidence_catalog(snapshot.items),
                    findings=findings,
                    research_audit=research_audit,
                )
            payload = json.loads(compact_session_status(session))
            payload["configured_collection_tools"] = payload.pop("available_tools")
            payload["collection_tools_available_to_investigator"] = False
            payload["research_audit"] = research_audit.model_dump(mode="json")
            _annotate_catalog_roles(payload)
            payload["threshold_question"] = threshold_question.model_dump(mode="json")
            payload["previous_state"] = (
                previous_state.model_dump(mode="json") if previous_state else None
            )
            payload["validation_feedback"] = "; ".join(problems)
            if (
                attempt + 1 >= self.base_analyst.stage_max_attempts
                or budget.remaining == 0
            ):
                raise budget.annotate(InvestigationOutputValidationError(problems))
        raise AssertionError("unreachable dynamic-investigation retry state")

    async def _diagnose_physics(self, session: InvestigationSession) -> PhysicalDiagnosis:
        payload = physical_diagnosis_input(session)
        agent = Agent[InvestigatorRunContext](
            name=f"{session.profile.station} Physical Weather Diagnosis",
            instructions="""Diagnose the airport's observed atmospheric evolution before
seeing any numerical forecast, TAF TX, requested threshold or previous verdict.
Return PhysicalDiagnosis. Describe observed temperature/wind/moisture changes and
satellite/radiation evidence; distinguish observations from possible mechanisms.
Include normal variability and data quality among plausible competing explanations.
Ask up to three DISTINCT questions from query_catalog only when their answers
could discriminate those explanations. State the expected supporting signature
and expected counter-signature. BACKGROUND_FIELDS may be unavailable: never infer
unseen NWP, inversion, advection or subsidence from a station's climate alone.
Python executes a single bounded supplement batch with registered sources. You
cannot choose URLs, coordinates, dates, retry counts, new airports or trading data.
Cite only physical evidence_ids supplied here. Solar noon and declining sunlight
do not prove that warming has stopped; integer same-temperature reports do not
by themselves demonstrate a physical cap. Do not give a threshold verdict,
invent a numeric maximum or probability, or select historical analogue days.
Keep each text field to one concise sentence. Return only the schema object.""",
            model=self.model, model_settings=self.base_analyst.model_settings, tools=[],
            output_type=compatible_agent_output_type(PhysicalDiagnosis, base_url=self.base_analyst.base_url),
        )
        budget = ModelAttemptBudget(self.base_analyst.stage_max_attempts, model_name=self.model_name)
        for attempt in range(self.base_analyst.stage_max_attempts):
            result = await run_with_transient_model_retry(
                lambda: self.run_agent(agent,
                    input=json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
                    context=InvestigatorRunContext(session=session), max_turns=min(2, self.max_turns)),
                budget=budget, max_attempts=self.base_analyst.stage_max_attempts,
                backoff_seconds=self.base_analyst.stage_retry_backoff_seconds,
            )
            diagnosis = result.final_output
            if not isinstance(diagnosis, PhysicalDiagnosis):
                raise TypeError("Agents SDK returned unexpected physical diagnosis output")
            problems = diagnosis_problems(diagnosis, session)
            if not problems:
                session.record_action(tool_name="physical_diagnosis",
                    arguments=diagnosis.model_dump(mode="json"))
                return diagnosis
            payload["validation_feedback"] = "; ".join(problems)
            if attempt + 1 >= self.base_analyst.stage_max_attempts or budget.remaining == 0:
                raise budget.annotate(InvestigationOutputValidationError(problems))
        raise AssertionError("unreachable physical-diagnosis retry state")
