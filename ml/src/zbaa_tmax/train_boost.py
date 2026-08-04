"""Leakage-safe hourly LightGBM models and V3 LSTM ensemble."""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
import pandas as pd

from .config import ProjectConfig, load_config
from .dataset import (
    boost_feature_frame,
    eligible_indices,
    load_hourly_frame,
    split_masks,
)
from .train import regression_metrics


VARIANTS = [
    ("rise_l1", "remaining_rise_c", "regression_l1"),
    ("rise_huber", "remaining_rise_c", "huber"),
    ("max_l1", "daily_max_reported_temperature_c", "regression_l1"),
    ("max_huber", "daily_max_reported_temperature_c", "huber"),
    ("max_l2", "daily_max_reported_temperature_c", "regression_l2"),
]


def resolve(config: ProjectConfig, value: str) -> Path:
    path = Path(value)
    return path if path.is_absolute() else config.root / path


def load_lstm_predictions(
    path: Path, expected_indices: np.ndarray
) -> dict[str, np.ndarray]:
    with np.load(path) as archive:
        predictions = {key: archive[key] for key in archive.files}
    if not np.array_equal(predictions["row_index"], expected_indices):
        raise ValueError(f"LSTM prediction rows do not match split: {path}")
    return predictions


def convert_prediction(
    raw: np.ndarray,
    target: str,
    max_so_far: np.ndarray,
) -> np.ndarray:
    if target == "remaining_rise_c":
        return max_so_far + np.maximum(raw, 0.0)
    return np.maximum(raw, max_so_far)


def train_variants(
    frame: pd.DataFrame,
    features: pd.DataFrame,
    indices: dict[str, np.ndarray],
    validation_reference: dict[str, np.ndarray],
    test_reference: dict[str, np.ndarray],
    seed: int,
    active_hours: list[int],
) -> tuple[np.ndarray, np.ndarray, dict[tuple[int, int], lgb.Booster]]:
    validation_outputs = np.empty(
        (len(VARIANTS), len(indices["validation"])), dtype=np.float32
    )
    test_outputs = np.empty(
        (len(VARIANTS), len(indices["test"])), dtype=np.float32
    )
    models: dict[tuple[int, int], lgb.Booster] = {}
    base_params: dict[str, Any] = {
        "metric": "l1",
        "learning_rate": 0.025,
        "num_leaves": 15,
        "min_data_in_leaf": 30,
        "feature_fraction": 0.85,
        "bagging_fraction": 0.9,
        "bagging_freq": 1,
        "lambda_l2": 1.0,
        "verbosity": -1,
        "seed": seed,
        "num_threads": 4,
    }

    for variant_index, (name, target, objective) in enumerate(VARIANTS):
        for hour in active_hours:
            train_rows = indices["train"][
                frame.iloc[indices["train"]]["local_hour"].to_numpy() == hour
            ]
            validation_positions = np.flatnonzero(
                validation_reference["local_hour"] == hour
            )
            test_positions = np.flatnonzero(
                test_reference["local_hour"] == hour
            )
            validation_rows = indices["validation"][validation_positions]
            test_rows = indices["test"][test_positions]
            params = dict(base_params, objective=objective)
            training_data = lgb.Dataset(
                features.iloc[train_rows],
                label=frame.iloc[train_rows][target],
            )
            validation_data = lgb.Dataset(
                features.iloc[validation_rows],
                label=frame.iloc[validation_rows][target],
                reference=training_data,
            )
            model = lgb.train(
                params,
                training_data,
                num_boost_round=1500,
                valid_sets=[validation_data],
                callbacks=[lgb.early_stopping(75, verbose=False)],
            )
            models[(variant_index, hour)] = model
            validation_outputs[variant_index, validation_positions] = (
                convert_prediction(
                    model.predict(
                        features.iloc[validation_rows],
                        num_iteration=model.best_iteration,
                    ),
                    target,
                    frame.iloc[validation_rows][
                        "max_temperature_so_far_c"
                    ].to_numpy(),
                )
            )
            test_outputs[variant_index, test_positions] = convert_prediction(
                model.predict(
                    features.iloc[test_rows],
                    num_iteration=model.best_iteration,
                ),
                target,
                frame.iloc[test_rows][
                    "max_temperature_so_far_c"
                ].to_numpy(),
            )
        print(f"trained {name}", flush=True)
    return validation_outputs, test_outputs, models


def select_hourly_ensemble(
    validation_reference: dict[str, np.ndarray],
    test_reference: dict[str, np.ndarray],
    validation_boost: np.ndarray,
    test_boost: np.ndarray,
    active_hours: list[int],
) -> tuple[np.ndarray, np.ndarray, dict[int, dict[str, Any]]]:
    validation_lstm = (
        validation_reference["max_so_far"]
        + validation_reference["predicted_rise"]
    )
    test_lstm = (
        test_reference["max_so_far"] + test_reference["predicted_rise"]
    )
    validation_final = np.empty_like(validation_lstm)
    test_final = np.empty_like(test_lstm)
    choices: dict[int, dict[str, Any]] = {}

    for hour in active_hours:
        validation_mask = validation_reference["local_hour"] == hour
        test_mask = test_reference["local_hour"] == hour
        best = (float("inf"), 0, 1.0)
        for variant_index in range(len(VARIANTS)):
            for lstm_weight in np.linspace(0.0, 1.0, 21):
                candidate = (
                    lstm_weight * validation_lstm[validation_mask]
                    + (1.0 - lstm_weight)
                    * validation_boost[variant_index, validation_mask]
                )
                mae = float(
                    np.mean(
                        np.abs(
                            candidate
                            - validation_reference["daily_max"][
                                validation_mask
                            ]
                        )
                    )
                )
                if mae < best[0]:
                    best = (mae, variant_index, float(lstm_weight))
        mae, variant_index, lstm_weight = best
        validation_final[validation_mask] = (
            lstm_weight * validation_lstm[validation_mask]
            + (1.0 - lstm_weight)
            * validation_boost[variant_index, validation_mask]
        )
        test_final[test_mask] = (
            lstm_weight * test_lstm[test_mask]
            + (1.0 - lstm_weight)
            * test_boost[variant_index, test_mask]
        )
        choices[hour] = {
            "boost_variant": VARIANTS[variant_index][0],
            "variant_index": variant_index,
            "lstm_weight": lstm_weight,
            "boost_weight": 1.0 - lstm_weight,
            "validation_mae_c": mae,
        }
    return validation_final, test_final, choices


def per_hour_metrics(
    actual: np.ndarray,
    predicted: np.ndarray,
    hours: np.ndarray,
) -> dict[str, Any]:
    return {
        str(hour): regression_metrics(
            actual[hours == hour], predicted[hours == hour]
        )
        for hour in sorted(set(int(value) for value in hours))
    }


def run(config: ProjectConfig) -> dict[str, Any]:
    boost = config.training["boost"]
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
    validation_reference = load_lstm_predictions(
        resolve(config, boost["lstm_validation_predictions_npz"]),
        indices["validation"],
    )
    test_reference = load_lstm_predictions(
        resolve(config, boost["lstm_test_predictions_npz"]),
        indices["test"],
    )
    validation_hours = set(
        int(value) for value in validation_reference["local_hour"]
    )
    test_hours = set(int(value) for value in test_reference["local_hour"])
    if validation_hours != test_hours:
        raise ValueError(
            "validation and test splits must contain the same decision hours: "
            f"validation={sorted(validation_hours)} test={sorted(test_hours)}"
        )
    active_hours = sorted(validation_hours)
    validation_boost, test_boost, models = train_variants(
        frame,
        features,
        indices,
        validation_reference,
        test_reference,
        int(config.training["seed"]),
        active_hours,
    )
    validation_final, test_final, choices = select_hourly_ensemble(
        validation_reference,
        test_reference,
        validation_boost,
        test_boost,
        active_hours,
    )

    model_dir = resolve(config, boost["model_directory"])
    model_dir.mkdir(parents=True, exist_ok=True)
    for hour, choice in choices.items():
        model = models[(choice["variant_index"], hour)]
        model.save_model(str(model_dir / f"hour_{hour:02d}.txt"))

    validation_metrics = regression_metrics(
        validation_reference["daily_max"], validation_final
    )
    test_metrics = regression_metrics(
        test_reference["daily_max"], test_final
    )
    test_metrics["per_local_hour"] = per_hour_metrics(
        test_reference["daily_max"],
        test_final,
        test_reference["local_hour"],
    )
    output = pd.DataFrame(
        {
            "row_index": test_reference["row_index"],
            "hour_utc": frame.iloc[test_reference["row_index"]][
                "hour_utc"
            ].astype(str).to_numpy(),
            "local_hour": test_reference["local_hour"],
            "actual_daily_max_c": test_reference["daily_max"],
            "lstm_prediction_c": (
                test_reference["max_so_far"]
                + test_reference["predicted_rise"]
            ),
            "ensemble_prediction_c": test_final,
        }
    )
    predictions_path = resolve(config, boost["predictions_csv"])
    predictions_path.parent.mkdir(parents=True, exist_ok=True)
    output.to_csv(predictions_path, index=False)

    report = {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "model": "hour-specific LightGBM variants + V3 LSTM",
        "feature_count": int(features.shape[1]),
        "leakage_controls": {
            "chronological_splits": True,
            "oldest_lag_is_t_minus_23_hours": True,
            "variant_and_weight_selection_use_validation_only": True,
            "test_labels_used_for_final_evaluation_only": True,
        },
        "validation": validation_metrics,
        "test": test_metrics,
        "hourly_choices": {str(key): value for key, value in choices.items()},
        "artifacts": {
            "model_directory": str(model_dir),
            "predictions_csv": str(predictions_path),
        },
    }
    report_path = resolve(config, boost["report_json"])
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        f"validation_mae={validation_metrics['mae_c']:.4f}C "
        f"test_mae={test_metrics['mae_c']:.4f}C",
        flush=True,
    )
    return report


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Train hourly LightGBM models and blend with V3 LSTM."
    )
    parser.add_argument("--config", type=Path, required=True)
    args = parser.parse_args()
    run(load_config(args.config))


if __name__ == "__main__":
    main()
