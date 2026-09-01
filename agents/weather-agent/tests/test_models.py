from datetime import date, datetime, timedelta, timezone

import pytest
from pydantic import ValidationError

from weather_agent.models import (
    AlternativeExplanationStatus,
    CausalConclusionStatus,
    CaseFileAssessment,
    EvidenceAssessmentStatus,
    EvidenceCatalogEntry,
    EvidenceItem,
    EvidencePackage,
    EvidenceRole,
    HeatingPhase,
    HypothesisCategory,
    InvestigationCaseFile,
    InvestigationFindings,
    MechanismHypothesis,
    ObservedPathStatus,
    ObservedPhenomenonAssessment,
    PathTendency,
    Predictability,
    ThresholdQuestion,
    WeatherSignal,
    WeatherState,
)


UTC = timezone.utc


def _case_assessment(evidence_id: str) -> CaseFileAssessment:
    return CaseFileAssessment(
        status=EvidenceAssessmentStatus.MIXED,
        finding="The fixture remains unresolved.",
        confidence=Predictability.MEDIUM,
        supporting_evidence_ids=[evidence_id],
    )


def _v2_findings(evidence_id: str) -> InvestigationFindings:
    assessment = _case_assessment(evidence_id)
    return InvestigationFindings(
        **{
            name: assessment
            for name in (
                "phenomenon",
                "regional_consistency",
                "normal_comparison",
                "surface_energy",
                "cloud_attribution",
                "independent_verification",
                "background_modifiers",
                "remaining_heating_assessment",
            )
        },
        observed_phenomenon=ObservedPhenomenonAssessment(
            path_status=ObservedPathStatus.UNKNOWN,
            finding="No reliable anomaly classification is available.",
            confidence=Predictability.LOW,
            reference_quality=Predictability.LOW,
            reference_description="Sparse reference sample.",
            supporting_evidence_ids=[evidence_id],
        ),
        competing_hypotheses=[
            MechanismHypothesis(
                hypothesis_id=category.value.lower(),
                category=category,
                statement=f"Test {category.value}.",
                status=AlternativeExplanationStatus.OPEN,
                threshold_effect=EvidenceAssessmentStatus.MIXED,
                expected_signatures=["A falsifiable signature."],
                rationale="Evidence does not resolve this hypothesis.",
                supporting_evidence_ids=[evidence_id],
            )
            for category in (
                HypothesisCategory.NORMAL_VARIABILITY,
                HypothesisCategory.HEATING_LIMITING,
                HypothesisCategory.HEATING_ENHANCING,
                HypothesisCategory.OBSERVATION_OR_DATA_QUALITY,
            )
        ],
        causal_conclusion_status=CausalConclusionStatus.UNRESOLVED,
        causal_chain=[],
        evidence_quality=Predictability.LOW,
        stop_reason="No further registered evidence is available.",
    )


def test_evidence_package_accepts_supported_station_and_frozen_evidence() -> None:
    as_of = datetime(2026, 8, 28, 2, 0, tzinfo=UTC)
    item = EvidenceItem(
        evidence_id="metar-1",
        source="awc",
        source_group="surface_observation",
        observed_at=as_of - timedelta(minutes=10),
        available_at=as_of - timedelta(minutes=5),
        summary="ZBAA temperature is 28 C.",
        values={"temperature_c": 28},
    )

    package = EvidencePackage(station="ZBAA", as_of=as_of, items=[item])

    assert package.station == "ZBAA"
    assert package.items[0].values["temperature_c"] == 28


def test_evidence_package_rejects_lookahead() -> None:
    as_of = datetime(2026, 8, 28, 2, 0, tzinfo=UTC)
    future_item = EvidenceItem(
        evidence_id="future-metar",
        source="awc",
        source_group="surface_observation",
        observed_at=as_of,
        available_at=as_of + timedelta(minutes=5),
        summary="Report was not available at the decision time.",
    )

    with pytest.raises(ValidationError, match="not available at as_of"):
        EvidencePackage(station="ZHHH", as_of=as_of, items=[future_item])


def test_only_configured_airports_are_supported() -> None:
    assert WeatherState(station="LEMD", local_date=date(2026, 8, 28)).station == "LEMD"
    with pytest.raises(ValidationError, match="unsupported station"):
        WeatherState(station="ZSPD", local_date=date(2026, 8, 28))


def test_weather_signal_keeps_path_and_phase_separate() -> None:
    signal = WeatherSignal(
        station="ZBAA",
        as_of=datetime(2026, 8, 28, 5, 0, tzinfo=UTC),
        signal_eligible=True,
        policy_version="zbaa-v1",
        path_tendency=PathTendency.COLD,
        heating_phase=HeatingPhase.RECOVERING,
        dominant_mechanism="CLOUD_RADIATION",
        predictability=Predictability.HIGH,
        supporting_evidence_ids=["radiation-1", "metar-1"],
        rationale="Radiation recovered, but the accumulated deficit remains large.",
    )

    assert signal.path_tendency is PathTendency.COLD
    assert signal.heating_phase is HeatingPhase.RECOVERING


def test_v1_case_file_remains_readable_without_v2_fields() -> None:
    as_of = datetime(2026, 8, 28, 5, 0, tzinfo=UTC)
    assessment = _case_assessment("surface")
    findings = InvestigationFindings(
        **{
            name: assessment
            for name in (
                "phenomenon",
                "regional_consistency",
                "normal_comparison",
                "surface_energy",
                "cloud_attribution",
                "independent_verification",
                "background_modifiers",
                "remaining_heating_assessment",
            )
        },
        causal_chain=["Legacy forced causal narrative."],
        evidence_quality=Predictability.MEDIUM,
        stop_reason="Legacy record.",
    )

    restored = InvestigationCaseFile.model_validate(
        {
            "station": "ZBAA",
            "as_of": as_of.isoformat(),
            "case_file_version": "scientific-case-file-v1",
            "task": {"threshold_c": 29},
            "evidence_ids": ["surface"],
            "findings": findings.model_dump(mode="json"),
        }
    )

    assert restored.findings.observed_phenomenon is None
    assert restored.evidence_catalog == []


def test_v2_case_file_accepts_unresolved_cause_without_forced_chain() -> None:
    as_of = datetime(2026, 8, 28, 5, 0, tzinfo=UTC)
    case_file = InvestigationCaseFile(
        station="ZBAA",
        as_of=as_of,
        case_file_version="scientific-case-file-v2",
        task=ThresholdQuestion(threshold_c=29),
        evidence_ids=["surface"],
        evidence_catalog=[
            EvidenceCatalogEntry(
                evidence_id="surface",
                source="fixture",
                source_group="surface_observation",
                role=EvidenceRole.DIRECT_OBSERVATION,
                observed_at=as_of,
                available_at=as_of,
            )
        ],
        findings=_v2_findings("surface"),
    )

    assert case_file.findings.causal_conclusion_status is CausalConclusionStatus.UNRESOLVED
    assert case_file.findings.causal_chain == []


def test_v2_case_file_rejects_missing_normal_variability_hypothesis() -> None:
    as_of = datetime(2026, 8, 28, 5, 0, tzinfo=UTC)
    findings = _v2_findings("surface").model_copy(
        update={
            "competing_hypotheses": [
                item
                for item in _v2_findings("surface").competing_hypotheses
                if item.category is not HypothesisCategory.NORMAL_VARIABILITY
            ]
        }
    )

    with pytest.raises(ValidationError, match="NORMAL_VARIABILITY"):
        InvestigationCaseFile(
            station="ZBAA",
            as_of=as_of,
            case_file_version="scientific-case-file-v2",
            task=ThresholdQuestion(threshold_c=29),
            evidence_ids=["surface"],
            evidence_catalog=[
                EvidenceCatalogEntry(
                    evidence_id="surface",
                    source="fixture",
                    source_group="surface_observation",
                    role=EvidenceRole.DIRECT_OBSERVATION,
                    observed_at=as_of,
                    available_at=as_of,
                )
            ],
            findings=findings,
        )


def test_v2_case_file_rejects_unearned_established_causal_claim() -> None:
    as_of = datetime(2026, 8, 28, 5, 0, tzinfo=UTC)
    findings = _v2_findings("surface").model_copy(
        update={
            "causal_conclusion_status": CausalConclusionStatus.ESTABLISHED,
            "causal_chain": ["A causal story without discriminating evidence."],
        }
    )

    with pytest.raises(ValidationError, match="classified below/above-baseline anomaly"):
        InvestigationCaseFile(
            station="ZBAA",
            as_of=as_of,
            case_file_version="scientific-case-file-v2",
            task=ThresholdQuestion(threshold_c=29),
            evidence_ids=["surface"],
            evidence_catalog=[
                EvidenceCatalogEntry(
                    evidence_id="surface",
                    source="fixture",
                    source_group="surface_observation",
                    role=EvidenceRole.DIRECT_OBSERVATION,
                    observed_at=as_of,
                    available_at=as_of,
                )
            ],
            findings=findings,
        )
