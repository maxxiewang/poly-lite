"""Leakage-safe hourly TAF, METAR, and TAF+METAR experiments."""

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
from .dataset import boost_feature_frame, eligible_indices, load_hourly_frame, split_masks
from .train import regression_metrics
from .train_boost import convert_prediction


TAF_FEATURE_COLUMNS = [
    "taf_available",
    "selected_taf_age_minutes",
    "taf_tx_c",
    "taf_tx_lead_hours",
    "taf_target_day_tx_count",
    "taf_last_target_tx_c",
    "taf_last_target_tx_age_minutes",
    "taf_last_target_tx_is_current",
    "taf_selected_next_tx_c",
    "taf_has_precipitation",
    "taf_has_thunderstorm",
    "taf_has_fog_mist_haze",
    "taf_is_cavok",
    "taf_revision_count_before_cutoff",
    "taf_current_minus_last_c",
    "taf_status_routine",
    "taf_status_amd",
    "taf_status_cor",
]

MODEL_VARIANTS = [
    ("residual_l1_leaves7", "residual", "regression_l1", 7),
    ("residual_l1_leaves15", "residual", "regression_l1", 15),
    ("residual_huber_leaves7", "residual", "huber", 7),
    ("residual_huber_leaves15", "residual", "huber", 15),
    ("direct_l1_leaves15", "direct", "regression_l1", 15),
    ("direct_huber_leaves15", "direct", "huber", 15),
    ("direct_l2_leaves15", "direct", "regression_l2", 15),
]


def resolve(config: ProjectConfig, value: str) -> Path:
    path = Path(value)
    return path if path.is_absolute() else config.root / path


def prepare_taf_features(taf: pd.DataFrame) -> pd.DataFrame:
    features = taf.copy()
    features["taf_current_minus_last_c"] = (
        features["taf_tx_c"] - features["taf_last_target_tx_c"]
    )
    status = features["selected_taf_status"].fillna("")
    features["taf_status_routine"] = status.eq("ROUTINE").astype(int)
    features["taf_status_amd"] = status.eq("AMD").astype(int)
    features["taf_status_cor"] = status.eq("COR").astype(int)
    return features[TAF_FEATURE_COLUMNS].astype(float)


def metrics(actual: np.ndarray, predicted: np.ndarray) -> dict[str, float]:
    result = regression_metrics(actual, predicted)
    error = np.abs(predicted - actual)
    result.update(
        {
            "within_2_0c": float(np.mean(error <= 2.0)),
            "over_2_0c": int(np.sum(error > 2.0)),
            "over_3_0c": int(np.sum(error > 3.0)),
            "max_abs_error_c": float(np.max(error)),
        }
    )
    return result


def load_metar_baseline(
    config: ProjectConfig,
    frame: pd.DataFrame,
    features: pd.DataFrame,
    indices: np.ndarray,
    split_name: str,
    decision_hour: int = 12,
) -> np.ndarray:
    boost_config = config.training["boost"]
    expected = eligible_indices(
        frame,
        split_masks(frame, config)[split_name],
        config.training["decision_hours"],
        config.task["lookback_hours"],
    )
    prediction_path = resolve(
        config,
        boost_config[f"lstm_{split_name}_predictions_npz"],
    )
    # Deliberately do not load daily_max from either prediction archive.
    with np.load(prediction_path) as archive:
        reference = {
            key: archive[key]
            for key in (
                "row_index",
                "max_so_far",
                "predicted_rise",
                "local_hour",
            )
        }
    if not np.array_equal(reference["row_index"], expected):
        raise ValueError(
            f"LSTM prediction rows do not match split: {prediction_path}"
        )
    positions = np.flatnonzero(
        reference["local_hour"] == decision_hour
    )
    if not np.array_equal(reference["row_index"][positions], indices):
        raise ValueError(f"METAR baseline rows do not match {split_name}")
    report = json.loads(
        resolve(config, boost_config["report_json"]).read_text(encoding="utf-8")
    )
    choice = report["hourly_choices"][str(decision_hour)]
    model = lgb.Booster(
        model_file=str(
            resolve(config, boost_config["model_directory"])
            / f"hour_{decision_hour:02d}.txt"
        )
    )
    raw = model.predict(features.iloc[indices])
    target = (
        "remaining_rise_c"
        if choice["boost_variant"].startswith("rise_")
        else "daily_max_reported_temperature_c"
    )
    max_so_far = frame.iloc[indices]["max_temperature_so_far_c"].to_numpy()
    boost_prediction = convert_prediction(raw, target, max_so_far)
    lstm_prediction = (
        reference["max_so_far"][positions]
        + reference["predicted_rise"][positions]
    )
    return (
        float(choice["lstm_weight"]) * lstm_prediction
        + float(choice["boost_weight"]) * boost_prediction
    )


def train_candidates(
    features: pd.DataFrame,
    frame: pd.DataFrame,
    taf: pd.DataFrame,
    train_indices: np.ndarray,
    validation_indices: np.ndarray,
    seed: int,
) -> tuple[list[dict[str, Any]], list[lgb.Booster]]:
    train_max_so_far = frame.iloc[train_indices][
        "max_temperature_so_far_c"
    ].to_numpy()
    validation_max_so_far = frame.iloc[validation_indices][
        "max_temperature_so_far_c"
    ].to_numpy()
    train_actual = frame.iloc[train_indices][
        "daily_max_reported_temperature_c"
    ].to_numpy()
    validation_actual = frame.iloc[validation_indices][
        "daily_max_reported_temperature_c"
    ].to_numpy()
    train_taf = (
        taf.iloc[train_indices]["taf_last_target_tx_c"]
        .fillna(pd.Series(train_max_so_far, index=train_indices))
        .to_numpy()
    )
    validation_taf = (
        taf.iloc[validation_indices]["taf_last_target_tx_c"]
        .fillna(pd.Series(validation_max_so_far, index=validation_indices))
        .to_numpy()
    )
    candidates: list[dict[str, Any]] = []
    models: list[lgb.Booster] = []
    for name, target_kind, objective, leaves in MODEL_VARIANTS:
        train_target = (
            train_actual - train_taf
            if target_kind == "residual"
            else train_actual
        )
        validation_target = (
            validation_actual - validation_taf
            if target_kind == "residual"
            else validation_actual
        )
        params = {
            "objective": objective,
            "metric": "l1",
            "learning_rate": 0.02,
            "num_leaves": leaves,
            "min_data_in_leaf": 35,
            "feature_fraction": 0.85,
            "bagging_fraction": 0.9,
            "bagging_freq": 1,
            "lambda_l1": 0.2,
            "lambda_l2": 2.0,
            "verbosity": -1,
            "seed": seed,
            "num_threads": 4,
        }
        train_data = lgb.Dataset(
            features.iloc[train_indices], label=train_target
        )
        validation_data = lgb.Dataset(
            features.iloc[validation_indices],
            label=validation_target,
            reference=train_data,
        )
        model = lgb.train(
            params,
            train_data,
            num_boost_round=2000,
            valid_sets=[validation_data],
            callbacks=[lgb.early_stopping(100, verbose=False)],
        )
        raw = model.predict(
            features.iloc[validation_indices],
            num_iteration=model.best_iteration,
        )
        prediction = validation_taf + raw if target_kind == "residual" else raw
        prediction = np.maximum(prediction, validation_max_so_far)
        candidates.append(
            {
                "name": name,
                "target_kind": target_kind,
                "objective": objective,
                "num_leaves": leaves,
                "best_iteration": model.best_iteration,
                "validation_prediction": prediction,
            }
        )
        models.append(model)
        print(
            f"{name}: validation_mae="
            f"{np.mean(np.abs(prediction - validation_actual)):.4f}C",
            flush=True,
        )
    return candidates, models


def select_fusion(
    validation_actual: np.ndarray,
    validation_metar: np.ndarray,
    validation_taf: np.ndarray,
    candidates: list[dict[str, Any]],
    require_learned_taf: bool = False,
) -> dict[str, Any]:
    choices: list[dict[str, Any]] = []
    if not require_learned_taf:
        for metar_weight in np.linspace(0.0, 1.0, 21):
            prediction = (
                metar_weight * validation_metar
                + (1.0 - metar_weight) * validation_taf
            )
            choices.append(
                {
                    "kind": "simple_taf_metar_blend",
                    "candidate_index": None,
                    "metar_weight": float(metar_weight),
                    "model_weight": 0.0,
                    "taf_weight": float(1.0 - metar_weight),
                    "validation_mae_c": float(
                        np.mean(np.abs(prediction - validation_actual))
                    ),
                }
            )
    for index, candidate in enumerate(candidates):
        model_prediction = candidate["validation_prediction"]
        for model_weight in np.linspace(0.5, 1.0, 11):
            prediction = (
                model_weight * model_prediction
                + (1.0 - model_weight) * validation_metar
            )
            choices.append(
                {
                    "kind": "learned_model_metar_blend",
                    "candidate_index": index,
                    "candidate_name": candidate["name"],
                    "metar_weight": float(1.0 - model_weight),
                    "model_weight": float(model_weight),
                    "taf_weight": 0.0,
                    "validation_mae_c": float(
                        np.mean(np.abs(prediction - validation_actual))
                    ),
                }
            )
    if not choices:
        raise ValueError("no eligible fusion candidates")
    return min(choices, key=lambda value: value["validation_mae_c"])


def run(
    config: ProjectConfig,
    artifact_prefix: str | None = None,
    decision_hour: int = 12,
    taf_daily_path: Path | None = None,
    output_root: Path | None = None,
    require_learned_taf: bool = False,
) -> dict[str, Any]:
    if decision_hour < 0 or decision_hour > 23:
        raise ValueError("decision_hour must be between 0 and 23")
    prefix = artifact_prefix or config.station.icao.lower()
    frame = load_hourly_frame(config.data.processed_csv)
    metar_features = boost_feature_frame(frame)
    taf_daily = pd.read_csv(
        taf_daily_path or config.data.taf_daily_12h_csv
    )
    taf_by_date = taf_daily.set_index("local_date")
    if not set(frame["local_date"].astype(str)).issubset(set(taf_by_date.index)):
        raise ValueError("TAF daily table does not cover the hourly frame")
    aligned_taf = taf_by_date.loc[frame["local_date"].astype(str)].reset_index(
        drop=True
    )
    taf_features = prepare_taf_features(aligned_taf)
    combined_features = pd.concat(
        [metar_features.reset_index(drop=True), taf_features], axis=1
    )
    masks = split_masks(frame, config)
    split_indices = {
        name: eligible_indices(
            frame,
            mask,
            [decision_hour],
            config.task["lookback_hours"],
        )
        for name, mask in masks.items()
    }
    train_indices = split_indices["train"]
    validation_indices = split_indices["validation"]
    test_indices = split_indices["test"]
    validation_metar = load_metar_baseline(
        config,
        frame,
        metar_features,
        validation_indices,
        "validation",
        decision_hour,
    )
    test_metar = load_metar_baseline(
        config,
        frame,
        metar_features,
        test_indices,
        "test",
        decision_hour,
    )
    validation_actual = frame.iloc[validation_indices][
        "daily_max_reported_temperature_c"
    ].to_numpy()
    validation_max_so_far = frame.iloc[validation_indices][
        "max_temperature_so_far_c"
    ].to_numpy()
    validation_taf_raw = (
        aligned_taf.iloc[validation_indices]["taf_last_target_tx_c"]
        .fillna(
            pd.Series(
                validation_max_so_far,
                index=validation_indices,
            )
        )
        .to_numpy()
    )
    validation_taf = np.maximum(validation_taf_raw, validation_max_so_far)

    candidates, models = train_candidates(
        combined_features,
        frame,
        aligned_taf,
        train_indices,
        validation_indices,
        int(config.training["seed"]),
    )
    selected = select_fusion(
        validation_actual,
        validation_metar,
        validation_taf,
        candidates,
        require_learned_taf=require_learned_taf,
    )

    # The selection is now frozen. Test labels are accessed only below.
    test_actual = frame.iloc[test_indices][
        "daily_max_reported_temperature_c"
    ].to_numpy()
    test_max_so_far = frame.iloc[test_indices][
        "max_temperature_so_far_c"
    ].to_numpy()
    test_taf_raw = (
        aligned_taf.iloc[test_indices]["taf_last_target_tx_c"]
        .fillna(
            pd.Series(
                test_max_so_far,
                index=test_indices,
            )
        )
        .to_numpy()
    )
    test_taf = np.maximum(test_taf_raw, test_max_so_far)
    if selected["kind"] == "simple_taf_metar_blend":
        validation_fusion = (
            selected["metar_weight"] * validation_metar
            + selected["taf_weight"] * validation_taf
        )
        test_fusion = (
            selected["metar_weight"] * test_metar
            + selected["taf_weight"] * test_taf
        )
        selected_model = None
    else:
        candidate_index = int(selected["candidate_index"])
        candidate = candidates[candidate_index]
        selected_model = models[candidate_index]
        validation_model = candidate["validation_prediction"]
        test_raw = selected_model.predict(
            combined_features.iloc[test_indices],
            num_iteration=selected_model.best_iteration,
        )
        test_model = (
            test_taf_raw + test_raw
            if candidate["target_kind"] == "residual"
            else test_raw
        )
        test_model = np.maximum(test_model, test_max_so_far)
        validation_fusion = (
            selected["model_weight"] * validation_model
            + selected["metar_weight"] * validation_metar
        )
        test_fusion = (
            selected["model_weight"] * test_model
            + selected["metar_weight"] * test_metar
        )

    configured_report = Path(config.training["report_json"])
    configured_checkpoint = Path(config.training["checkpoint"])
    if not configured_report.is_absolute():
        configured_report = config.root / configured_report
    if not configured_checkpoint.is_absolute():
        configured_checkpoint = config.root / configured_checkpoint
    output_dir = (
        output_root / "reports" if output_root else configured_report.parent
    )
    model_dir = (
        output_root / "checkpoints"
        if output_root
        else configured_checkpoint.parent
    )
    output_dir.mkdir(parents=True, exist_ok=True)
    model_dir.mkdir(parents=True, exist_ok=True)
    hour_suffix = "" if decision_hour == 12 else f"_{decision_hour:02d}h"
    model_path = (
        model_dir / f"{prefix}_taf_fusion_{decision_hour:02d}h_v1.txt"
    )
    predictions_path = (
        output_dir
        / f"{prefix}_taf_three_way_predictions{hour_suffix}_v1.csv"
    )
    report_path = (
        output_dir
        / f"{prefix}_taf_three_way_report{hour_suffix}_v1.json"
    )
    if selected_model is not None:
        selected_model.save_model(str(model_path))
    predictions = pd.DataFrame(
        {
            "local_date": frame.iloc[test_indices]["local_date"].astype(str),
            "actual_daily_max_c": test_actual,
            "max_so_far_c": test_max_so_far,
            "taf_raw_tx_c": test_taf_raw,
            "taf_operational_prediction_c": test_taf,
            "metar_prediction_c": test_metar,
            "fusion_prediction_c": test_fusion,
        }
    )
    predictions.to_csv(predictions_path, index=False)
    report = {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "station": config.station.icao,
        "decision_time": (
            f"{decision_hour:02d}:00 {config.station.timezone}"
        ),
        "splits": {
            "train": (
                f"{config.training['train_start_date']}.."
                f"{config.training['train_end_date']}"
            ),
            "validation": (
                f"{config.training['validation_start_date']}.."
                f"{config.training['validation_end_date']}"
            ),
            "test": (
                f"{config.training['test_start_date']}.."
                f"{config.training['test_end_date']}"
            ),
        },
        "counts": {
            "train": int(len(train_indices)),
            "validation": int(len(validation_indices)),
            "test": int(len(test_indices)),
        },
        "leakage_controls": {
            "taf_issue_at_or_before_decision": True,
            "metar_features_end_at_decision": True,
            "training_fit_uses_train_only": True,
            "early_stopping_and_candidate_selection_use_validation_only": True,
            "fusion_choice_frozen_before_test_labels_are_accessed": True,
            "missing_taf_tx_fallback_is_causal_max_so_far": True,
            "production_primary_requires_learned_taf": require_learned_taf,
        },
        "feature_count": int(combined_features.shape[1]),
        "taf_feature_columns": TAF_FEATURE_COLUMNS,
        "validation": {
            "taf_direct": metrics(validation_actual, validation_taf),
            "metar_v3_lightgbm": metrics(
                validation_actual, validation_metar
            ),
            "fusion": metrics(validation_actual, validation_fusion),
        },
        "selected_fusion": selected,
        "test": {
            "taf_direct": metrics(test_actual, test_taf),
            "metar_v3_lightgbm": metrics(test_actual, test_metar),
            "fusion": metrics(test_actual, test_fusion),
        },
        "artifacts": {
            "predictions_csv": str(predictions_path),
            "model": (
                str(model_path)
                if selected_model is not None
                else None
            ),
        },
    }
    report_path.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        "test MAE: "
        f"TAF={report['test']['taf_direct']['mae_c']:.4f}C "
        f"METAR={report['test']['metar_v3_lightgbm']['mae_c']:.4f}C "
        f"fusion={report['test']['fusion']['mae_c']:.4f}C",
        flush=True,
    )
    return report


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--decision-hour", type=int, default=12)
    parser.add_argument("--taf-daily", type=Path)
    parser.add_argument("--artifact-prefix")
    parser.add_argument("--output-root", type=Path)
    parser.add_argument(
        "--require-learned-taf",
        action="store_true",
        help="Only allow learned candidates that consume TAF and METAR features.",
    )
    args = parser.parse_args()
    run(
        load_config(args.config),
        artifact_prefix=args.artifact_prefix,
        decision_hour=args.decision_hour,
        taf_daily_path=(
            args.taf_daily.resolve() if args.taf_daily else None
        ),
        output_root=(
            args.output_root.resolve() if args.output_root else None
        ),
        require_learned_taf=args.require_learned_taf,
    )


if __name__ == "__main__":
    main()
