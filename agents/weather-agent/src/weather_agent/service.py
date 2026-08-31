"""Traditional Python orchestration around the probabilistic analyst."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from zoneinfo import ZoneInfo

from weather_agent.models import (
    AnalysisRequest,
    AnalystDecision,
    EvidencePackage,
    HeatingDecisionTrace,
    ThresholdDecisionTrace,
    ThresholdQuestion,
    WeatherSignal,
    WeatherState,
)
from weather_agent.ports import EvidenceProvider, WeatherAnalyst, WeatherRepository
from weather_agent.profiles import StationProfileRepository
from weather_agent.sequential import (
    build_observation_context,
    stabilize_weather_signal,
)
from weather_agent.validation import validate_decision_trace, validate_proposal


@dataclass(frozen=True)
class AnalysisRun:
    signal: WeatherSignal
    state: WeatherState
    evidence: EvidencePackage
    decision_trace: HeatingDecisionTrace | ThresholdDecisionTrace | None = None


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
        raw_signal = None
        decision_trace = None
        for attempt in range(2):
            analyst_output = await self.analyst.analyze(request, profile)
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
                    validate_decision_trace(decision_trace, evidence)
                raw_signal = validate_proposal(
                    proposal,
                    evidence,
                    profile,
                    threshold_question=request.threshold_question,
                )
                break
            except ValueError as error:
                unknown_evidence = str(error).startswith(
                    ("proposal cites unknown evidence:", "decision trace cites unknown evidence:")
                )
                if not unknown_evidence or attempt == 1:
                    raise
        assert raw_signal is not None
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


def build_threshold_question(
    evidence: EvidencePackage, threshold_c: float
) -> ThresholdQuestion:
    """Build deterministic context for one reported-METAR threshold event."""
    current_max = None
    samples: list[float] = []
    for item in evidence.items:
        if item.source_group == "heating_chain_features":
            value = item.values.get("maximum_temperature_c_so_far")
            if isinstance(value, (int, float)):
                current_max = float(value)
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
        historical_sample_days=len(samples) or None,
    )
    required_report = question.required_reported_temperature_c
    assert required_report is not None
    return question.model_copy(
        update={
            "remaining_warming_required_c": (
                round(max(0.0, required_report - current_max), 3)
                if current_max is not None
                else None
            ),
            "already_crossed": (
                current_max is not None and current_max > threshold_c
            ),
            "historical_cross_rate": (
                round(sum(value > threshold_c for value in samples) / len(samples), 6)
                if samples
                else None
            ),
        }
    )
