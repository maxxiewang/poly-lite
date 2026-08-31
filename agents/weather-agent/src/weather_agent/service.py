"""Traditional Python orchestration around the probabilistic analyst."""

from __future__ import annotations

import asyncio
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, TypeVar
from zoneinfo import ZoneInfo

from weather_agent.evidence_pipeline import EvidenceEnricher
from weather_agent.investigation import (
    InvestigationSession,
    InvestigationToolRegistry,
    InvestigationTrace,
)
from weather_agent.models import (
    AnalysisRequest,
    AnalystDecision,
    EvidencePackage,
    HeatingDecisionTrace,
    ThresholdDecisionTrace,
    ThresholdQuestion,
    WeatherSignal,
    WeatherState,
    WorkflowStageTiming,
)
from weather_agent.ports import (
    EvidenceProvider,
    InvestigationRepository,
    ScientificWeatherInvestigator,
    WeatherAnalyst,
    WeatherRepository,
)
from weather_agent.profiles import StationProfile, StationProfileRepository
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


@dataclass(frozen=True)
class AnalysisRun:
    signal: WeatherSignal
    state: WeatherState
    evidence: EvidencePackage
    decision_trace: HeatingDecisionTrace | ThresholdDecisionTrace | None = None
    investigation_trace: InvestigationTrace | None = None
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
    """Production workflow: dynamic investigation, frozen case file, debate."""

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

    async def run(
        self, station: str, as_of: datetime, *, threshold_c: float
    ) -> AnalysisRun:
        if as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")
        profile = self.profiles.load(station)
        local_date = as_of.astimezone(ZoneInfo(profile.timezone)).date()
        previous_state = self.repository.load_state(profile.station, local_date)
        timings: list[WorkflowStageTiming] = []
        initial = await _run_stage(
            "initial_evidence",
            self.initial_provider.collect(profile.station, as_of, profile),
            timings,
            self.stage_timeout_seconds,
            self.event_sink,
        )
        session = InvestigationSession(
            station=profile.station,
            as_of=as_of,
            profile=profile,
            initial_evidence=initial,
            registry=self.registry,
            enrichers=self.enrichers,
            max_tool_calls=self.max_tool_calls,
            event_sink=self.event_sink,
        )
        initial_evidence = session.snapshot()
        required_tools = self.registry.covering(
            missing_evidence_requirements(initial_evidence, profile)
        )
        # Data acquisition is deterministic infrastructure. Fetch every
        # configured station source in parallel so the investigator spends its
        # model turns comparing mechanisms, not serially discovering cheap APIs.
        prefetch_tools = list(
            dict.fromkeys([*required_tools, *self.registry.names()])
        )[: self.max_tool_calls]
        if prefetch_tools:
            await _run_stage(
                "configured_evidence_prefetch",
                session.collect_many(prefetch_tools),
                timings,
                self.stage_timeout_seconds,
                self.event_sink,
            )
            initial_evidence = session.snapshot()
        initial_question = build_threshold_question(initial_evidence, threshold_c)
        case_file = await _run_stage(
            "scientific_investigation",
            self.investigator.investigate_session(
                session, initial_question, previous_state
            ),
            timings,
            self.stage_timeout_seconds,
            self.event_sink,
        )
        evidence = session.snapshot()
        final_question = build_threshold_question(evidence, threshold_c)
        case_file = case_file.model_copy(
            update={
                "task": final_question,
                "evidence_ids": sorted(
                    item.evidence_id for item in evidence.items
                ),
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
        if not isinstance(decision_trace, ThresholdDecisionTrace):
            raise TypeError("scientific threshold workflow requires a threshold trace")
        signal, state = stabilize_weather_signal(
            raw_signal,
            evidence,
            local_date,
            previous_state,
        )
        session.complete(case_file.findings.unresolved_questions)
        self.repository.save(signal, state, evidence, decision_trace)
        self.investigation_repository.save_investigation(session.trace)
        return AnalysisRun(
            signal=signal,
            state=state,
            evidence=evidence,
            decision_trace=decision_trace,
            investigation_trace=session.trace.model_copy(deep=True),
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
    evidence: EvidencePackage, threshold_c: float
) -> ThresholdQuestion:
    """Build deterministic context for one reported-METAR threshold event."""
    current_max = None
    current_temperature = None
    samples: list[float] = []
    for item in evidence.items:
        if item.source_group == "heating_chain_features":
            value = item.values.get("maximum_temperature_c_so_far")
            if isinstance(value, (int, float)):
                current_max = float(value)
            latest = item.values.get("latest_temperature_c")
            if isinstance(latest, (int, float)):
                current_temperature = float(latest)
        elif item.source_group == "temperature_outlook":
            raw_samples = item.values.get("forecast_sample_highs_c") or []
            samples = [
                float(value)
                for value in raw_samples
                if isinstance(value, (int, float))
            ]
    question = ThresholdQuestion(
        threshold_c=threshold_c,
        current_max_temperature_c=current_max,
        current_temperature_c=current_temperature,
        historical_sample_days=len(samples) or None,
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
            "historical_cross_rate": (
                round(sum(value > threshold_c for value in samples) / len(samples), 6)
                if samples
                else None
            ),
        }
    )
