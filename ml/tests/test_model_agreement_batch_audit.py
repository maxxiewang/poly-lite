import json

from zbaa_tmax.model_agreement_batch_audit import (
    experiment_candidates,
    latest_deployment,
    prediction_path,
    render_batch_markdown,
)


def test_deployment_and_matching_experiment_are_resolved(tmp_path):
    station_root = tmp_path / "artifacts" / "stations" / "zbaa"
    bundle = station_root / "deployment" / "zbaa_standard_07_15_v1"
    bundle.mkdir(parents=True)
    (bundle / "manifest.json").write_text(json.dumps({"station": "ZBAA"}))
    matching = station_root / "experiments" / "standard_07_15_v1" / "reports"
    older = station_root / "experiments" / "older" / "reports"
    matching.mkdir(parents=True)
    older.mkdir(parents=True)
    expected = matching / "zbaa_taf_three_way_predictions_09h_v1.csv"
    expected.write_text("local_date\n")
    (older / expected.name).write_text("wrong\n")

    assert latest_deployment(station_root) == bundle
    assert experiment_candidates(station_root, bundle.name)[0].name == (
        "standard_07_15_v1"
    )
    assert prediction_path(station_root, bundle.name, "ZBAA", 9) == expected


def test_noon_prediction_supports_legacy_unsuffixed_name(tmp_path):
    station_root = tmp_path / "artifacts" / "stations" / "zggg"
    reports = station_root / "experiments" / "standard" / "reports"
    reports.mkdir(parents=True)
    expected = reports / "zggg_taf_three_way_predictions_v1.csv"
    expected.write_text("local_date\n")

    assert prediction_path(station_root, "zggg_standard", "ZGGG", 12) == expected


def test_batch_markdown_uses_first_signal_metrics_and_marks_limitations():
    text = render_batch_markdown(
        {
            "stations": [
                {
                    "station": "TEST",
                    "frozen_test": "2025-01-01..2025-12-31",
                    "signals": 100,
                    "market_hits": 80,
                    "market_hit_ratio": 0.8,
                    "wilson_95_lower": 0.71,
                    "wilson_95_upper": 0.87,
                    "all_event_hit_ratio": 0.95,
                }
            ]
        }
    )

    assert "首次信号：100" in text
    assert "80.00%" in text
    assert "全事件命中率包含同日后续信号" in text
