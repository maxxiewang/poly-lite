from datetime import date, datetime, timezone

from weather_agent.models import (
    Predictability,
    TaskDecisionReport,
    TaskPublicationStatus,
    ThresholdVerdict,
    WeatherTaskAnswer,
)
from weather_agent.task_reporting import apply_threshold_monotonicity_guard


def _report(
    threshold_c: float,
    verdict: ThresholdVerdict,
    *,
    task_id: str,
) -> TaskDecisionReport:
    answer = (
        WeatherTaskAnswer.YES
        if verdict is ThresholdVerdict.EXCEEDS_THRESHOLD
        else WeatherTaskAnswer.NO
    )
    return TaskDecisionReport(
        request_id=task_id,
        task_id=task_id,
        station="ZUCK",
        local_date=date(2026, 9, 3),
        as_of=datetime(2026, 9, 3, 1, 0, tzinfo=timezone.utc),
        threshold_c=threshold_c,
        required_reported_temperature_c=int(threshold_c) + 1,
        answer=answer,
        verdict=verdict,
        predictability=Predictability.MEDIUM,
        publication_status=TaskPublicationStatus.RELEASED,
        decision_reason="Fixture decision.",
        publication_reason="Fixture released.",
        station_policy_version="zuck-v4",
        case_file_version="scientific-case-file-v4",
        decision_strategy_version="scientific-threshold-debate-v4",
        model_name="fixture",
        investigation_id=task_id,
        physical_evidence_fingerprint="a" * 64,
        duration_seconds=1,
    )


def test_monotonicity_guard_withholds_lower_no_after_higher_yes() -> None:
    higher = _report(
        33,
        ThresholdVerdict.EXCEEDS_THRESHOLD,
        task_id="higher",
    )
    lower = _report(
        30,
        ThresholdVerdict.DOES_NOT_EXCEED_THRESHOLD,
        task_id="lower",
    )

    guarded = apply_threshold_monotonicity_guard(lower, [higher])

    assert guarded.answer is None
    assert guarded.publication_status is TaskPublicationStatus.WITHHELD
    assert any(
        item.startswith("THRESHOLD_MONOTONICITY_CONFLICT:")
        for item in guarded.publication_failures
    )


def test_monotonicity_guard_accepts_lower_yes_and_higher_no() -> None:
    lower = _report(
        30,
        ThresholdVerdict.EXCEEDS_THRESHOLD,
        task_id="lower",
    )
    higher = _report(
        33,
        ThresholdVerdict.DOES_NOT_EXCEED_THRESHOLD,
        task_id="higher",
    )

    guarded = apply_threshold_monotonicity_guard(higher, [lower])

    assert guarded.answer is WeatherTaskAnswer.NO
    assert "THRESHOLD_MONOTONICITY_CONSISTENT" in guarded.publication_checks
