"""Core business objects shared by the weather pipeline and analyst."""

from __future__ import annotations

from datetime import date, datetime
from enum import Enum
from math import floor
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from weather_agent.research_models import (
    EvidenceFact, ResearchAssessment, ResearchAudit, ThresholdReasoning,
)


SUPPORTED_STATIONS = frozenset(
    {
        "ZBAA",
        "ZHHH",
        "ZUUU",
        "ZUCK",
        "ZSPD",
        "ZSQD",
        "RKSI",
        "RKPK",
        "UUWW",
        "LLBG",
        "FACT",
        "SAEZ",
        "LEMD",
        "KDAL",
        "SBGR",
    }
)


class PathTendency(str, Enum):
    """Qualitative direction inferred from the current frozen live evidence."""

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


class ThresholdVerdict(str, Enum):
    """Weather-only recommendation for a strict threshold event.

    YES/NO/UNCERTAIN remain aliases for source compatibility. New serialized
    records use neutral weather language so the downstream trading application
    cannot mistake this object for an order instruction.
    """

    EXCEEDS_THRESHOLD = "EXCEEDS_THRESHOLD"
    DOES_NOT_EXCEED_THRESHOLD = "DOES_NOT_EXCEED_THRESHOLD"
    NO_RECOMMENDATION = "NO_RECOMMENDATION"
    YES = "EXCEEDS_THRESHOLD"
    NO = "DOES_NOT_EXCEED_THRESHOLD"
    UNCERTAIN = "NO_RECOMMENDATION"

    @classmethod
    def _missing_(cls, value: object) -> "ThresholdVerdict | None":
        legacy = {
            "YES": cls.EXCEEDS_THRESHOLD,
            "NO": cls.DOES_NOT_EXCEED_THRESHOLD,
            "UNCERTAIN": cls.NO_RECOMMENDATION,
        }
        return legacy.get(value) if isinstance(value, str) else None


class WeatherTaskAnswer(str, Enum):
    """Plain answer to the frozen weather event, never an order instruction."""

    YES = "YES"
    NO = "NO"


class TaskPublicationStatus(str, Enum):
    """Whether Python permits downstream use of the weather recommendation."""

    RELEASED = "RELEASED"
    WITHHELD = "WITHHELD"


class EvidenceAssessmentStatus(str, Enum):
    SUPPORTIVE = "SUPPORTIVE"
    LIMITING = "LIMITING"
    MIXED = "MIXED"
    UNKNOWN = "UNKNOWN"
    NOT_APPLICABLE = "NOT_APPLICABLE"


class AlternativeExplanationStatus(str, Enum):
    OPEN = "OPEN"
    SUPPORTED = "SUPPORTED"
    WEAKENED = "WEAKENED"
    REJECTED = "REJECTED"


class ThresholdScenarioSide(str, Enum):
    EXCEEDS_THRESHOLD = "EXCEEDS_THRESHOLD"
    DOES_NOT_EXCEED_THRESHOLD = "DOES_NOT_EXCEED_THRESHOLD"


class CausalConclusionStatus(str, Enum):
    """How far the frozen evidence supports a physical causal explanation."""

    ESTABLISHED = "ESTABLISHED"
    PARTIAL = "PARTIAL"
    UNRESOLVED = "UNRESOLVED"


class HypothesisCategory(str, Enum):
    """Required competing explanation families in a scientific case file."""

    NORMAL_VARIABILITY = "NORMAL_VARIABILITY"
    HEATING_LIMITING = "HEATING_LIMITING"
    HEATING_ENHANCING = "HEATING_ENHANCING"
    OBSERVATION_OR_DATA_QUALITY = "OBSERVATION_OR_DATA_QUALITY"
    OTHER = "OTHER"


class EvidenceRole(str, Enum):
    """Python-assigned epistemic role; never inferred by the LLM."""

    DIRECT_OBSERVATION = "DIRECT_OBSERVATION"
    DETERMINISTIC_DERIVATION = "DETERMINISTIC_DERIVATION"
    REMOTE_SENSING = "REMOTE_SENSING"
    REGIONAL_CORROBORATION = "REGIONAL_CORROBORATION"
    FORECAST_GUIDANCE = "FORECAST_GUIDANCE"
    DATA_QUALITY = "DATA_QUALITY"
    OTHER = "OTHER"


class AnalogDaySelectionStatus(str, Enum):
    """Whether the Investigator found usable same-clock station analogues."""

    SELECTED = "SELECTED"
    NO_RELIABLE_ANALOG = "NO_RELIABLE_ANALOG"
    UNAVAILABLE = "UNAVAILABLE"


class AnalogApplicability(str, Enum):
    """How safely a selected historical outcome can inform today's task."""

    APPLICABLE = "APPLICABLE"
    PARTIALLY_APPLICABLE = "PARTIALLY_APPLICABLE"
    NOT_APPLICABLE = "NOT_APPLICABLE"
    UNAVAILABLE = "UNAVAILABLE"


class AnalogTafComparisonStatus(str, Enum):
    """Availability of a leakage-safe current/historical TAF comparison."""

    COMPARABLE = "COMPARABLE"
    PARTIAL = "PARTIAL"
    UNAVAILABLE = "UNAVAILABLE"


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
    supporting_evidence_ids: list[str] = Field(default_factory=list)
    counter_evidence_ids: list[str] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)
    invalidation_conditions: list[str] = Field(default_factory=list)
    next_watch_conditions: list[str] = Field(default_factory=list)
    rationale: str = Field(min_length=1)
    threshold_c: Optional[float] = None
    threshold_verdict: Optional[ThresholdVerdict] = None
    threshold_predictability: Optional[Predictability] = None
    plausible_crossing_window: Optional[str] = None
    threshold_rationale: Optional[str] = None
    analog_applicability: Optional[AnalogApplicability] = None
    analog_applicability_rationale: Optional[str] = None
    threshold_reasoning: Optional[ThresholdReasoning] = None


class CaseFileAssessment(BaseModel):
    """One neutral finding; status is its effect on strict threshold crossing."""

    model_config = ConfigDict(extra="forbid")

    status: EvidenceAssessmentStatus
    finding: str = Field(min_length=1)
    confidence: Predictability
    supporting_evidence_ids: list[str] = Field(default_factory=list)
    counter_evidence_ids: list[str] = Field(default_factory=list)
    missing_evidence: list[str] = Field(default_factory=list)


class AnalogDaySelection(BaseModel):
    """LLM semantic selection over Python's leakage-safe candidate pool."""

    model_config = ConfigDict(extra="forbid")

    status: AnalogDaySelectionStatus
    source_evidence_id: str | None = None
    selected_candidate_ids: list[str] = Field(default_factory=list, max_length=2)
    rationale: str = Field(min_length=1)
    limitations: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_selection(self) -> "AnalogDaySelection":
        if len(self.selected_candidate_ids) != len(set(self.selected_candidate_ids)):
            raise ValueError("analogue candidate selection contains duplicate ids")
        if self.status is AnalogDaySelectionStatus.SELECTED:
            if not self.selected_candidate_ids or self.source_evidence_id is None:
                raise ValueError(
                    "selected analogues require candidate ids and source evidence"
                )
        elif self.selected_candidate_ids:
            raise ValueError("non-selected analogue status cannot contain candidates")
        return self


class AnalogDayOutcome(BaseModel):
    """Post-selection outcome for one previously hidden analogue day."""

    model_config = ConfigDict(extra="forbid")

    candidate_id: str = Field(min_length=1)
    local_date: date
    cutoff_local_time: str = Field(pattern=r"^\d{2}:\d{2}$")
    cutoff_latest_temperature_c: float
    prefix_maximum_temperature_c: float
    final_reported_metar_maximum_c: float
    remaining_warming_from_cutoff_c: float
    additional_warming_above_prefix_max_c: float
    first_final_max_local_time: str = Field(pattern=r"^\d{2}:\d{2}$")
    full_day_observation_count: int = Field(ge=1)
    post_cutoff_observation_count: int = Field(ge=0)
    maximum_observation_gap_minutes: float | None = Field(default=None, ge=0)
    temperature_path_after_cutoff: list[dict[str, Any]] = Field(default_factory=list)
    completeness_warnings: list[str] = Field(default_factory=list)


class AnalogDayPreCutoffComparison(BaseModel):
    """Threshold-independent Python comparison at the same local cutoff."""

    model_config = ConfigDict(extra="forbid")

    candidate_id: str = Field(min_length=1)
    python_prefilter_score: float | None = None
    same_clock_temperature_mae_c: float | None = Field(default=None, ge=0)
    comparable_temperature_checkpoints: int = Field(ge=0)
    current_minus_analog_latest_temperature_c: float | None = None
    current_minus_analog_prefix_maximum_c: float | None = None
    current_minus_analog_net_temperature_change_c: float | None = None
    current_minus_analog_recent_slope_c_per_hour: float | None = None
    current_minus_analog_plateau_minutes: float | None = None
    current_minus_analog_dewpoint_depression_c: float | None = None
    current_minus_analog_wind_speed: float | None = None
    wind_direction_separation_degrees: float | None = Field(
        default=None, ge=0, le=180
    )
    latest_weather_matches: bool | None = None
    comparable_dimensions: list[str] = Field(default_factory=list)
    missing_dimensions: list[str] = Field(default_factory=list)
    comparison_is_applicability_verdict: bool = False


class AnalogTafSnapshot(BaseModel):
    """One TAF that was available at the corresponding local cutoff."""

    model_config = ConfigDict(extra="forbid")

    taf_evidence_id: str = Field(min_length=1)
    issued_at: datetime
    available_at: datetime
    report_type: str = Field(min_length=1)
    raw_report: str = Field(min_length=1)
    remaining_local_day_hazard_codes: list[str] = Field(default_factory=list)
    local_day_temperature_highs: list[dict[str, Any]] = Field(default_factory=list)
    maximum_local_day_forecast_temperature_c: float | None = None
    remaining_local_day_periods: list[dict[str, Any]] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_times(self) -> "AnalogTafSnapshot":
        if self.issued_at.tzinfo is None or self.available_at.tzinfo is None:
            raise ValueError("analogue TAF timestamps must be timezone-aware")
        return self


class AnalogTafComparison(BaseModel):
    """Current versus selected-day TAF facts at the same local cutoff."""

    model_config = ConfigDict(extra="forbid")

    candidate_id: str = Field(min_length=1)
    status: AnalogTafComparisonStatus
    current: AnalogTafSnapshot | None = None
    historical: AnalogTafSnapshot | None = None
    shared_hazard_codes: list[str] = Field(default_factory=list)
    current_only_hazard_codes: list[str] = Field(default_factory=list)
    historical_only_hazard_codes: list[str] = Field(default_factory=list)
    current_minus_historical_forecast_maximum_c: float | None = None
    report_type_matches: bool | None = None
    limitations: list[str] = Field(default_factory=list)


class AnalogTemperatureCorridor(BaseModel):
    """Deterministic today-max corridor derived from revealed analogue outcomes."""

    model_config = ConfigDict(extra="forbid")

    current_latest_temperature_c: float
    current_max_temperature_c: float
    per_analog_projected_final_c: list[float] = Field(min_length=1, max_length=2)
    cold_cap_c: float
    primary_lower_c: float
    primary_upper_c: float
    hot_breakout_c: float
    breakout_margin_c: float = Field(ge=0)
    sample_size: int = Field(ge=1)
    limitations: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_monotonic_ordering(self) -> "AnalogTemperatureCorridor":
        if not (
            self.cold_cap_c
            <= self.primary_lower_c
            <= self.primary_upper_c
            <= self.hot_breakout_c
        ):
            raise ValueError(
                "analogue temperature corridor must satisfy "
                "cold_cap <= primary_lower <= primary_upper <= hot_breakout"
            )
        return self


class AnalogCorridorCoverage(BaseModel):
    """Whether the settled final maximum fell inside the analogue corridor."""

    model_config = ConfigDict(extra="forbid")

    cold_cap_c: float
    primary_lower_c: float
    primary_upper_c: float
    hot_breakout_c: float
    actual_max_temperature_c: float
    within_primary_range: bool
    within_cold_cap_to_hot_breakout: bool


class AnalogSelectionFact(BaseModel):
    """Deterministic per-analogue error fact for settlement-time review."""

    model_config = ConfigDict(extra="forbid")

    candidate_id: str
    analogue_local_date: date
    analogue_final_max_temperature_c: float
    actual_max_temperature_c: float
    absolute_error_c: float


class AnalogShadowVerification(BaseModel):
    """Settlement-time shadow verification of the analogue selection pipeline.

    Records deterministic facts only; it never mutates production rules.
    """

    model_config = ConfigDict(extra="forbid")

    station: str
    local_date: date
    verified_at: datetime
    causal_claim_allowed: bool = False
    corridor_coverage: AnalogCorridorCoverage | None = None
    selection_facts: list[AnalogSelectionFact] = Field(default_factory=list)


class AnalogOutcomeContext(BaseModel):
    """Python-revealed historical outcomes available to the final debate."""

    model_config = ConfigDict(extra="forbid")

    source_evidence_id: str = Field(min_length=1)
    candidate_pool_evidence_id: str = Field(min_length=1)
    selected_candidate_ids: list[str] = Field(min_length=1, max_length=2)
    outcomes: list[AnalogDayOutcome] = Field(min_length=1, max_length=2)
    pre_cutoff_comparisons: list[AnalogDayPreCutoffComparison] = Field(
        default_factory=list, max_length=2
    )
    taf_comparisons: list[AnalogTafComparison] = Field(
        default_factory=list, max_length=2
    )
    unavailable_selected_candidate_ids: list[str] = Field(default_factory=list)
    current_live_evidence_groups: list[str] = Field(default_factory=list)
    unavailable_historical_dimensions: list[str] = Field(default_factory=list)
    minimum_remaining_warming_c: float
    median_remaining_warming_c: float
    maximum_remaining_warming_c: float
    temperature_corridor: AnalogTemperatureCorridor | None = None
    interpretation_limit: str = Field(min_length=1)

    @model_validator(mode="after")
    def validate_outcome_coverage(self) -> "AnalogOutcomeContext":
        if len(self.selected_candidate_ids) != len(set(self.selected_candidate_ids)):
            raise ValueError("selected analogue outcome ids contain duplicates")
        outcome_ids = [item.candidate_id for item in self.outcomes]
        if len(outcome_ids) != len(set(outcome_ids)):
            raise ValueError("analogue outcomes contain duplicate candidate ids")
        if len(self.unavailable_selected_candidate_ids) != len(
            set(self.unavailable_selected_candidate_ids)
        ):
            raise ValueError("unavailable analogue outcome ids contain duplicates")
        if set(outcome_ids).intersection(self.unavailable_selected_candidate_ids):
            raise ValueError("an analogue outcome cannot also be unavailable")
        accounted_for = set(outcome_ids) | set(
            self.unavailable_selected_candidate_ids
        )
        if accounted_for != set(self.selected_candidate_ids):
            raise ValueError(
                "analogue outcome coverage must account for every selected candidate"
            )
        comparison_ids = [item.candidate_id for item in self.pre_cutoff_comparisons]
        if len(comparison_ids) != len(set(comparison_ids)):
            raise ValueError("pre-cutoff comparisons contain duplicate candidate ids")
        if comparison_ids and set(comparison_ids) != set(outcome_ids):
            raise ValueError(
                "pre-cutoff comparisons must match the revealed analogue outcomes"
            )
        taf_ids = [item.candidate_id for item in self.taf_comparisons]
        if len(taf_ids) != len(set(taf_ids)):
            raise ValueError("analogue TAF comparisons contain duplicate candidate ids")
        if taf_ids and set(taf_ids) != set(outcome_ids):
            raise ValueError(
                "TAF comparisons must match the revealed analogue outcomes"
            )
        return self


class AlternativeExplanation(BaseModel):
    """A competing physical explanation and its current evidentiary status."""

    model_config = ConfigDict(extra="forbid")

    explanation: str = Field(min_length=1)
    status: AlternativeExplanationStatus
    rationale: str = Field(min_length=1)
    supporting_evidence_ids: list[str] = Field(default_factory=list)
    counter_evidence_ids: list[str] = Field(default_factory=list)


class MechanismHypothesis(BaseModel):
    """One falsifiable member of the frozen competing-hypothesis set."""

    model_config = ConfigDict(extra="forbid")

    hypothesis_id: str = Field(min_length=1)
    category: HypothesisCategory
    statement: str = Field(min_length=1)
    status: AlternativeExplanationStatus
    threshold_effect: EvidenceAssessmentStatus
    expected_signatures: list[str] = Field(min_length=1)
    rationale: str = Field(min_length=1)
    supporting_evidence_ids: list[str] = Field(default_factory=list)
    counter_evidence_ids: list[str] = Field(default_factory=list)
    missing_evidence: list[str] = Field(default_factory=list)


class MechanismHypothesisFinding(BaseModel):
    """LLM-owned hypothesis content; Python owns identity and category."""

    model_config = ConfigDict(extra="forbid")

    statement: str = Field(min_length=1)
    status: AlternativeExplanationStatus
    threshold_effect: EvidenceAssessmentStatus
    expected_signatures: list[str] = Field(min_length=1)
    rationale: str = Field(min_length=1)
    supporting_evidence_ids: list[str] = Field(default_factory=list)
    counter_evidence_ids: list[str] = Field(default_factory=list)
    missing_evidence: list[str] = Field(default_factory=list)


class MandatoryMechanismHypotheses(BaseModel):
    """Four fixed hypothesis slots required by the public investigation contract."""

    model_config = ConfigDict(extra="forbid")

    normal_variability: MechanismHypothesisFinding
    heating_limiting: MechanismHypothesisFinding
    heating_enhancing: MechanismHypothesisFinding
    observation_or_data_quality: MechanismHypothesisFinding


class EvidenceCatalogEntry(BaseModel):
    """Frozen, Python-classified metadata for evidence exposed to the agents."""

    model_config = ConfigDict(extra="forbid")

    evidence_id: str = Field(min_length=1)
    source: str = Field(min_length=1)
    source_group: str = Field(min_length=1)
    role: EvidenceRole
    observed_at: datetime
    available_at: datetime


class InvestigationFindings(BaseModel):
    """Persisted scientific findings after Python normalization."""

    model_config = ConfigDict(extra="forbid")

    phenomenon: CaseFileAssessment
    regional_consistency: CaseFileAssessment
    surface_energy: CaseFileAssessment
    cloud_attribution: CaseFileAssessment
    independent_verification: CaseFileAssessment
    background_modifiers: CaseFileAssessment
    remaining_heating_assessment: CaseFileAssessment
    analog_day_selection: AnalogDaySelection | None = None
    competing_hypotheses: list[MechanismHypothesis] = Field(default_factory=list)
    causal_conclusion_status: Optional[CausalConclusionStatus] = None
    alternative_explanations: list[AlternativeExplanation] = Field(default_factory=list)
    # V1 required a causal story even when evidence was unresolved. V2 validates
    # this conditionally and permits an empty chain for an unresolved cause.
    causal_chain: list[str] = Field(default_factory=list)
    unresolved_questions: list[str] = Field(default_factory=list)
    evidence_quality: Predictability
    stop_reason: str = Field(min_length=1)


class StructuredInvestigationFindings(BaseModel):
    """Provider-facing schema with mandatory hypotheses made unambiguous.

    Persisted case files continue to use ``InvestigationFindings``. This input
    schema removes category and id bookkeeping from the model, then Python
    normalizes causal strength before constructing the persisted object.
    """

    model_config = ConfigDict(extra="forbid")

    phenomenon: CaseFileAssessment
    regional_consistency: CaseFileAssessment
    surface_energy: CaseFileAssessment
    cloud_attribution: CaseFileAssessment
    independent_verification: CaseFileAssessment
    background_modifiers: CaseFileAssessment
    remaining_heating_assessment: CaseFileAssessment
    analog_day_selection: AnalogDaySelection | None = None
    mandatory_hypotheses: MandatoryMechanismHypotheses
    causal_conclusion_status: CausalConclusionStatus
    alternative_explanations: list[AlternativeExplanation] = Field(default_factory=list)
    causal_chain: list[str] = Field(default_factory=list)
    unresolved_questions: list[str] = Field(default_factory=list)
    evidence_quality: Predictability
    stop_reason: str = Field(min_length=1)


def normalize_structured_investigation_findings(
    draft: StructuredInvestigationFindings,
) -> InvestigationFindings:
    """Convert the provider response into a conservative persisted case file."""
    slots = (
        (
            "h0-normal-variability",
            HypothesisCategory.NORMAL_VARIABILITY,
            draft.mandatory_hypotheses.normal_variability,
        ),
        (
            "h1-heating-limiting",
            HypothesisCategory.HEATING_LIMITING,
            draft.mandatory_hypotheses.heating_limiting,
        ),
        (
            "h2-heating-enhancing",
            HypothesisCategory.HEATING_ENHANCING,
            draft.mandatory_hypotheses.heating_enhancing,
        ),
        (
            "h3-observation-or-data-quality",
            HypothesisCategory.OBSERVATION_OR_DATA_QUALITY,
            draft.mandatory_hypotheses.observation_or_data_quality,
        ),
    )
    hypotheses = [
        MechanismHypothesis(
            hypothesis_id=hypothesis_id,
            category=category,
            **finding.model_dump(),
        )
        for hypothesis_id, category, finding in slots
    ]

    causal_status = draft.causal_conclusion_status
    causal_chain = list(draft.causal_chain)
    if causal_status is CausalConclusionStatus.UNRESOLVED:
        causal_chain = []
    elif not causal_chain:
        causal_status = CausalConclusionStatus.UNRESOLVED
    elif causal_status is CausalConclusionStatus.ESTABLISHED:
        hypotheses_by_category = {item.category: item for item in hypotheses}
        directional_supported = any(
            hypotheses_by_category[category].status
            is AlternativeExplanationStatus.SUPPORTED
            for category in (
                HypothesisCategory.HEATING_LIMITING,
                HypothesisCategory.HEATING_ENHANCING,
            )
        )
        alternatives_weakened = all(
            hypotheses_by_category[category].status
            in {
                AlternativeExplanationStatus.WEAKENED,
                AlternativeExplanationStatus.REJECTED,
            }
            for category in (
                HypothesisCategory.NORMAL_VARIABILITY,
                HypothesisCategory.OBSERVATION_OR_DATA_QUALITY,
            )
        )
        if not directional_supported or not alternatives_weakened:
            causal_status = CausalConclusionStatus.PARTIAL

    return InvestigationFindings(
        phenomenon=draft.phenomenon,
        regional_consistency=draft.regional_consistency,
        surface_energy=draft.surface_energy,
        cloud_attribution=draft.cloud_attribution,
        independent_verification=draft.independent_verification,
        background_modifiers=draft.background_modifiers,
        remaining_heating_assessment=draft.remaining_heating_assessment,
        analog_day_selection=draft.analog_day_selection,
        competing_hypotheses=hypotheses,
        causal_conclusion_status=causal_status,
        alternative_explanations=draft.alternative_explanations,
        causal_chain=causal_chain,
        unresolved_questions=draft.unresolved_questions,
        evidence_quality=draft.evidence_quality,
        stop_reason=draft.stop_reason,
    )


def investigation_findings_v3_problems(
    findings: InvestigationFindings,
) -> list[str]:
    """Validate the scientific invariants required by the current CaseFile."""
    problems: list[str] = []
    categories = {item.category for item in findings.competing_hypotheses}
    required_categories = {
        HypothesisCategory.NORMAL_VARIABILITY,
        HypothesisCategory.HEATING_LIMITING,
        HypothesisCategory.HEATING_ENHANCING,
        HypothesisCategory.OBSERVATION_OR_DATA_QUALITY,
    }
    missing_categories = required_categories - categories
    if missing_categories:
        problems.append(
            "missing competing hypothesis categories: "
            + ", ".join(sorted(item.value for item in missing_categories))
        )
    hypothesis_ids = [item.hypothesis_id for item in findings.competing_hypotheses]
    if len(hypothesis_ids) != len(set(hypothesis_ids)):
        problems.append("competing hypothesis ids must be unique")
    causal_status = findings.causal_conclusion_status
    if causal_status is None:
        problems.append("causal_conclusion_status is required")
    elif causal_status is CausalConclusionStatus.UNRESOLVED:
        if findings.causal_chain:
            problems.append("UNRESOLVED cause requires an empty causal_chain")
    elif not findings.causal_chain:
        problems.append("ESTABLISHED or PARTIAL cause requires a causal_chain")
    if causal_status is CausalConclusionStatus.ESTABLISHED:
        hypotheses_by_category = {
            item.category: item for item in findings.competing_hypotheses
        }
        directional = [
            hypotheses_by_category.get(HypothesisCategory.HEATING_LIMITING),
            hypotheses_by_category.get(HypothesisCategory.HEATING_ENHANCING),
        ]
        if not any(
            item is not None
            and item.status is AlternativeExplanationStatus.SUPPORTED
            for item in directional
        ):
            problems.append(
                "ESTABLISHED cause requires a supported limiting or enhancing hypothesis"
            )
        for category in (
            HypothesisCategory.NORMAL_VARIABILITY,
            HypothesisCategory.OBSERVATION_OR_DATA_QUALITY,
        ):
            hypothesis = hypotheses_by_category.get(category)
            if hypothesis is not None and hypothesis.status not in {
                AlternativeExplanationStatus.WEAKENED,
                AlternativeExplanationStatus.REJECTED,
            }:
                problems.append(
                    f"ESTABLISHED cause requires {category.value} to be weakened or rejected"
                )
    return problems


class DirectionalHeatingCase(BaseModel):
    """One deliberately directional but evidence-bound heating-chain argument."""

    model_config = ConfigDict(extra="forbid")

    stance: Literal[PathTendency.HOT, PathTendency.COLD]
    case_strength: Predictability
    thesis: str = Field(min_length=1)
    mechanism_chain: list[str] = Field(default_factory=list)
    supporting_evidence_ids: list[str] = Field(default_factory=list)
    counter_evidence_ids: list[str] = Field(default_factory=list)
    strongest_counterargument: str = Field(min_length=1)
    uncertainties: list[str] = Field(default_factory=list)
    failure_conditions: list[str] = Field(default_factory=list)
    threshold_verdict: Optional[ThresholdVerdict] = None
    threshold_argument: Optional[str] = None


class InvestigationCaseFile(BaseModel):
    """Frozen neutral facts shared by both threshold scenario researchers."""

    model_config = ConfigDict(extra="forbid")

    station: str
    as_of: datetime
    investigation_id: Optional[str] = None
    case_file_version: str = Field(min_length=1)
    task: "ThresholdQuestion"
    evidence_ids: list[str] = Field(default_factory=list)
    evidence_catalog: list[EvidenceCatalogEntry] = Field(default_factory=list)
    findings: InvestigationFindings
    analog_outcome_context: AnalogOutcomeContext | None = None
    research_audit: ResearchAudit | None = None

    @model_validator(mode="after")
    def validate_case_file(self) -> "InvestigationCaseFile":
        if self.station not in SUPPORTED_STATIONS:
            raise ValueError(f"unsupported station: {self.station}")
        if self.as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")
        if self.task.identity is not None:
            if self.task.identity.station != self.station:
                raise ValueError("task identity and case file station must match")
            if self.task.identity.as_of != self.as_of:
                raise ValueError("task identity and case file as_of must match")
            if (
                self.investigation_id is not None
                and self.task.identity.task_id != self.investigation_id
            ):
                raise ValueError(
                    "task identity and case file investigation id must match"
                )
        available = set(self.evidence_ids)
        if self.case_file_version == "scientific-case-file-v10" and self.research_audit is None:
            raise ValueError("V10 case files require the physical diagnosis and research audit")
        if self.research_audit is not None:
            research_ids = set(self.research_audit.diagnosis.supporting_evidence_ids)
            for answer in self.research_audit.answers:
                research_ids.update(answer.evidence_ids)
            if research_ids - available:
                raise ValueError("research audit cites evidence outside the frozen case file")
        is_current_scientific = self.case_file_version.startswith(
            (
                "scientific-case-file-v2",
                "scientific-case-file-v3",
                "scientific-case-file-v4",
                "scientific-case-file-v5",
                "scientific-case-file-v6",
                "scientific-case-file-v7",
                "scientific-case-file-v8",
                "scientific-case-file-v9",
                "scientific-case-file-v10",
            )
        )
        if is_current_scientific:
            catalog_ids = [item.evidence_id for item in self.evidence_catalog]
            if len(catalog_ids) != len(set(catalog_ids)):
                raise ValueError("case file evidence catalog contains duplicate ids")
            if set(catalog_ids) != available:
                raise ValueError(
                    "case file evidence catalog must describe the frozen snapshot"
                )
            findings_problems = investigation_findings_v3_problems(self.findings)
            if findings_problems:
                raise ValueError(
                    "invalid scientific findings: " + "; ".join(findings_problems)
                )
        cited: set[str] = set()
        assessments = [
            self.findings.phenomenon,
            self.findings.regional_consistency,
            self.findings.surface_energy,
            self.findings.cloud_attribution,
            self.findings.independent_verification,
            self.findings.background_modifiers,
            self.findings.remaining_heating_assessment,
        ]
        for assessment in assessments:
            cited.update(assessment.supporting_evidence_ids)
            cited.update(assessment.counter_evidence_ids)
        for explanation in self.findings.alternative_explanations:
            cited.update(explanation.supporting_evidence_ids)
            cited.update(explanation.counter_evidence_ids)
        for hypothesis in self.findings.competing_hypotheses:
            cited.update(hypothesis.supporting_evidence_ids)
            cited.update(hypothesis.counter_evidence_ids)
        if self.findings.analog_day_selection is not None:
            source_id = self.findings.analog_day_selection.source_evidence_id
            if source_id is not None:
                cited.add(source_id)
        if self.analog_outcome_context is not None:
            cited.add(self.analog_outcome_context.source_evidence_id)
            selection = self.findings.analog_day_selection
            if (
                selection is None
                or selection.status is not AnalogDaySelectionStatus.SELECTED
                or selection.source_evidence_id
                != self.analog_outcome_context.candidate_pool_evidence_id
                or selection.selected_candidate_ids
                != self.analog_outcome_context.selected_candidate_ids
            ):
                raise ValueError(
                    "analogue outcomes must match the frozen analogue selection"
                )
            if self.case_file_version.startswith(
                (
                    "scientific-case-file-v7",
                    "scientific-case-file-v8",
                    "scientific-case-file-v9",
                    "scientific-case-file-v10",
                )
            ):
                outcome_ids = {
                    item.candidate_id
                    for item in self.analog_outcome_context.outcomes
                }
                comparison_ids = {
                    item.candidate_id
                    for item in self.analog_outcome_context.pre_cutoff_comparisons
                }
                if comparison_ids != outcome_ids:
                    raise ValueError(
                        "V7 case files require one pre-cutoff comparison per outcome"
                    )
            if self.case_file_version.startswith("scientific-case-file-v8"):
                taf_ids = {
                    item.candidate_id
                    for item in self.analog_outcome_context.taf_comparisons
                }
                if taf_ids != outcome_ids:
                    raise ValueError(
                        "V8 case files require one TAF comparison per outcome"
                    )
            if self.case_file_version.startswith("scientific-case-file-v9"):
                if self.analog_outcome_context.temperature_corridor is None:
                    raise ValueError(
                        "V9 case files require an analog temperature corridor"
                    )
        unknown = cited - available
        if unknown:
            raise ValueError(
                "case file cites unknown evidence: " + ", ".join(sorted(unknown))
            )
        return self


class ThresholdScenarioCase(BaseModel):
    """One evidence-bound scenario for one side of a strict GT threshold."""

    model_config = ConfigDict(extra="forbid")

    side: ThresholdScenarioSide
    case_strength: Predictability
    thesis: str = Field(min_length=1)
    mechanism_chain: list[str] = Field(default_factory=list)
    supporting_evidence_ids: list[str] = Field(default_factory=list)
    counter_evidence_ids: list[str] = Field(default_factory=list)
    required_future_conditions: list[str] = Field(default_factory=list)
    strongest_counterargument: str = Field(min_length=1)
    failure_conditions: list[str] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)
    analog_applicability: Optional[AnalogApplicability] = None
    analog_applicability_rationale: Optional[str] = None


class ThresholdDecisionTrace(BaseModel):
    """Auditable investigation and threshold debate behind one recommendation."""

    model_config = ConfigDict(extra="forbid")

    station: str
    as_of: datetime
    strategy_version: str = Field(min_length=1)
    investigation_case_file: InvestigationCaseFile
    exceeds_case: ThresholdScenarioCase
    does_not_exceed_case: ThresholdScenarioCase
    final_proposal: AnalysisProposal

    @model_validator(mode="after")
    def validate_trace(self) -> "ThresholdDecisionTrace":
        if self.station not in SUPPORTED_STATIONS:
            raise ValueError(f"unsupported station: {self.station}")
        if self.as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")
        if self.investigation_case_file.station != self.station:
            raise ValueError("case file and trace station must match")
        if self.investigation_case_file.as_of != self.as_of:
            raise ValueError("case file and trace as_of must match")
        if self.exceeds_case.side is not ThresholdScenarioSide.EXCEEDS_THRESHOLD:
            raise ValueError("exceeds_case has the wrong side")
        if (
            self.does_not_exceed_case.side
            is not ThresholdScenarioSide.DOES_NOT_EXCEED_THRESHOLD
        ):
            raise ValueError("does_not_exceed_case has the wrong side")
        if self.final_proposal.threshold_c != self.investigation_case_file.task.threshold_c:
            raise ValueError("final proposal threshold must match the case-file task")
        if self.final_proposal.threshold_verdict is None:
            raise ValueError("final proposal must contain a threshold recommendation")
        return self


class WorkflowStageTiming(BaseModel):
    """Observable wall-clock timing for one production workflow stage."""

    model_config = ConfigDict(extra="forbid")

    stage: str = Field(min_length=1)
    started_at: datetime
    completed_at: datetime
    duration_seconds: float = Field(ge=0)
    status: Literal["SUCCEEDED", "FAILED", "TIMED_OUT"]


class HeatingDecisionTrace(BaseModel):
    """Auditable hot/cold debate material behind one final proposal."""

    model_config = ConfigDict(extra="forbid")

    station: str
    as_of: datetime
    strategy_version: str = Field(min_length=1)
    hot_case: DirectionalHeatingCase
    cold_case: DirectionalHeatingCase
    final_proposal: AnalysisProposal

    @model_validator(mode="after")
    def validate_trace(self) -> "HeatingDecisionTrace":
        if self.station not in SUPPORTED_STATIONS:
            raise ValueError(f"unsupported station: {self.station}")
        if self.as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")
        if self.hot_case.stance is not PathTendency.HOT:
            raise ValueError("hot_case must use the HOT stance")
        if self.cold_case.stance is not PathTendency.COLD:
            raise ValueError("cold_case must use the COLD stance")
        return self


class AnalystDecision(BaseModel):
    """Optional richer analyst return value accepted by the application service."""

    model_config = ConfigDict(extra="forbid")

    proposal: AnalysisProposal
    trace: HeatingDecisionTrace | ThresholdDecisionTrace


class WeatherSignal(AnalysisProposal):
    """Validated business record persisted after deterministic checks."""

    station: str
    as_of: datetime
    task_id: Optional[str] = None
    signal_eligible: bool
    threshold_signal_eligible: bool = False
    policy_version: str = Field(min_length=1)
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
        return self


class AnalysisRequest(BaseModel):
    """Complete, serializable input for one analyst run."""

    model_config = ConfigDict(extra="forbid")

    evidence: EvidencePackage
    previous_state: Optional[WeatherState] = None
    observation_context: Optional["ObservationContext"] = None
    threshold_question: Optional["ThresholdQuestion"] = None
    investigation_case_file: Optional[InvestigationCaseFile] = None

    @model_validator(mode="after")
    def validate_station_alignment(self) -> "AnalysisRequest":
        if self.previous_state and self.previous_state.station != self.evidence.station:
            raise ValueError("previous state and evidence station must match")
        if self.investigation_case_file is not None:
            if self.investigation_case_file.station != self.evidence.station:
                raise ValueError("case file and evidence station must match")
            if self.investigation_case_file.as_of != self.evidence.as_of:
                raise ValueError("case file and evidence as_of must match")
        return self


class ThresholdTaskIdentity(BaseModel):
    """Python-owned identity for one frozen strict-threshold investigation."""

    model_config = ConfigDict(extra="forbid")

    task_id: str = Field(min_length=1)
    request_id: Optional[str] = Field(default=None, min_length=1, max_length=200)
    station: str
    local_date: date
    as_of: datetime
    threshold_c: float
    operator: Literal[">"] = ">"
    event_definition: str = (
        "maximum valid reported METAR temperature for the station local date "
        "is strictly greater than threshold_c"
    )
    temperature_unit: Literal["C"] = "C"
    observation_source: Literal["METAR"] = "METAR"
    policy_version: str = Field(min_length=1)

    @model_validator(mode="after")
    def validate_identity(self) -> "ThresholdTaskIdentity":
        if self.station not in SUPPORTED_STATIONS:
            raise ValueError(f"unsupported station: {self.station}")
        if self.as_of.tzinfo is None:
            raise ValueError("task as_of must be timezone-aware")
        return self


class ThresholdQuestion(BaseModel):
    """Frozen binary event definition and deterministic threshold context."""

    model_config = ConfigDict(extra="forbid")

    threshold_c: float
    operator: Literal[">"] = ">"
    event_definition: str = (
        "maximum valid reported METAR temperature for the station local date "
        "is strictly greater than threshold_c"
    )
    required_reported_temperature_c: Optional[int] = None
    current_max_temperature_c: Optional[float] = None
    current_temperature_c: Optional[float] = None
    remaining_warming_required_c: Optional[float] = None
    already_crossed: bool = False
    identity: Optional[ThresholdTaskIdentity] = None

    @model_validator(mode="after")
    def derive_required_report(self) -> "ThresholdQuestion":
        required = floor(self.threshold_c) + 1
        if self.required_reported_temperature_c is None:
            self.required_reported_temperature_c = required
        elif self.required_reported_temperature_c != required:
            raise ValueError(
                "required_reported_temperature_c must be the smallest integer "
                "strictly greater than threshold_c"
            )
        if self.identity is not None:
            if self.identity.threshold_c != self.threshold_c:
                raise ValueError("task identity threshold must match the question")
            if self.identity.operator != self.operator:
                raise ValueError("task identity operator must match the question")
            if self.identity.event_definition != self.event_definition:
                raise ValueError(
                    "task identity event definition must match the question"
                )
        return self


class TaskEvidenceReference(BaseModel):
    """Compact evidence explanation exposed to the calling application."""

    model_config = ConfigDict(extra="forbid")

    evidence_id: str = Field(min_length=1)
    source_group: str = Field(min_length=1)
    role: EvidenceRole
    summary: str = Field(min_length=1)
    observed_at: Optional[datetime] = None
    available_at: Optional[datetime] = None
    facts: list[EvidenceFact] = Field(default_factory=list)


class TaskDecisionReport(BaseModel):
    """Task-centered response and audit index returned to the caller."""

    model_config = ConfigDict(extra="forbid")

    request_id: str = Field(min_length=1, max_length=200)
    task_id: str = Field(min_length=1)
    station: str
    local_date: date
    as_of: datetime
    threshold_c: float
    operator: Literal[">"] = ">"
    required_reported_temperature_c: int
    answer: Optional[WeatherTaskAnswer] = None
    verdict: ThresholdVerdict
    predictability: Predictability
    publication_status: TaskPublicationStatus
    decision_reason: str = Field(min_length=1)
    publication_reason: str = Field(min_length=1)
    publication_checks: list[str] = Field(default_factory=list)
    publication_failures: list[str] = Field(default_factory=list)
    supporting_evidence: list[TaskEvidenceReference] = Field(default_factory=list)
    counter_evidence: list[TaskEvidenceReference] = Field(default_factory=list)
    watch_conditions: list[str] = Field(default_factory=list)
    invalidation_conditions: list[str] = Field(default_factory=list)
    station_policy_version: str = Field(min_length=1)
    case_file_version: str = Field(min_length=1)
    decision_strategy_version: str = Field(min_length=1)
    model_name: str = Field(min_length=1)
    investigation_id: str = Field(min_length=1)
    physical_evidence_fingerprint: Optional[str] = Field(
        default=None, min_length=64, max_length=64
    )
    duration_seconds: float = Field(ge=0)
    settlement_status: Literal["PENDING"] = "PENDING"
    research_audit: ResearchAudit | None = None
    scientific_assessments: list[ResearchAssessment] = Field(default_factory=list)
    threshold_reasoning: ThresholdReasoning | None = None

    @model_validator(mode="after")
    def validate_release_semantics(self) -> "TaskDecisionReport":
        if self.station not in SUPPORTED_STATIONS:
            raise ValueError(f"unsupported station: {self.station}")
        if self.as_of.tzinfo is None:
            raise ValueError("report as_of must be timezone-aware")
        if self.publication_status is TaskPublicationStatus.RELEASED:
            if self.answer is None:
                raise ValueError("released report requires YES or NO answer")
            if self.verdict is ThresholdVerdict.NO_RECOMMENDATION:
                raise ValueError("released report requires a directional verdict")
            if self.publication_failures:
                raise ValueError("released report cannot contain publication failures")
        elif self.answer is not None:
            raise ValueError("withheld report must not expose YES or NO answer")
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
