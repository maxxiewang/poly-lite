"""Framework-neutral interfaces around the application core."""

from __future__ import annotations

from datetime import date, datetime
from typing import TYPE_CHECKING, Protocol

from weather_agent.models import (
    AnalystDecision,
    AnalysisProposal,
    AnalysisRequest,
    AnalogDaySelection,
    AnalogOutcomeContext,
    EvidencePackage,
    HeatingDecisionTrace,
    InvestigationCaseFile,
    TaskDecisionReport,
    ThresholdDecisionTrace,
    ThresholdQuestion,
    WeatherSignal,
    WeatherState,
)
from weather_agent.profiles import StationProfile

if TYPE_CHECKING:
    from weather_agent.investigation import InvestigationSession, InvestigationTrace


class EvidenceProvider(Protocol):
    async def collect(
        self, station: str, as_of: datetime, profile: StationProfile
    ) -> EvidencePackage: ...


class WeatherAnalyst(Protocol):
    async def analyze(
        self, request: AnalysisRequest, profile: StationProfile
    ) -> AnalysisProposal | AnalystDecision: ...


class WeatherInvestigator(Protocol):
    async def investigate(
        self, session: InvestigationSession, previous_state: WeatherState | None
    ) -> AnalysisProposal: ...


class ScientificWeatherInvestigator(Protocol):
    async def investigate_session(
        self,
        session: InvestigationSession,
        threshold_question: ThresholdQuestion,
        previous_state: WeatherState | None,
    ) -> InvestigationCaseFile: ...


class SelectedAnalogOutcomeRevealer(Protocol):
    async def reveal(
        self,
        evidence: EvidencePackage,
        selection: AnalogDaySelection,
        profile: StationProfile,
    ) -> tuple[EvidencePackage, AnalogOutcomeContext | None]: ...


class WeatherRepository(Protocol):
    def load_state(self, station: str, local_date: date) -> WeatherState | None: ...

    def list_task_reports(self, station: str) -> list[TaskDecisionReport]: ...

    def save(
        self,
        signal: WeatherSignal,
        state: WeatherState,
        evidence: EvidencePackage | None = None,
        decision_trace: HeatingDecisionTrace | ThresholdDecisionTrace | None = None,
        investigation_trace: InvestigationTrace | None = None,
        task_report: TaskDecisionReport | None = None,
    ) -> None: ...


class InvestigationRepository(Protocol):
    def save_investigation(self, trace: InvestigationTrace) -> None: ...
