"""Core business objects shared by the weather pipeline and analyst."""

from __future__ import annotations

from datetime import date, datetime
from enum import Enum
from typing import Any, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator


SUPPORTED_STATIONS = frozenset({"ZBAA", "ZHHH", "LEMD", "KDAL", "SBGR"})


class PathTendency(str, Enum):
    """Expected daily temperature path relative to the frozen baseline."""

    BASELINE = "BASELINE"
    COLD = "COLD"
    HOT = "HOT"
    UNRESOLVED = "UNRESOLVED"


class HeatingPhase(str, Enum):
    """Current stage of the observed daytime heating process."""

    NOT_STARTED = "NOT_STARTED"
    HEATING = "HEATING"
    STALLED = "STALLED"
    RECOVERING = "RECOVERING"
    ACCELERATING = "ACCELERATING"
    PEAK_LIKELY_REACHED = "PEAK_LIKELY_REACHED"


class Predictability(str, Enum):
    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"


class ObservedPathStatus(str, Enum):
    BELOW_BASELINE = "BELOW_BASELINE"
    NEAR_BASELINE = "NEAR_BASELINE"
    ABOVE_BASELINE = "ABOVE_BASELINE"
    UNKNOWN = "UNKNOWN"


class RecoveryLevel(str, Enum):
    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"
    UNRESOLVED = "UNRESOLVED"


class SignalTransition(str, Enum):
    """Deterministic relationship between a proposal and the persisted path."""

    INITIAL = "INITIAL"
    STABLE = "STABLE"
    STATE_UPDATE = "STATE_UPDATE"
    PATH_CHANGE_PENDING = "PATH_CHANGE_PENDING"
    PATH_CHANGE_CONFIRMED = "PATH_CHANGE_CONFIRMED"
    INELIGIBLE_UPDATE = "INELIGIBLE_UPDATE"


class EvidenceItem(BaseModel):
    """One traceable observation or deterministic calculation."""

    model_config = ConfigDict(extra="forbid")

    evidence_id: str = Field(min_length=1)
    source: str = Field(min_length=1)
    source_group: str = Field(min_length=1)
    observed_at: datetime
    available_at: datetime
    summary: str = Field(min_length=1)
    values: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_timestamps(self) -> "EvidenceItem":
        if self.observed_at.tzinfo is None or self.available_at.tzinfo is None:
            raise ValueError("evidence timestamps must be timezone-aware")
        if self.available_at < self.observed_at:
            raise ValueError("available_at cannot precede observed_at")
        return self


class EvidencePackage(BaseModel):
    """Frozen facts made available to one analysis run."""

    model_config = ConfigDict(extra="forbid")

    station: str
    as_of: datetime
    items: list[EvidenceItem] = Field(default_factory=list)
    baseline_model_version: Optional[str] = None

    @model_validator(mode="after")
    def validate_snapshot(self) -> "EvidencePackage":
        if self.station not in SUPPORTED_STATIONS:
            raise ValueError(f"unsupported station: {self.station}")
        if self.as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")
        future_items = [
            item.evidence_id for item in self.items if item.available_at > self.as_of
        ]
        if future_items:
            raise ValueError(
                "evidence was not available at as_of: " + ", ".join(future_items)
            )
        return self


class WeatherState(BaseModel):
    """Last validated business state for one airport-day."""

    model_config = ConfigDict(extra="forbid")

    station: str
    local_date: date
    path_tendency: PathTendency = PathTendency.UNRESOLVED
    heating_phase: HeatingPhase = HeatingPhase.NOT_STARTED
    dominant_mechanism: Optional[str] = None
    predictability: Predictability = Predictability.LOW
    last_updated_at: Optional[datetime] = None
    path_confirmation_count: int = Field(default=0, ge=0)
    pending_path_tendency: Optional[PathTendency] = None
    pending_path_confirmation_count: int = Field(default=0, ge=0)
    evidence_signatures: dict[str, str] = Field(default_factory=dict)
    last_supporting_evidence_ids: list[str] = Field(default_factory=list)
    last_counter_evidence_ids: list[str] = Field(default_factory=list)
    last_invalidation_conditions: list[str] = Field(default_factory=list)
    last_rationale: Optional[str] = None
    last_transition: SignalTransition = SignalTransition.INITIAL

    @model_validator(mode="after")
    def validate_station(self) -> "WeatherState":
        if self.station not in SUPPORTED_STATIONS:
            raise ValueError(f"unsupported station: {self.station}")
        if self.last_updated_at is not None and self.last_updated_at.tzinfo is None:
            raise ValueError("last_updated_at must be timezone-aware")
        return self


class AnalysisProposal(BaseModel):
    """Structured mechanism assessment returned by the LLM."""

    model_config = ConfigDict(extra="forbid")

    path_tendency: PathTendency
    heating_phase: HeatingPhase
    dominant_mechanism: Optional[str] = None
    predictability: Predictability
    observed_path_status: ObservedPathStatus = ObservedPathStatus.UNKNOWN
    heating_debt_c: Optional[float] = None
    recovery_capacity: RecoveryLevel = RecoveryLevel.UNRESOLVED
    hot_breakout_potential: RecoveryLevel = RecoveryLevel.UNRESOLVED
    supporting_evidence_ids: list[str] = Field(default_factory=list)
    counter_evidence_ids: list[str] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)
    invalidation_conditions: list[str] = Field(default_factory=list)
    next_watch_conditions: list[str] = Field(default_factory=list)
    rationale: str = Field(min_length=1)


class WeatherSignal(AnalysisProposal):
    """Validated business record persisted after deterministic checks."""

    station: str
    as_of: datetime
    signal_eligible: bool
    policy_version: str = Field(min_length=1)
    forecast_high_temperature_c: Optional[float] = None
    forecast_high_temperature_lower_c: Optional[float] = None
    forecast_high_temperature_upper_c: Optional[float] = None
    temperature_outlook_sample_days: Optional[int] = Field(default=None, ge=1)
    temperature_outlook_version: Optional[str] = None
    proposed_path_tendency: Optional[PathTendency] = None
    transition_status: SignalTransition = SignalTransition.INITIAL
    path_confirmation_count: int = Field(default=0, ge=0)
    pending_path_tendency: Optional[PathTendency] = None
    pending_path_confirmation_count: int = Field(default=0, ge=0)
    new_evidence_groups: list[str] = Field(default_factory=list)
    material_new_evidence_groups: list[str] = Field(default_factory=list)
    supporting_evidence_groups: list[str] = Field(default_factory=list)
    counter_evidence_groups: list[str] = Field(default_factory=list)
    continuity_reason: Optional[str] = None

    @model_validator(mode="after")
    def validate_identity(self) -> "WeatherSignal":
        if self.station not in SUPPORTED_STATIONS:
            raise ValueError(f"unsupported station: {self.station}")
        if self.as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")
        temperatures = (
            self.forecast_high_temperature_lower_c,
            self.forecast_high_temperature_c,
            self.forecast_high_temperature_upper_c,
        )
        if any(value is not None for value in temperatures):
            if any(value is None for value in temperatures):
                raise ValueError("temperature outlook requires lower, central and upper")
            lower, central, upper = temperatures
            if not lower <= central <= upper:
                raise ValueError("temperature outlook must be ordered lower <= central <= upper")
        return self


class AnalysisRequest(BaseModel):
    """Complete, serializable input for one analyst run."""

    model_config = ConfigDict(extra="forbid")

    evidence: EvidencePackage
    previous_state: Optional[WeatherState] = None
    observation_context: Optional["ObservationContext"] = None

    @model_validator(mode="after")
    def validate_station_alignment(self) -> "AnalysisRequest":
        if self.previous_state and self.previous_state.station != self.evidence.station:
            raise ValueError("previous state and evidence station must match")
        return self


class ObservationContext(BaseModel):
    """Deterministic evidence delta supplied to the analyst before inference."""

    model_config = ConfigDict(extra="forbid")

    previous_updated_at: Optional[datetime] = None
    elapsed_minutes: Optional[float] = Field(default=None, ge=0)
    changed_evidence_groups: list[str] = Field(default_factory=list)
    unchanged_evidence_groups: list[str] = Field(default_factory=list)
    material_changed_groups: list[str] = Field(default_factory=list)
    previous_path_tendency: Optional[PathTendency] = None
    pending_path_tendency: Optional[PathTendency] = None
    pending_path_confirmation_count: int = Field(default=0, ge=0)
