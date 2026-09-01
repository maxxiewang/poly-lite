"""Build the compact task-centered report returned to the calling application."""

from __future__ import annotations

from weather_agent.evidence_roles import evidence_role_for_source_group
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
        duration_seconds=round(
            sum(item.duration_seconds for item in workflow_timings), 3
        ),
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
        )
        for evidence_id in evidence_ids
    ]


def _publication_reason(failures: list[str]) -> str:
    if not failures:
        return (
            "All configured evidence, citation, live-grounding and confidence "
            "requirements passed; the weather answer is released."
        )
    return (
        "The weather analysis completed, but Python withheld a formal YES/NO "
        "answer because: "
        + ", ".join(failures)
        + "."
    )
