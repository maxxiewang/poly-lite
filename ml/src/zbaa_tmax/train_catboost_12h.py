"""Evaluate a dedicated 12:00 CatBoost model without test-set selection."""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from catboost import CatBoostRegressor

from .config import ProjectConfig, load_config
from .dataset import (
    boost_feature_frame,
    eligible_indices,
    load_hourly_frame,
    split_masks,
)
from .train import regression_metrics
from .train_boost import load_lstm_predictions, resolve


VARIANTS = [
    ("remaining_rise_c", "MAE", 6),
    ("remaining_rise_c", "MAE", 8),
    ("remaining_rise_c", "RMSE", 6),
    ("remaining_rise_c", "RMSE", 8),
    ("daily_max_reported_temperature_c", "MAE", 6),
    ("daily_max_reported_temperature_c", "MAE", 8),
    ("daily_max_reported_temperature_c", "RMSE", 6),
    ("daily_max_reported_temperature_c", "RMSE", 8),
]


def convert(
    prediction: np.ndarray, target: str, max_so_far: np.ndarray
) -> np.ndarray:
    if target == "remaining_rise_c":
        return max_so_far + np.maximum(prediction, 0.0)
    return np.maximum(prediction, max_so_far)


def run(config: ProjectConfig) -> dict[str, Any]:
    frame = load_hourly_frame(config.data.processed_csv)
    features = boost_feature_frame(frame)
    masks = split_masks(frame, config)
    indices = {
        name: eligible_indices(
            frame,
            mask,
            config.training["decision_hours"],
            config.task["lookback_hours"],
        )
        for name, mask in masks.items()
    }
    rows = {
        name: values[frame.iloc[values]["local_hour"].to_numpy() == 12]
        for name, values in indices.items()
    }
    boost_config = config.training["boost"]
    validation_reference = load_lstm_predictions(
        resolve(config, boost_config["lstm_validation_predictions_npz"]),
        indices["validation"],
    )
    test_reference = load_lstm_predictions(
        resolve(config, boost_config["lstm_test_predictions_npz"]),
        indices["test"],
    )
    validation_mask = validation_reference["local_hour"] == 12
    test_mask = test_reference["local_hour"] == 12
    validation_lstm = (
        validation_reference["max_so_far"][validation_mask]
        + validation_reference["predicted_rise"][validation_mask]
    )
    test_lstm = (
        test_reference["max_so_far"][test_mask]
        + test_reference["predicted_rise"][test_mask]
    )
    validation_actual = validation_reference["daily_max"][validation_mask]
    test_actual = test_reference["daily_max"][test_mask]

    candidates = []
    for target, loss, depth in VARIANTS:
        model = CatBoostRegressor(
            iterations=3000,
            depth=depth,
            learning_rate=0.03,
            loss_function=loss,
            eval_metric="MAE",
            l2_leaf_reg=5,
            random_seed=int(config.training["seed"]),
            verbose=False,
            allow_writing_files=False,
            od_type="Iter",
            od_wait=150,
        )
        model.fit(
            features.iloc[rows["train"]],
            frame.iloc[rows["train"]][target],
            eval_set=(
                features.iloc[rows["validation"]],
                frame.iloc[rows["validation"]][target],
            ),
            use_best_model=True,
        )
        predictions = {}
        for split in ("validation", "test"):
            split_rows = rows[split]
            predictions[split] = convert(
                model.predict(features.iloc[split_rows]),
                target,
                frame.iloc[split_rows][
                    "max_temperature_so_far_c"
                ].to_numpy(),
            )
        candidates.append(
            {
                "target": target,
                "loss": loss,
                "depth": depth,
                "model": model,
                "predictions": predictions,
            }
        )

    best = (float("inf"), None, 0.0)
    for candidate in candidates:
        for lstm_weight in np.linspace(0.0, 1.0, 21):
            prediction = (
                lstm_weight * validation_lstm
                + (1.0 - lstm_weight)
                * candidate["predictions"]["validation"]
            )
            mae = float(np.mean(np.abs(prediction - validation_actual)))
            if mae < best[0]:
                best = (mae, candidate, float(lstm_weight))
    validation_mae, selected, lstm_weight = best
    validation_prediction = (
        lstm_weight * validation_lstm
        + (1.0 - lstm_weight) * selected["predictions"]["validation"]
    )
    test_prediction = (
        lstm_weight * test_lstm
        + (1.0 - lstm_weight) * selected["predictions"]["test"]
    )

    prefix = config.station.icao.lower()
    configured_checkpoint = Path(config.training["checkpoint"])
    configured_report = Path(config.training["report_json"])
    if not configured_checkpoint.is_absolute():
        configured_checkpoint = config.root / configured_checkpoint
    if not configured_report.is_absolute():
        configured_report = config.root / configured_report
    model_path = configured_checkpoint.parent / f"{prefix}_catboost_12h_v1.cbm"
    report_path = configured_report.parent / f"{prefix}_catboost_12h_v1.json"
    predictions_path = (
        configured_report.parent
        / f"{prefix}_catboost_12h_predictions_v1.csv"
    )
    model_path.parent.mkdir(parents=True, exist_ok=True)
    selected["model"].save_model(model_path)
    pd.DataFrame(
        {
            "row_index": rows["test"],
            "actual_daily_max_c": test_actual,
            "catboost_lstm_prediction_c": test_prediction,
        }
    ).to_csv(predictions_path, index=False)
    report = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "forecast_local_hour": 12,
        "selection_split": "2024 validation only",
        "selected": {
            "target": selected["target"],
            "loss": selected["loss"],
            "depth": selected["depth"],
            "best_iteration": selected["model"].get_best_iteration() + 1,
            "lstm_weight": lstm_weight,
            "catboost_weight": 1.0 - lstm_weight,
        },
        "validation": regression_metrics(
            validation_actual, validation_prediction
        ),
        "test": regression_metrics(test_actual, test_prediction),
        "artifacts": {
            "model": str(model_path),
            "predictions": str(predictions_path),
        },
    }
    report_path.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        f"validation_mae={validation_mae:.4f}C "
        f"test_mae={report['test']['mae_c']:.4f}C",
        flush=True,
    )
    return report


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Train and evaluate the dedicated 12:00 CatBoost model."
    )
    parser.add_argument("--config", required=True, type=Path)
    args = parser.parse_args()
    run(load_config(args.config))


if __name__ == "__main__":
    main()
