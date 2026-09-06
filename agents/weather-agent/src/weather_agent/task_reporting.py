"""Build the compact task-centered report returned to the calling application."""

from __future__ import annotations

from weather_agent.evidence_roles import evidence_role_for_source_group
from weather_agent.evidence_explanations import explain_evidence
from weather_agent.research_models import ResearchAssessment
from weather_agent.models import (
    EvidencePackage,
    TaskDecisionReport,
    TaskEvidenceReference,
    TaskPublicationStatus,
    ThresholdDecisionTrace,
    ThresholdVerdict,
    WeatherSignal,
    WeatherTaskAnswer,
    WorkflowStageTiming,
)
from weather_agent.profiles import StationProfile
from weather_agent.sequential import physical_evidence_fingerprint
from weather_agent.validation import (
    threshold_publication_checks,
    threshold_publication_failures,
)


def build_task_decision_report(
    signal: WeatherSignal,
    evidence: EvidencePackage,
    trace: ThresholdDecisionTrace,
    profile: StationProfile,
    *,
    model_name: str,
    workflow_timings: list[WorkflowStageTiming],
) -> TaskDecisionReport:
    """Flatten the scientific workflow into one safe YES/NO caller contract."""
    question = trace.investigation_case_file.task
    identity = question.identity
    if identity is None:
        raise ValueError("task report requires a frozen threshold task identity")
    if signal.threshold_verdict is None or signal.threshold_predictability is None:
        raise ValueError("task report requires a complete threshold recommendation")
    failures = threshold_publication_failures(
        signal,
        evidence,
        profile,
        threshold_question=question,
    )
    released = signal.threshold_signal_eligible and not failures
    publication_status = (
        TaskPublicationStatus.RELEASED
        if released
        else TaskPublicationStatus.WITHHELD
    )
    answer = None
    if released:
        answer = (
            WeatherTaskAnswer.YES
            if signal.threshold_verdict is ThresholdVerdict.EXCEEDS_THRESHOLD
            else WeatherTaskAnswer.NO
        )
    evidence_by_id = {item.evidence_id: item for item in evidence.items}
    findings = trace.investigation_case_file.findings
    return TaskDecisionReport(
        request_id=identity.request_id or identity.task_id,
        task_id=identity.task_id,
        station=identity.station,
        local_date=identity.local_date,
        as_of=identity.as_of,
        threshold_c=question.threshold_c,
        operator=question.operator,
        required_reported_temperature_c=question.required_reported_temperature_c,
        answer=answer,
        verdict=signal.threshold_verdict,
        predictability=signal.threshold_predictability,
        publication_status=publication_status,
        decision_reason=signal.threshold_rationale or signal.rationale,
        publication_reason=_publication_reason(failures),
        publication_checks=threshold_publication_checks(failures),
        publication_failures=failures,
        supporting_evidence=_evidence_references(
            signal.supporting_evidence_ids, evidence_by_id
        ),
        counter_evidence=_evidence_references(
            signal.counter_evidence_ids, evidence_by_id
        ),
        watch_conditions=signal.next_watch_conditions,
        invalidation_conditions=signal.invalidation_conditions,
        station_policy_version=profile.policy_version,
        case_file_version=trace.investigation_case_file.case_file_version,
        decision_strategy_version=trace.strategy_version,
        model_name=model_name,
        investigation_id=(
            trace.investigation_case_file.investigation_id or identity.task_id
        ),
        physical_evidence_fingerprint=physical_evidence_fingerprint(evidence),
        duration_seconds=round(
            sum(item.duration_seconds for item in workflow_timings), 3
        ),
        research_audit=trace.investigation_case_file.research_audit,
        threshold_reasoning=signal.threshold_reasoning,
        scientific_assessments=[
            ResearchAssessment(name=label, status=getattr(findings, field).status.value,
                finding=getattr(findings, field).finding,
                supporting_evidence_ids=getattr(findings, field).supporting_evidence_ids,
                counter_evidence_ids=getattr(findings, field).counter_evidence_ids,
                missing_evidence=getattr(findings, field).missing_evidence)
            for field, label in (
                ("phenomenon", "本站温度演变"), ("regional_consistency", "区域空间演变"),
                ("surface_energy", "地表能量"), ("cloud_attribution", "云的影响"),
                ("independent_verification", "独立证据验证"),
                ("background_modifiers", "气团与背景过程"),
                ("remaining_heating_assessment", "剩余升温判断"),
            )
        ],
    )


_VERDICT_ORDER = {
    ThresholdVerdict.DOES_NOT_EXCEED_THRESHOLD: 0,
    ThresholdVerdict.NO_RECOMMENDATION: 1,
    ThresholdVerdict.EXCEEDS_THRESHOLD: 2,
}


def apply_threshold_monotonicity_guard(
    report: TaskDecisionReport,
    previous_reports: list[TaskDecisionReport],
) -> TaskDecisionReport:
    """Withhold a threshold result that contradicts the same physical snapshot."""
    fingerprint = report.physical_evidence_fingerprint
    if fingerprint is None:
        return report
    conflicting = []
    current_rank = _VERDICT_ORDER[report.verdict]
    for previous in previous_reports:
        if (
            previous.station != report.station
            or previous.local_date != report.local_date
            or previous.physical_evidence_fingerprint != fingerprint
            or previous.station_policy_version != report.station_policy_version
            or previous.threshold_c == report.threshold_c
        ):
            continue
        previous_rank = _VERDICT_ORDER[previous.verdict]
        violates_order = (
            report.threshold_c < previous.threshold_c
            and current_rank < previous_rank
        ) or (
            report.threshold_c > previous.threshold_c
            and current_rank > previous_rank
        )
        if violates_order:
            conflicting.append(previous)
    if not conflicting:
        return report.model_copy(
            update={
                "publication_checks": [
                    *report.publication_checks,
                    "THRESHOLD_MONOTONICITY_CONSISTENT",
                ]
            }
        )

    details = ", ".join(
        f"{item.operator}{item.threshold_c:g}:{item.verdict.value}"
        for item in conflicting
    )
    failure = f"THRESHOLD_MONOTONICITY_CONFLICT:{details}"
    failures = [*report.publication_failures, failure]
    return report.model_copy(
        update={
            "answer": None,
            "publication_status": TaskPublicationStatus.WITHHELD,
            "publication_failures": failures,
            "publication_reason": _publication_reason(failures),
            "publication_checks": [
                item
                for item in report.publication_checks
                if item != "THRESHOLD_MONOTONICITY_CONSISTENT"
            ],
        }
    )


def _evidence_references(
    evidence_ids: list[str], evidence_by_id: dict
) -> list[TaskEvidenceReference]:
    return [
        TaskEvidenceReference(
            evidence_id=evidence_id,
            source_group=evidence_by_id[evidence_id].source_group,
            role=evidence_role_for_source_group(
                evidence_by_id[evidence_id].source_group
            ),
            summary=evidence_by_id[evidence_id].summary,
            observed_at=evidence_by_id[evidence_id].observed_at,
            available_at=evidence_by_id[evidence_id].available_at,
            facts=explain_evidence(evidence_by_id[evidence_id]),
        )
        for evidence_id in evidence_ids
    ]


def _publication_reason(failures: list[str]) -> str:
    if not failures:
        return (
            "Configured evidence, citation and model-confidence gates passed; "
            "the weather answer is released. These checks do not establish "
            "forecast accuracy or statistically calibrated confidence."
        )
    return (
        "The weather analysis completed, but Python withheld a formal YES/NO "
        "answer because: "
        + ", ".join(failures)
        + "."
    )
