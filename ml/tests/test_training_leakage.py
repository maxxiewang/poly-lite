from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from zbaa_tmax.config import load_config
from zbaa_tmax.dataset import (
    FEATURE_COLUMNS,
    FORBIDDEN_FEATURE_COLUMNS,
    AirportSequenceDataset,
    TrainOnlyStandardizer,
    eligible_indices,
    feature_frame,
    load_hourly_frame,
    split_masks,
)


PROJECT_ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="module")
def training_context():
    config = load_config(PROJECT_ROOT / "configs" / "zbaa.json")
    frame = load_hourly_frame(config.data.processed_csv)
    features = feature_frame(frame)
    masks = split_masks(frame, config)
    return config, frame, features, masks


def test_model_features_do_not_include_targets():
    assert not set(FEATURE_COLUMNS).intersection(FORBIDDEN_FEATURE_COLUMNS)


def test_calendar_splits_are_disjoint_and_chronological(training_context):
    _, frame, _, masks = training_context

    assert not (masks["train"] & masks["validation"]).any()
    assert not (masks["train"] & masks["test"]).any()
    assert not (masks["validation"] & masks["test"]).any()

    local_dates = frame["local_date"]
    assert local_dates[masks["train"]].max().isoformat() == "2023-12-31"
    assert local_dates[masks["validation"]].min().isoformat() == "2024-01-01"
    assert local_dates[masks["validation"]].max().isoformat() == "2024-12-31"
    assert local_dates[masks["test"]].min().isoformat() == "2025-01-01"


def test_preprocessor_is_fit_on_training_rows_only(training_context):
    _, frame, features, masks = training_context

    fitted = TrainOnlyStandardizer.fit(features, frame, masks["train"])
    altered = features.copy()
    altered.loc[masks["validation"] | masks["test"], FEATURE_COLUMNS] = 1_000_000.0
    refitted = TrainOnlyStandardizer.fit(altered, frame, masks["train"])

    np.testing.assert_allclose(fitted.medians, refitted.medians)
    np.testing.assert_allclose(fitted.means, refitted.means)
    np.testing.assert_allclose(fitted.scales, refitted.scales)
    assert fitted.fit_start_date == "2016-01-02"
    assert fitted.fit_end_date == "2023-12-31"


def test_each_sequence_ends_at_prediction_time(training_context):
    config, frame, features, masks = training_context
    preprocessor = TrainOnlyStandardizer.fit(features, frame, masks["train"])
    transformed = preprocessor.transform(features)
    lookback = int(config.task["lookback_hours"])
    horizons = [int(value) for value in config.task["curve_horizons_hours"]]
    validation_indices = eligible_indices(
        frame,
        masks["validation"],
        [int(value) for value in config.training["decision_hours"]],
        lookback,
    )
    dataset = AirportSequenceDataset(
        frame, transformed, validation_indices, lookback, horizons
    )

    for dataset_index in (0, len(dataset) // 2, len(dataset) - 1):
        row_index = int(dataset.indices[dataset_index])
        sequence_start = row_index - dataset.lookback + 1
        sequence_times = frame.iloc[sequence_start : row_index + 1]["hour_utc"]
        prediction_time = frame.iloc[row_index]["hour_utc"]

        assert len(sequence_times) == dataset.lookback
        assert sequence_times.iloc[-1] == prediction_time
        assert sequence_times.max() <= prediction_time
        assert sequence_times.iloc[0] == prediction_time - pd.Timedelta(hours=23)
