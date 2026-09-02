"""Neutral scientific investigation before any threshold-side advocacy."""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable
from typing import Any

from agents import Agent, Runner

from weather_agent.models import (
    AnalysisRequest,
    InvestigationCaseFile,
    InvestigationFindings,
    ThresholdQuestion,
    WeatherState,
    investigation_findings_v3_problems,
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
from weather_agent.llm_resilience import run_with_transient_model_retry
from weather_agent.structured_output import compatible_agent_output_type
from weather_agent.investigation import (
    HypothesisStatus,
    InvestigationSession,
    compact_session_status,
)
from weather_agent.openai_investigator import (
    InvestigatorRunContext,
    inspect_investigation_evidence,
)


CASE_FILE_VERSION = "scientific-case-file-v3"

def build_scientific_investigator_instructions(profile: StationProfile) -> str:
    return f"""You are the neutral Scientific Weather Investigator for a
same-day airport reported-METAR temperature threshold task.

You do not decide the final threshold recommendation and you do not advocate
either side. Produce only InvestigationFindings. The Python application binds
the station, as_of time, strict-GT task, and complete evidence-id allowlist.

Python has already run every configured collection tool with bounded retries
before this investigation begins. Treat the supplied evidence and explicit
collection failures as the complete frozen-time record. You have no collection
tool and must not request a retry; inspect only the few source groups whose
catalog summaries are insufficient, then produce the case file. A missing source
is an auditable limitation, not a reason to invent evidence or loop.

Investigate in this order:
1. First characterize the observed temperature path from the live station
   sequence. Reject sensor-lock claims unless the observations support one.
2. Check regional consistency using configured neighboring stations when that
   evidence exists.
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
7. Evaluate the remaining heating requirement and effective solar window for
   the exact strict-GT task.
8. Populate competing_hypotheses. It must include at least these four distinct
   categories: NORMAL_VARIABILITY (the mandatory H0), HEATING_LIMITING,
   HEATING_ENHANCING, and OBSERVATION_OR_DATA_QUALITY. For each, state expected
   observable signatures, supporting and counter evidence, and missing evidence;
   classify it OPEN, SUPPORTED, WEAKENED, or REJECTED. Add OTHER hypotheses only
   when they are physically material. ESTABLISHED attribution additionally
   requires a supported limiting/enhancing hypothesis while H0 and data-quality
   explanations are weakened or rejected.

Evidence roles are assigned by Python in the catalog. DIRECT_OBSERVATION and
REMOTE_SENSING describe today's atmosphere; DETERMINISTIC_DERIVATION is a
reproducible calculation; REGIONAL_CORROBORATION checks spatial consistency.
FORECAST_GUIDANCE is context. It cannot alone establish today's phenomenon or
causal mechanism.

Every assertion must cite exact ids from the frozen evidence catalog. UNKNOWN
is the correct status when evidence is absent; never fill a section by guessing.
Keep the final InvestigationFindings compact and machine-safe: use one concise
sentence per prose field, normally cite no more than three strongest ids per
list, emit exactly the four mandatory hypotheses unless another is materially
necessary, and keep causal/unresolved/signature lists to the fewest useful
items. Return only the schema object, without markdown or commentary.
Inspect any source group at most once. The initial payload already contains the
complete evidence catalog and compact prediction inputs; normally no more than
six inspections are useful. Never repeat an inspection after receiving its
result, and reserve the final model turn for returning InvestigationFindings.
For each assessment, status describes the finding's effect on additional heating
and strict threshold crossing: SUPPORTIVE favors crossing, LIMITING opposes it,
MIXED contains material effects in both directions, and NOT_APPLICABLE means the
mechanism is irrelevant to the frozen task. It is not a label for whether a
hypothesis itself is true; use competing_hypotheses for that.
Use the inspection tools when a catalog summary is insufficient. Do not predict
an exact daily maximum. Set causal_conclusion_status to ESTABLISHED only when a
coherent mechanism is directly supported and alternatives are materially
weakened; use PARTIAL when only part of the chain is supported; otherwise use
UNRESOLVED. UNRESOLVED is a valid scientific result and must have an empty
causal_chain. Never invent a cause merely to fill that field. End with unresolved
questions, overall evidence quality, and a concrete reason why the investigation
can stop at the current as_of time.

Station profile and local mechanisms:
{profile.model_dump_json(indent=2)}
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
    return cited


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
                InvestigationFindings, base_url=self.base_analyst.base_url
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
            tools=[inspect_investigation_evidence],
            output_type=compatible_agent_output_type(
                InvestigationFindings, base_url=self.base_analyst.base_url
            ),
        )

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
        for attempt in range(2):
            result = await run_with_transient_model_retry(
                lambda: self.run_agent(
                    self.build_agent(profile),
                    input=json.dumps(
                        payload, ensure_ascii=False, separators=(",", ":")
                    ),
                    context=context,
                    max_turns=self.max_turns,
                ),
                max_attempts=self.base_analyst.stage_max_attempts,
                backoff_seconds=self.base_analyst.stage_retry_backoff_seconds,
            )
            findings = result.final_output
            if not isinstance(findings, InvestigationFindings):
                raise TypeError("Agents SDK returned unexpected investigation output")
            unknown_ids = sorted(cited_evidence_ids(findings) - known_ids)
            problems = investigation_findings_v3_problems(findings)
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
            if attempt == 1:
                raise ValueError("invalid v2 investigation findings: " + "; ".join(problems))
        raise AssertionError("unreachable scientific-investigation retry state")

    async def investigate_session(
        self,
        session: InvestigationSession,
        threshold_question: ThresholdQuestion,
        previous_state: WeatherState | None,
    ) -> InvestigationCaseFile:
        """Interpret Python-collected evidence and freeze one neutral case file."""
        payload = json.loads(compact_session_status(session))
        # The registry remains part of the persisted Python trace, but formal
        # model execution cannot invoke collection after prefetch/retry has
        # frozen the evidence boundary.
        payload["configured_collection_tools"] = payload.pop("available_tools")
        payload["collection_tools_available_to_investigator"] = False
        _annotate_catalog_roles(payload)
        payload["threshold_question"] = threshold_question.model_dump(mode="json")
        payload["previous_state"] = (
            previous_state.model_dump(mode="json") if previous_state else None
        )
        payload["instruction"] = (
            "Investigate the strict-GT task. Inspect frozen evidence only when "
            "the catalog is insufficient, then produce "
            "the neutral findings. Do not issue the final threshold recommendation."
        )
        context = InvestigatorRunContext(session=session)
        investigator_max_turns = min(
            20,
            max(self.max_turns, len(payload["present_source_groups"]) + 2),
        )
        for attempt in range(2):
            result = await run_with_transient_model_retry(
                lambda: self.run_agent(
                    self.build_session_agent(session.profile),
                    input=json.dumps(
                        payload, ensure_ascii=False, separators=(",", ":")
                    ),
                    context=context,
                    max_turns=investigator_max_turns,
                ),
                max_attempts=self.base_analyst.stage_max_attempts,
                backoff_seconds=self.base_analyst.stage_retry_backoff_seconds,
            )
            findings = result.final_output
            if not isinstance(findings, InvestigationFindings):
                raise TypeError("Agents SDK returned unexpected investigation output")
            snapshot = session.snapshot()
            known_ids = {item.evidence_id for item in snapshot.items}
            unknown_ids = sorted(cited_evidence_ids(findings) - known_ids)
            problems = investigation_findings_v3_problems(findings)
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
                    case_file_version=CASE_FILE_VERSION,
                    task=threshold_question,
                    evidence_ids=sorted(known_ids),
                    evidence_catalog=build_evidence_catalog(snapshot.items),
                    findings=findings,
                )
            payload = json.loads(compact_session_status(session))
            payload["configured_collection_tools"] = payload.pop("available_tools")
            payload["collection_tools_available_to_investigator"] = False
            _annotate_catalog_roles(payload)
            payload["threshold_question"] = threshold_question.model_dump(mode="json")
            payload["previous_state"] = (
                previous_state.model_dump(mode="json") if previous_state else None
            )
            payload["validation_feedback"] = "; ".join(problems)
            if attempt == 1:
                raise ValueError("invalid v2 investigation findings: " + "; ".join(problems))
        raise AssertionError("unreachable dynamic-investigation retry state")
