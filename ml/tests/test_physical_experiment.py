import json
from pathlib import Path

import pandas as pd

from zbaa_tmax.train_physical import FEATURE_SETS


PROJECT_ROOT = Path(__file__).resolve().parents[1]


def test_physical_feature_sets_stay_within_budget_and_are_target_free():
    forbidden = ("actual", "daily_max", "remaining_rise")
    for columns in FEATURE_SETS.values():
        assert len(columns) <= 20
        assert not any(
            fragment in column
            for column in columns
            for fragment in forbidden
        )


def test_physical_report_is_rolling_and_excludes_2025():
    report = json.loads(
        (
            PROJECT_ROOT
            / "artifacts"
            / "reports"
            / "zbaa_taf_physical_report_v1.json"
        ).read_text(encoding="utf-8")
    )
    predictions = pd.read_csv(
        PROJECT_ROOT
        / "artifacts"
        / "reports"
        / "zbaa_taf_physical_rolling_predictions_v1.csv"
    )

    assert report["rolling_validation_years"] == [2021, 2022, 2023, 2024]
    assert report["leakage_controls"]["2025_labels_not_used"]
    assert predictions["validation_year"].max() == 2024
    assert report["recommended"]["name"] == "wind11"
    assert report["recommended"]["feature_count"] == 11
