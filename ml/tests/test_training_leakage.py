from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from zbaa_tmax.config import load_config
from zbaa_tmax.dataset import (
    CONTEXT_COLUMNS,
    FEATURE_COLUMNS,
    FORBIDDEN_FEATURE_COLUMNS,
    AirportSequenceDataset,
    TrainOnlyStandardizer,
    boost_feature_frame,
    context_frame,
    eligible_indices,
    load_hourly_frame,
    model_feature_frame,
    split_masks,
)
from zbaa_tmax.train import apply_hurdle_threshold, select_hurdle_threshold


PROJECT_ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="module")
def training_context():
    config = load_config(PROJECT_ROOT / "configs" / "zbaa.json")
    frame = load_hourly_frame(config.data.processed_csv)
    features = model_feature_frame(frame)
    masks = split_masks(frame, config)
    return config, frame, features, masks


def test_model_features_do_not_include_targets():
    assert not set(FEATURE_COLUMNS + CONTEXT_COLUMNS).intersection(
        FORBIDDEN_FEATURE_COLUMNS
    )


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
    altered.loc[
        masks["validation"] | masks["test"],
        FEATURE_COLUMNS + CONTEXT_COLUMNS,
    ] = 1_000_000.0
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
    sequence_features = transformed[:, : len(FEATURE_COLUMNS)]
    context_features = transformed[:, len(FEATURE_COLUMNS) :]
    lookback = int(config.task["lookback_hours"])
    horizons = [int(value) for value in config.task["curve_horizons_hours"]]
    validation_indices = eligible_indices(
        frame,
        masks["validation"],
        [int(value) for value in config.training["decision_hours"]],
        lookback,
    )
    dataset = AirportSequenceDataset(
        frame,
        sequence_features,
        context_features,
        validation_indices,
        lookback,
        horizons,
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


def test_hurdle_gate_zeros_rise_below_validation_threshold():
    predictions = {
        "new_high_probability": np.asarray([0.2, 0.8], dtype=np.float32),
        "predicted_conditional_rise": np.asarray([3.0, 5.0], dtype=np.float32),
        "max_so_far": np.asarray([10.0, 10.0], dtype=np.float32),
        "daily_max": np.asarray([10.0, 15.0], dtype=np.float32),
    }

    threshold, mae = select_hurdle_threshold(predictions)
    gated = apply_hurdle_threshold(predictions, threshold)

    assert 0.2 < threshold <= 0.8
    assert mae == pytest.approx(0.0)
    np.testing.assert_array_equal(gated["predicted_rise"], [0.0, 5.0])
    np.testing.assert_array_equal(gated["new_high_gate"], [0, 1])


def test_context_features_use_no_future_or_pre_window_data(training_context):
    _, frame, _, _ = training_context
    target_time = pd.Timestamp("2024-06-15T04:00:00Z")
    target_index = int(frame.index[frame["hour_utc"] == target_time][0])
    original = context_frame(frame).iloc[target_index]

    future_mutated = frame.copy()
    future_mutated.loc[target_index + 1 :, "temperature_c"] = 999.0
    future_mutated.loc[target_index + 1 :, "has_precipitation"] = 1
    future_context = context_frame(future_mutated).iloc[target_index]
    pd.testing.assert_series_equal(original, future_context)

    outside_window_mutated = frame.copy()
    outside_window_mutated.loc[target_index - 24, "temperature_c"] = 999.0
    outside_context = context_frame(outside_window_mutated).iloc[target_index]
    pd.testing.assert_series_equal(original, outside_context)


def test_boost_features_are_causal_and_target_free(training_context):
    _, frame, _, _ = training_context
    target_time = pd.Timestamp("2024-06-15T04:00:00Z")
    target_index = int(frame.index[frame["hour_utc"] == target_time][0])
    original = boost_feature_frame(frame).iloc[target_index]

    assert not set(original.index).intersection(FORBIDDEN_FEATURE_COLUMNS)

    mutated = frame.copy()
    mutated.loc[target_index + 1 :, "temperature_c"] = 999.0
    mutated.loc[target_index - 24, "temperature_c"] = 999.0
    changed = boost_feature_frame(mutated).iloc[target_index]
    pd.testing.assert_series_equal(original, changed)
