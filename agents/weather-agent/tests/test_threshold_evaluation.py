import pytest
from pydantic import ValidationError

from weather_agent.threshold_evaluation import FrozenThresholdCase, evaluate_threshold_cases


def case(**updates):
    values = dict(task_id="one", station="FACT", local_date="2026-09-06",
        as_of="2026-09-06T11:45:00Z", latest_evidence_available_at="2026-09-06T11:04:00Z",
        strategy_version="scientific-threshold-debate-v10", model_name="offline", threshold_c=26,
        decision="NO", confidence="MEDIUM", observed_maximum_c=26,
        taf_reported_maximum_c=26, taf_available_at="2026-09-06T10:05:00Z",
        model_reported_maximum_c=27, model_available_at="2026-09-06T11:05:00Z",
        observation_contract="station_local_day_integer_metar_strict_gt",
        verified_reported_maximum_c=27, settlement_verified=True,
        settlement_source="offline verified FACT METAR fixture",
        settlement_verified_at="2026-09-07T00:00:00Z")
    values.update(updates)
    return FrozenThresholdCase.model_validate(values)


def test_boundary_error_is_scored_against_paired_baselines_without_fake_probability():
    report = evaluate_threshold_cases([case()])
    assert report["overall"]["false_no_count"] == 1
    assert report["overall"]["paired_baselines"]["model"]["introduced_errors"] == 1
    assert report["overall"]["paired_baselines"]["taf"]["baseline_accuracy"] == 0
    assert report["overall"]["brier_score"] is None
    assert report["production_promotion_allowed"] is False


def test_wait_has_coverage_cost_not_a_correct_answer():
    report = evaluate_threshold_cases([case(decision="WAIT")])["overall"]
    assert report["coverage"] == 0
    assert report["answered_accuracy"] is None
    assert report["paired_baselines"]["model"]["withheld_correct_baseline_cases"] == 1


def test_airport_days_not_repeated_tasks_determine_average():
    wrong = [case(task_id=f"wrong-{i}", as_of=f"2026-09-06T11:{i:02d}:00Z",
                  latest_evidence_available_at="2026-09-06T10:59:00Z",
                  model_available_at="2026-09-06T10:55:00Z") for i in range(10)]
    right = case(task_id="right", local_date="2026-09-07", as_of="2026-09-07T11:45:00Z",
                 decision="YES", settlement_verified_at="2026-09-08T00:00:00Z")
    report = evaluate_threshold_cases([*wrong, right])
    assert report["overall"]["airport_days"] == 2
    assert report["overall"]["answered_accuracy"] == 0.5


@pytest.mark.parametrize("updates", [
    {"latest_evidence_available_at": "2026-09-06T12:00:00Z"},
    {"taf_available_at": "2026-09-06T12:00:00Z"},
    {"settlement_verified_at": "2026-09-06T12:00:00Z"},
    {"settlement_verified": False}, {"local_date": "2026-09-05"},
    {"observation_contract": "market_bucket"}, {"verified_reported_maximum_c": 25},
])
def test_invalid_cutoff_or_label_is_rejected(updates):
    with pytest.raises(ValidationError):
        case(**updates)


def test_versions_and_duplicate_forecasts_are_not_silently_pooled():
    with pytest.raises(ValueError, match="duplicate"):
        evaluate_threshold_cases([case(), case()])
    with pytest.raises(ValueError, match="version"):
        evaluate_threshold_cases([case(), case(task_id="two", strategy_version="old")])


def test_already_crossed_is_separate_from_remaining_forecast_skill():
    result = evaluate_threshold_cases([case(observed_maximum_c=27, decision="YES", probability_exceeds=1)])
    assert result["overall"]["brier_score"] == 0
    assert result["unresolved_events"]["case_count"] == 0
