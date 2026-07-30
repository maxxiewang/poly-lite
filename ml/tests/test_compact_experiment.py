import json
from pathlib import Path

import pandas as pd

from zbaa_tmax.config import load_config
from zbaa_tmax.train_compact import select_features


PROJECT_ROOT = Path(__file__).resolve().parents[1]


def test_compact_report_uses_rolling_validation_without_2025():
    report = json.loads(
        (
            PROJECT_ROOT
            / "artifacts"
            / "reports"
            / "zbaa_taf_compact_report_v1.json"
        ).read_text(encoding="utf-8")
    )
    predictions = pd.read_csv(
        PROJECT_ROOT
        / "artifacts"
        / "reports"
        / "zbaa_taf_compact_rolling_predictions_v1.csv"
    )

    assert report["rolling_validation_years"] == [2021, 2022, 2023, 2024]
    assert report["leakage_controls"]["2025_labels_not_used"]
    assert predictions["validation_year"].max() == 2024
    assert not predictions["local_date"].str.startswith("2025").any()
    assert report["recommended"]["budget"] <= 20
    assert len(report["recommended"]["features"]) == report["recommended"][
        "budget"
    ]


def test_feature_pruning_does_not_read_rows_outside_training():
    features = pd.DataFrame(
        {
            "taf_last_target_tx_c": range(30),
            "max_temperature_so_far_c": range(30),
            "temperature_c": range(30),
            "temperature_change_3h_c": range(30),
            "candidate_a": [value % 5 for value in range(30)],
            "candidate_b": [value % 7 for value in range(30)],
        }
    )
    scores = pd.DataFrame(
        {
            "correlation_score": [0.5, 0.4, 0.3, 0.2, 1.0, 0.9],
            "hybrid_score": [0.5, 0.4, 0.3, 0.2, 1.0, 0.9],
        },
        index=features.columns,
    )
    train_rows = pd.Series(range(20)).to_numpy()
    before = select_features(
        features, scores, train_rows, 5, "correlation"
    )
    mutated = features.copy()
    mutated.loc[20:, :] = 1_000_000
    after = select_features(
        mutated, scores, train_rows, 5, "correlation"
    )

    assert before == after
