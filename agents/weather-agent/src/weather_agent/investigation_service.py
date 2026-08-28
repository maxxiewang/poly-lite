"""Application service for dynamic, frozen-time weather investigations."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from zoneinfo import ZoneInfo

from weather_agent.evidence_pipeline import EvidenceEnricher
from weather_agent.investigation import (
    InvestigationSession,
    InvestigationToolRegistry,
    InvestigationTrace,
)
from weather_agent.models import WeatherSignal, WeatherState
from weather_agent.ports import (
    EvidenceProvider,
    InvestigationRepository,
    WeatherInvestigator,
    WeatherRepository,
)
from weather_agent.profiles import StationProfileRepository
from weather_agent.validation import validate_proposal


@dataclass(frozen=True)
class InvestigationAnalysisRun:
    signal: WeatherSignal
    state: WeatherState
    trace: InvestigationTrace


class WeatherInvestigationService:
    def __init__(
        self,
        *,
        initial_provider: EvidenceProvider,
        registry: InvestigationToolRegistry,
        enrichers: list[EvidenceEnricher],
        investigator: WeatherInvestigator,
        repository: WeatherRepository,
        investigation_repository: InvestigationRepository,
        profiles: StationProfileRepository | None = None,
        max_tool_calls: int = 4,
    ) -> None:
        self.initial_provider = initial_provider
        self.registry = registry
        self.enrichers = enrichers
        self.investigator = investigator
        self.repository = repository
        self.investigation_repository = investigation_repository
        self.profiles = profiles or StationProfileRepository()
        self.max_tool_calls = max_tool_calls

    async def run(self, station: str, as_of: datetime) -> InvestigationAnalysisRun:
        if as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")
        profile = self.profiles.load(station)
        local_date = as_of.astimezone(ZoneInfo(profile.timezone)).date()
        previous_state = self.repository.load_state(profile.station, local_date)
        initial = await self.initial_provider.collect(
            profile.station, as_of, profile
        )
        session = InvestigationSession(
            station=profile.station,
            as_of=as_of,
            profile=profile,
            initial_evidence=initial,
            registry=self.registry,
            enrichers=self.enrichers,
            max_tool_calls=self.max_tool_calls,
        )
        proposal = await self.investigator.investigate(session, previous_state)
        final_evidence = session.snapshot()
        signal = validate_proposal(proposal, final_evidence, profile)
        state = WeatherState(
            station=profile.station,
            local_date=local_date,
            path_tendency=signal.path_tendency,
            heating_phase=signal.heating_phase,
            dominant_mechanism=signal.dominant_mechanism,
            predictability=signal.predictability,
            last_updated_at=signal.as_of,
        )
        session.complete(signal.uncertainties)
        self.repository.save(signal, state)
        self.investigation_repository.save_investigation(session.trace)
        return InvestigationAnalysisRun(
            signal=signal,
            state=state,
            trace=session.trace.model_copy(deep=True),
        )
