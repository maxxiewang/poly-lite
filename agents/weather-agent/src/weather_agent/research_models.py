"""Versioned investigation records, separate from the public task contract."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class ResearchQuestion(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: Literal[
        "STATION_EVOLUTION", "CLOUD_AND_RADIATION", "FORECAST_COMPARISON",
        "BACKGROUND_FIELDS",
    ]
    question: str = Field(min_length=1)
    hypothesis: str = Field(min_length=1)
    expected_support: str = Field(min_length=1)
    expected_counter: str = Field(min_length=1)


class PhysicalDiagnosis(BaseModel):
    """First pass: neither the threshold nor forecast temperatures are supplied."""

    model_config = ConfigDict(extra="forbid")

    observed_evolution: str = Field(min_length=1)
    supporting_evidence_ids: list[str] = Field(default_factory=list)
    competing_explanations: list[str] = Field(min_length=1, max_length=4)
    research_questions: list[ResearchQuestion] = Field(default_factory=list, max_length=3)
    unresolved_questions: list[str] = Field(default_factory=list)
    stop_reason: str = Field(min_length=1)


class ResearchAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request: ResearchQuestion
    status: Literal["AVAILABLE", "PARTIAL", "UNAVAILABLE"]
    evidence_ids: list[str] = Field(default_factory=list)
    facts: list[dict[str, Any]] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)


class ResearchAudit(BaseModel):
    model_config = ConfigDict(extra="forbid")

    protocol_version: Literal["weather-research-v1"] = "weather-research-v1"
    diagnosis: PhysicalDiagnosis
    answers: list[ResearchAnswer] = Field(default_factory=list)
    forecast_comparison: dict[str, Any] = Field(default_factory=dict)
    observation_context: dict[str, Any] = Field(default_factory=dict)
    limitations: list[str] = Field(default_factory=list)
    # Evidence quality and model self-confidence are not forecast calibration.
    reliability_status: Literal["NOT_EVALUATED"] = "NOT_EVALUATED"


class ThresholdReasoning(BaseModel):
    """The manager must expose the actual bridge from observations to the event."""

    model_config = ConfigDict(extra="forbid")

    decisive_evidence_ids: list[str] = Field(default_factory=list, max_length=5)
    observed_process: str = Field(min_length=1)
    remaining_warming_argument: str = Field(min_length=1)
    forecast_role: Literal["SUPPORTED_BY_LIVE_EVIDENCE", "LIVE_DEPARTURE", "INCONCLUSIVE", "UNAVAILABLE"]
    forecast_comparison: str = Field(min_length=1)
    strongest_counterargument_response: str = Field(min_length=1)
    unresolved_assumptions: list[str] = Field(default_factory=list)


class EvidenceFact(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str
    value: str


class ResearchAssessment(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    status: str
    finding: str
    supporting_evidence_ids: list[str] = Field(default_factory=list)
    counter_evidence_ids: list[str] = Field(default_factory=list)
    missing_evidence: list[str] = Field(default_factory=list)
