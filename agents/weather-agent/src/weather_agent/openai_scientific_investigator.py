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
)
from weather_agent.openai_analyst import (
    OpenAIWeatherAnalyst,
    WeatherRunContext,
    build_agent_input,
    inspect_evidence_group,
    inspect_prediction_inputs,
)
from weather_agent.profiles import StationProfile
from weather_agent.investigation import (
    HypothesisStatus,
    InvestigationSession,
    compact_session_status,
)
from weather_agent.openai_investigator import (
    InvestigatorRunContext,
    collect_investigation_evidence,
    inspect_investigation_evidence,
    list_investigation_tools,
)


CASE_FILE_VERSION = "scientific-case-file-v1"


def build_scientific_investigator_instructions(profile: StationProfile) -> str:
    return f"""You are the neutral Scientific Weather Investigator for a
same-day airport reported-METAR temperature threshold task.

You do not decide the final threshold recommendation and you do not advocate
either side. Produce only InvestigationFindings. The Python application binds
the station, as_of time, strict-GT task, and complete evidence-id allowlist.

When an investigation tool catalog is supplied, begin with the basic evidence,
form competing explanations, and call only tools that can materially distinguish
them. Reinspect newly added source groups after each useful collection. Do not
call a successful tool twice. Stop when the evidence is sufficient to compare
the two threshold scenarios or when the supplied tool budget is exhausted.

Investigate in this order:
1. Confirm the observed temperature phenomenon and reject sensor-lock claims
   unless the observations truly support one.
2. Check regional consistency using configured neighboring stations when that
   evidence exists.
3. Compare the path with a normal or similar-day baseline without using any
   observation that became available after as_of.
4. Quantify surface energy using scalar SWR when available. A rendered SWR PNG
   is spatial imagery, not a scalar W/m^2 measurement.
5. Attribute an energy anomaly to cloud only when cloud products, imagery, or
   direct radiation evidence support it. CAVOK/NSC/NCD never proves a clear
   atmospheric column.
6. Seek independent verification. Distinguish a genuinely independent channel
   or provider from two fields produced by the same upstream algorithm.
7. Assess background modifiers such as air mass, wind shift, boundary-layer
   mixing, precipitation/cold pool, and surface moisture only when evidence
   exists.
8. Evaluate the remaining heating requirement and effective solar window for
   the exact strict-GT task.
9. Explicitly assess plausible alternative explanations as OPEN, SUPPORTED,
   WEAKENED, or REJECTED.

Every assertion must cite exact ids from the frozen evidence catalog. UNKNOWN
is the correct status when evidence is absent; never fill a section by guessing.
For each assessment, status describes the finding's effect on additional heating
and strict threshold crossing: SUPPORTIVE favors crossing, LIMITING opposes it,
MIXED contains material effects in both directions, and NOT_APPLICABLE means the
mechanism is irrelevant to the frozen task. It is not a label for whether a
hypothesis itself is true; use alternative_explanations for that.
Use the inspection tools when a catalog summary is insufficient. Do not predict
an exact daily maximum. End with a short causal chain, unresolved questions,
overall evidence quality, and a concrete reason why the investigation can stop
at the current as_of time.

Station profile and local mechanisms:
{profile.model_dump_json(indent=2)}
"""


def cited_evidence_ids(findings: InvestigationFindings) -> set[str]:
    cited: set[str] = set()
    assessments = [
        findings.phenomenon,
        findings.regional_consistency,
        findings.normal_comparison,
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
    return cited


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
            tools=[inspect_evidence_group, inspect_prediction_inputs],
            output_type=InvestigationFindings,
        )

    def build_session_agent(
        self, profile: StationProfile
    ) -> Agent[InvestigatorRunContext]:
        """Build the production investigator with bounded evidence tools."""
        return Agent[InvestigatorRunContext](
            name=f"{profile.station} Scientific Weather Investigator",
            instructions=build_scientific_investigator_instructions(profile),
            model=self.model,
            tools=[
                list_investigation_tools,
                collect_investigation_evidence,
                inspect_investigation_evidence,
            ],
            output_type=InvestigationFindings,
        )

    async def investigate(
        self, request: AnalysisRequest, profile: StationProfile
    ) -> InvestigationCaseFile:
        if request.threshold_question is None:
            raise ValueError("scientific threshold investigation requires a task")
        context = WeatherRunContext(request=request)
        payload = json.loads(build_agent_input(request))
        payload["instruction"] = (
            "Create a neutral scientific case file. Inspect evidence as needed; "
            "do not issue the final threshold recommendation."
        )
        known_ids = {item.evidence_id for item in request.evidence.items}
        for attempt in range(2):
            result = await self.run_agent(
                self.build_agent(profile),
                input=json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
                context=context,
                max_turns=self.max_turns,
            )
            findings = result.final_output
            if not isinstance(findings, InvestigationFindings):
                raise TypeError("Agents SDK returned unexpected investigation output")
            unknown_ids = sorted(cited_evidence_ids(findings) - known_ids)
            if not unknown_ids:
                return InvestigationCaseFile(
                    station=request.evidence.station,
                    as_of=request.evidence.as_of,
                    case_file_version=CASE_FILE_VERSION,
                    task=request.threshold_question,
                    evidence_ids=sorted(known_ids),
                    findings=findings,
                )
            payload["validation_feedback"] = (
                "Unknown evidence ids: "
                + ", ".join(unknown_ids)
                + ". Copy ids exactly from evidence_catalog or remove the claim."
            )
            if attempt == 1:
                raise ValueError(
                    "investigation cites unknown evidence: " + ", ".join(unknown_ids)
                )
        raise AssertionError("unreachable scientific-investigation retry state")

    async def investigate_session(
        self,
        session: InvestigationSession,
        threshold_question: ThresholdQuestion,
        previous_state: WeatherState | None,
    ) -> InvestigationCaseFile:
        """Dynamically collect evidence, then freeze one neutral case file."""
        payload = json.loads(compact_session_status(session))
        payload["threshold_question"] = threshold_question.model_dump(mode="json")
        payload["previous_state"] = (
            previous_state.model_dump(mode="json") if previous_state else None
        )
        payload["instruction"] = (
            "Investigate the strict-GT task. Use the bounded evidence tools only "
            "when they can distinguish live physical hypotheses, then produce "
            "the neutral findings. Do not issue the final threshold recommendation."
        )
        context = InvestigatorRunContext(session=session)
        for attempt in range(2):
            result = await self.run_agent(
                self.build_session_agent(session.profile),
                input=json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
                context=context,
                max_turns=self.max_turns,
            )
            findings = result.final_output
            if not isinstance(findings, InvestigationFindings):
                raise TypeError("Agents SDK returned unexpected investigation output")
            snapshot = session.snapshot()
            known_ids = {item.evidence_id for item in snapshot.items}
            unknown_ids = sorted(cited_evidence_ids(findings) - known_ids)
            if not unknown_ids:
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
                    findings=findings,
                )
            payload = json.loads(compact_session_status(session))
            payload["threshold_question"] = threshold_question.model_dump(mode="json")
            payload["previous_state"] = (
                previous_state.model_dump(mode="json") if previous_state else None
            )
            payload["validation_feedback"] = (
                "Unknown evidence ids: "
                + ", ".join(unknown_ids)
                + ". Inspect the current evidence and copy ids exactly."
            )
            if attempt == 1:
                raise ValueError(
                    "investigation cites unknown evidence: " + ", ".join(unknown_ids)
                )
        raise AssertionError("unreachable dynamic-investigation retry state")
