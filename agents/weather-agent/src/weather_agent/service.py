"""Traditional Python orchestration around the probabilistic analyst."""

from __future__ import annotations

import asyncio
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, TypeVar
from uuid import uuid4
from zoneinfo import ZoneInfo

from weather_agent.evidence_pipeline import EvidenceEnricher
from weather_agent.evidence_roles import build_evidence_catalog
from weather_agent.investigation import (
    InvestigationSession,
    InvestigationRunStatus,
    InvestigationToolRegistry,
    InvestigationTrace,
)
from weather_agent.models import (
    AnalysisRequest,
    AnalogDaySelectionStatus,
    AnalystDecision,
    EvidencePackage,
    HeatingDecisionTrace,
    TaskDecisionReport,
    ThresholdDecisionTrace,
    ThresholdQuestion,
    ThresholdTaskIdentity,
    WeatherSignal,
    WeatherState,
    WorkflowStageTiming,
)
from weather_agent.ports import (
    EvidenceProvider,
    InvestigationRepository,
    ScientificWeatherInvestigator,
    SelectedAnalogOutcomeRevealer,
    WeatherAnalyst,
    WeatherRepository,
)
from weather_agent.profiles import StationProfile, StationProfileRepository
from weather_agent.task_reporting import (
    apply_threshold_monotonicity_guard,
    build_task_decision_report,
)
from weather_agent.sequential import (
    build_observation_context,
    stabilize_weather_signal,
)
from weather_agent.validation import (
    missing_evidence_requirements,
    validate_decision_trace,
    validate_proposal,
)


T = TypeVar("T")
ANALOG_OUTCOME_CASE_FILE_VERSION = "scientific-case-file-v7"
ANALOG_TAF_CASE_FILE_VERSION = "scientific-case-file-v8"
ANALOG_CORRIDOR_CASE_FILE_VERSION = "scientific-case-file-v9"


@dataclass(frozen=True)
class AnalysisRun:
    signal: WeatherSignal
    state: WeatherState
    evidence: EvidencePackage
    decision_trace: HeatingDecisionTrace | ThresholdDecisionTrace | None = None
    investigation_trace: InvestigationTrace | None = None
    task_report: TaskDecisionReport | None = None
    workflow_timings: tuple[WorkflowStageTiming, ...] = ()


class WeatherAnalysisService:
    def __init__(
        self,
        evidence_provider: EvidenceProvider,
        analyst: WeatherAnalyst,
        repository: WeatherRepository,
        profiles: StationProfileRepository | None = None,
    ) -> None:
        self.evidence_provider = evidence_provider
        self.analyst = analyst
        self.repository = repository
        self.profiles = profiles or StationProfileRepository()

    async def run(
        self, station: str, as_of: datetime, *, threshold_c: float | None = None
    ) -> AnalysisRun:
        if as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")
        profile = self.profiles.load(station)
        local_date = as_of.astimezone(ZoneInfo(profile.timezone)).date()
        previous_state = self.repository.load_state(profile.station, local_date)
        evidence = await self.evidence_provider.collect(
            profile.station, as_of, profile
        )
        request = AnalysisRequest(
            evidence=evidence,
            previous_state=previous_state,
            observation_context=build_observation_context(evidence, previous_state),
            threshold_question=(
                build_threshold_question(evidence, threshold_c)
                if threshold_c is not None
                else None
            ),
        )
        raw_signal, decision_trace = await _analyze_frozen_request(
            self.analyst, request, profile
        )
        signal, state = stabilize_weather_signal(
            raw_signal,
            evidence,
            local_date,
            previous_state,
        )
        self.repository.save(signal, state, evidence, decision_trace)
        return AnalysisRun(
            signal=signal,
            state=state,
            evidence=evidence,
            decision_trace=decision_trace,
        )


class ScientificThresholdWorkflowService:
    """Production workflow: Python collection, frozen case file, debate."""

    def __init__(
        self,
        *,
        initial_provider: EvidenceProvider,
        registry: InvestigationToolRegistry,
        enrichers: list[EvidenceEnricher],
        investigator: ScientificWeatherInvestigator,
        analyst: WeatherAnalyst,
        repository: WeatherRepository,
        investigation_repository: InvestigationRepository,
        profiles: StationProfileRepository | None = None,
        max_tool_calls: int = 6,
        stage_timeout_seconds: float = 240.0,
        event_sink: Callable[[dict[str, Any]], None] | None = None,
        analog_outcome_revealer: SelectedAnalogOutcomeRevealer | None = None,
    ) -> None:
        self.initial_provider = initial_provider
        self.registry = registry
        self.enrichers = enrichers
        self.investigator = investigator
        self.analyst = analyst
        self.repository = repository
        self.investigation_repository = investigation_repository
        self.profiles = profiles or StationProfileRepository()
        self.max_tool_calls = max_tool_calls
        self.stage_timeout_seconds = stage_timeout_seconds
        self.event_sink = event_sink
        self.analog_outcome_revealer = analog_outcome_revealer

    async def run(
        self,
        station: str,
        as_of: datetime,
        *,
        threshold_c: float,
        request_id: str | None = None,
        task_id: str | None = None,
    ) -> AnalysisRun:
        if as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")
        if request_id is not None and not request_id.strip():
            raise ValueError("request_id cannot be blank")
        profile = self.profiles.load(station)
        local_date = as_of.astimezone(ZoneInfo(profile.timezone)).date()
        previous_state = self.repository.load_state(profile.station, local_date)
        timings: list[WorkflowStageTiming] = []
        investigation_id = task_id or str(uuid4())
        investigation_started_at = datetime.now(timezone.utc)
        task_identity = ThresholdTaskIdentity(
            task_id=investigation_id,
            request_id=request_id or investigation_id,
            station=profile.station,
            local_date=local_date,
            as_of=as_of,
            threshold_c=threshold_c,
            policy_version=profile.policy_version,
        )
        try:
            initial = await _run_stage(
                "initial_evidence",
                self.initial_provider.collect(profile.station, as_of, profile),
                timings,
                self.stage_timeout_seconds,
                self.event_sink,
            )
        except BaseException as error:
            failed_trace = InvestigationTrace(
                investigation_id=investigation_id,
                station=profile.station,
                as_of=as_of,
                task_identity=task_identity,
                started_at=investigation_started_at,
                completed_at=datetime.now(timezone.utc),
                status=InvestigationRunStatus.FAILED,
                error_type=type(error).__name__,
                failed_stage=_failed_stage(timings),
                failure_code=_safe_failure_code(error),
                failure_details=_safe_failure_details(error),
                max_tool_calls=self.max_tool_calls,
            )
            _persist_failed_investigation(
                self.investigation_repository,
                failed_trace,
                error,
                self.event_sink,
            )
            raise
        session = InvestigationSession(
            station=profile.station,
            as_of=as_of,
            profile=profile,
            initial_evidence=initial,
            registry=self.registry,
            enrichers=self.enrichers,
            max_tool_calls=self.max_tool_calls,
            investigation_id=investigation_id,
            task_identity=task_identity,
            started_at=investigation_started_at,
            event_sink=self.event_sink,
        )
        try:
            failure_boundary = "configured_evidence_prefetch"
            initial_evidence = session.snapshot()
            required_tools = self.registry.covering(
                missing_evidence_requirements(initial_evidence, profile)
            )
            # Data acquisition is deterministic infrastructure. Fetch every
            # configured station source in parallel so the investigator spends
            # model turns comparing mechanisms, not operating HTTP clients.
            prefetch_tools = list(
                dict.fromkeys([*required_tools, *self.registry.names()])
            )[: self.max_tool_calls]
            if prefetch_tools:
                prefetch_results = await _run_stage(
                    "configured_evidence_prefetch",
                    session.collect_many(prefetch_tools),
                    timings,
                    self.stage_timeout_seconds,
                    self.event_sink,
                )
                retry_tools = [
                    tool_name
                    for tool_name, result in prefetch_results.items()
                    if result.get("status") == "FAILED"
                ][: session.remaining_tool_calls]
                if retry_tools:
                    # One bounded workflow-level retry complements each
                    # provider's own transport retry. The LLM never performs
                    # collection retries, so a persistent failure becomes an
                    # explicit evidence gap instead of a tool-call loop.
                    await _run_stage(
                        "configured_evidence_retry",
                        session.collect_many(retry_tools),
                        timings,
                        self.stage_timeout_seconds,
                        self.event_sink,
                    )
                initial_evidence = session.snapshot()
            failure_boundary = "scientific_investigation"
            initial_question = build_threshold_question(
                initial_evidence, threshold_c, identity=task_identity
            )
            case_file = await _run_stage(
                "scientific_investigation",
                self.investigator.investigate_session(
                    session, initial_question, previous_state
                ),
                timings,
                self.stage_timeout_seconds,
                self.event_sink,
            )
            selection = case_file.findings.analog_day_selection
            if (
                self.analog_outcome_revealer is not None
                and selection is not None
                and selection.status is AnalogDaySelectionStatus.SELECTED
            ):
                failure_boundary = "selected_analog_outcome_reveal"
                outcome_package, outcome_context = await _run_stage(
                    "selected_analog_outcome_reveal",
                    self.analog_outcome_revealer.reveal(
                        session.snapshot(), selection, profile
                    ),
                    timings,
                    self.stage_timeout_seconds,
                    self.event_sink,
                )
                session.append_derived_evidence(
                    outcome_package,
                    action_name="reveal_selected_station_analog_outcomes",
                    arguments={
                        "selected_candidate_ids": selection.selected_candidate_ids,
                        "taf_comparison_status_by_candidate": (
                            {
                                item.candidate_id: item.status.value
                                for item in outcome_context.taf_comparisons
                            }
                            if outcome_context is not None
                            else {}
                        ),
                    },
                )
                if outcome_context is not None:
                    case_file = case_file.model_copy(
                        update={
                            "case_file_version": (
                                ANALOG_CORRIDOR_CASE_FILE_VERSION
                                if outcome_context.temperature_corridor is not None
                                else (
                                    ANALOG_TAF_CASE_FILE_VERSION
                                    if outcome_context.taf_comparisons
                                    else ANALOG_OUTCOME_CASE_FILE_VERSION
                                )
                            ),
                            "analog_outcome_context": outcome_context,
                        }
                    )
            failure_boundary = "threshold_debate"
            evidence = session.snapshot()
            final_question = build_threshold_question(
                evidence, threshold_c, identity=task_identity
            )
            case_file = case_file.model_copy(
                update={
                    "investigation_id": session.trace.investigation_id,
                    "task": final_question,
                    "evidence_ids": sorted(
                        item.evidence_id for item in evidence.items
                    ),
                    "evidence_catalog": build_evidence_catalog(evidence.items),
                }
            )
            request = AnalysisRequest(
                evidence=evidence,
                previous_state=previous_state,
                observation_context=build_observation_context(
                    evidence, previous_state
                ),
                threshold_question=final_question,
                investigation_case_file=case_file,
            )
            raw_signal, decision_trace = await _run_stage(
                "threshold_debate",
                _analyze_frozen_request(self.analyst, request, profile),
                timings,
                self.stage_timeout_seconds,
                self.event_sink,
            )
            failure_boundary = "python_validation"
            if not isinstance(decision_trace, ThresholdDecisionTrace):
                raise TypeError(
                    "scientific threshold workflow requires a threshold trace"
                )
            signal, state = stabilize_weather_signal(
                raw_signal,
                evidence,
                local_date,
                previous_state,
            )
            task_report = build_task_decision_report(
                signal,
                evidence,
                decision_trace,
                profile,
                model_name=str(
                    getattr(self.analyst, "model_name", type(self.analyst).__name__)
                ),
                workflow_timings=timings,
            )
            task_report = apply_threshold_monotonicity_guard(
                task_report,
                self.repository.list_task_reports(profile.station),
            )
            if any(
                failure.startswith("THRESHOLD_MONOTONICITY_CONFLICT:")
                for failure in task_report.publication_failures
            ):
                signal = signal.model_copy(
                    update={"threshold_signal_eligible": False}
                )
            session.complete(case_file.findings.unresolved_questions)
            failure_boundary = "persistence"
            self.repository.save(
                signal,
                state,
                evidence,
                decision_trace,
                investigation_trace=session.trace,
                task_report=task_report,
            )
        except BaseException as error:
            session.fail(
                type(error).__name__,
                failed_stage=_failed_stage(timings) or failure_boundary,
                failure_code=_safe_failure_code(error),
                failure_details=_safe_failure_details(error),
            )
            _persist_failed_investigation(
                self.investigation_repository,
                session.trace,
                error,
                self.event_sink,
            )
            raise
        return AnalysisRun(
            signal=signal,
            state=state,
            evidence=evidence,
            decision_trace=decision_trace,
            investigation_trace=session.trace.model_copy(deep=True),
            task_report=task_report,
            workflow_timings=tuple(timings),
        )


async def _run_stage(
    stage: str,
    operation: Awaitable[T],
    timings: list[WorkflowStageTiming],
    timeout_seconds: float,
    event_sink: Callable[[dict[str, Any]], None] | None,
) -> T:
    started_at = datetime.now(timezone.utc)
    started_clock = time.perf_counter()
    if event_sink:
        event_sink({"event": "stage_started", "stage": stage})
    status = "SUCCEEDED"
    try:
        return await asyncio.wait_for(operation, timeout=timeout_seconds)
    except asyncio.CancelledError:
        status = "FAILED"
        raise
    except asyncio.TimeoutError:
        status = "TIMED_OUT"
        raise
    except Exception:
        status = "FAILED"
        raise
    finally:
        completed_at = datetime.now(timezone.utc)
        timing = WorkflowStageTiming(
            stage=stage,
            started_at=started_at,
            completed_at=completed_at,
            duration_seconds=round(time.perf_counter() - started_clock, 3),
            status=status,
        )
        timings.append(timing)
        if event_sink:
            event_sink(
                {
                    "event": "stage_completed",
                    "stage": stage,
                    "status": status,
                    "duration_seconds": timing.duration_seconds,
                }
            )


async def _analyze_frozen_request(
    analyst: WeatherAnalyst,
    request: AnalysisRequest,
    profile: StationProfile,
) -> tuple[WeatherSignal, HeatingDecisionTrace | ThresholdDecisionTrace | None]:
    """Run and validate one analyst against exactly one frozen snapshot."""
    raw_signal = None
    decision_trace = None
    for attempt in range(2):
        analyst_output = await analyst.analyze(request, profile)
        if isinstance(analyst_output, AnalystDecision):
            proposal = analyst_output.proposal
            decision_trace = analyst_output.trace
            if decision_trace.final_proposal != proposal:
                raise ValueError(
                    "decision trace final proposal does not match analyst proposal"
                )
            if isinstance(decision_trace, ThresholdDecisionTrace):
                if (
                    decision_trace.investigation_case_file.task
                    != request.threshold_question
                ):
                    raise ValueError(
                        "decision trace task does not match the frozen threshold question"
                    )
        else:
            proposal = analyst_output
            decision_trace = None
        try:
            if decision_trace is not None:
                validate_decision_trace(decision_trace, request.evidence)
            raw_signal = validate_proposal(
                proposal,
                request.evidence,
                profile,
                threshold_question=request.threshold_question,
            )
            break
        except ValueError as error:
            unknown_evidence = str(error).startswith(
                (
                    "proposal cites unknown evidence:",
                    "decision trace cites unknown evidence:",
                )
            )
            if not unknown_evidence or attempt == 1:
                raise
    assert raw_signal is not None
    return raw_signal, decision_trace


def build_threshold_question(
    evidence: EvidencePackage,
    threshold_c: float,
    *,
    identity: ThresholdTaskIdentity | None = None,
) -> ThresholdQuestion:
    """Build deterministic context for one reported-METAR threshold event."""
    current_max = None
    current_temperature = None
    for item in evidence.items:
        if item.source_group == "heating_chain_features":
            value = item.values.get("maximum_temperature_c_so_far")
            if isinstance(value, (int, float)):
                current_max = float(value)
            latest = item.values.get("latest_temperature_c")
            if isinstance(latest, (int, float)):
                current_temperature = float(latest)
    question = ThresholdQuestion(
        threshold_c=threshold_c,
        current_max_temperature_c=current_max,
        current_temperature_c=current_temperature,
        identity=identity,
    )
    required_report = question.required_reported_temperature_c
    assert required_report is not None
    already_crossed = current_max is not None and current_max > threshold_c
    return question.model_copy(
        update={
            "remaining_warming_required_c": (
                0.0
                if already_crossed
                else round(max(0.0, required_report - current_temperature), 3)
                if current_temperature is not None
                else None
            ),
            "already_crossed": already_crossed,
        }
    )


def _persist_failed_investigation(
    repository: InvestigationRepository,
    trace: InvestigationTrace,
    original_error: BaseException,
    event_sink: Callable[[dict[str, Any]], None] | None,
) -> None:
    """Preserve the original workflow error if audit persistence also fails."""
    try:
        repository.save_investigation(trace)
    except Exception as audit_error:
        message = (
            "failed to persist investigation audit: "
            f"{type(audit_error).__name__}: {audit_error}"
        )
        add_note = getattr(original_error, "add_note", None)
        if add_note is not None:
            add_note(message)
        if event_sink is not None:
            event_sink(
                {
                    "event": "investigation_audit_failed",
                    "investigation_id": trace.investigation_id,
                    "error_type": type(audit_error).__name__,
                }
            )


def _failed_stage(timings: list[WorkflowStageTiming]) -> str | None:
    return next(
        (
            timing.stage
            for timing in reversed(timings)
            if timing.status != "SUCCEEDED"
        ),
        None,
    )


def _safe_failure_code(error: BaseException) -> str | None:
    value = getattr(error, "failure_code", None)
    return value if isinstance(value, str) and value else None


def _safe_failure_details(error: BaseException) -> list[str]:
    values = getattr(error, "failure_details", ())
    if not isinstance(values, (list, tuple)):
        return []
    return [str(value)[:500] for value in values[:20] if str(value)]
