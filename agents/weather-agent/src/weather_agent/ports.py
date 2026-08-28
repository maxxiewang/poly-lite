"""Framework-neutral interfaces around the application core."""

from __future__ import annotations

from datetime import date, datetime
from typing import Protocol

from weather_agent.models import (
    AnalysisProposal,
    AnalysisRequest,
    EvidencePackage,
    WeatherSignal,
    WeatherState,
)
from weather_agent.profiles import StationProfile


class EvidenceProvider(Protocol):
    async def collect(
        self, station: str, as_of: datetime, profile: StationProfile
    ) -> EvidencePackage: ...


class WeatherAnalyst(Protocol):
    async def analyze(
        self, request: AnalysisRequest, profile: StationProfile
    ) -> AnalysisProposal: ...


class WeatherRepository(Protocol):
    def load_state(self, station: str, local_date: date) -> WeatherState | None: ...

    def save(self, signal: WeatherSignal, state: WeatherState) -> None: ...
