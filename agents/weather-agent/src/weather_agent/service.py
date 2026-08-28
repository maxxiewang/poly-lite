"""Traditional Python orchestration around the probabilistic analyst."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from zoneinfo import ZoneInfo

from weather_agent.models import AnalysisRequest, EvidencePackage, WeatherSignal, WeatherState
from weather_agent.ports import EvidenceProvider, WeatherAnalyst, WeatherRepository
from weather_agent.profiles import StationProfileRepository
from weather_agent.validation import validate_proposal


@dataclass(frozen=True)
class AnalysisRun:
    signal: WeatherSignal
    state: WeatherState
    evidence: EvidencePackage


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

    async def run(self, station: str, as_of: datetime) -> AnalysisRun:
        if as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")
        profile = self.profiles.load(station)
        local_date = as_of.astimezone(ZoneInfo(profile.timezone)).date()
        previous_state = self.repository.load_state(profile.station, local_date)
        evidence = await self.evidence_provider.collect(
            profile.station, as_of, profile
        )
        request = AnalysisRequest(evidence=evidence, previous_state=previous_state)
        proposal = await self.analyst.analyze(request, profile)
        signal = validate_proposal(proposal, evidence, profile)
        state = WeatherState(
            station=profile.station,
            local_date=local_date,
            path_tendency=signal.path_tendency,
            heating_phase=signal.heating_phase,
            dominant_mechanism=signal.dominant_mechanism,
            predictability=signal.predictability,
            last_updated_at=signal.as_of,
        )
        self.repository.save(signal, state)
        return AnalysisRun(signal=signal, state=state, evidence=evidence)
