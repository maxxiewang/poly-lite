"""Compare per-hour and unified seasonal fusion designs without test leakage."""

from __future__ import annotations

import argparse
import json
import math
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
from .train_taf_fusion import (
    MODEL_VARIANTS,
    metrics,
    prepare_taf_features,
)


HOURS = tuple(range(8, 16))
SEASONAL_CLOCK_COLUMNS = ["day_of_year_sin", "day_of_year_cos"]


def taf_path(config: ProjectConfig, hour: int) -> Path:
    if hour == 12:
        return config.data.taf_daily_12h_csv
    prefix = config.station.icao.lower()
    return (
        config.root
        / "data"
        / "processed"
        / f"{prefix}_taf_{hour}h_daily_2016_2025.csv"
    )


def artifact_suffix(hour: int) -> str:
    return "" if hour == 12 else f"_{hour:02d}h"


def add_hour_features(features: pd.DataFrame, hour: int) -> pd.DataFrame:
    output = features.copy()
    for value in HOURS:
        output[f"decision_hour_{value:02d}"] = int(value == hour)
    return output


def add_season_features(
    features: pd.DataFrame, dates: pd.Series
) -> pd.DataFrame:
    output = features.copy()
    timestamps = pd.to_datetime(dates)
    months = timestamps.dt.month
    angle = 2.0 * math.pi * (months - 1) / 12.0
    output["month_sin"] = np.sin(angle)
    output["month_cos"] = np.cos(angle)
    for month in range(1, 13):
        output[f"month_{month:02d}"] = (months == month).astype(int)
    season = ((months % 12) // 3).astype(int)
    for value in range(4):
        output[f"season_{value}"] = (season == value).astype(int)
    return output


def build_stacked_data(config: ProjectConfig) -> dict[str, Any]:
    frame = load_hourly_frame(config.data.processed_csv)
    metar_features = boost_feature_frame(frame)
    masks = split_masks(frame, config)
    feature_parts: dict[str, list[pd.DataFrame]] = {
        name: [] for name in masks
    }
    metadata_parts: dict[str, list[pd.DataFrame]] = {
        name: [] for name in masks
    }
    for hour in HOURS:
        daily = pd.read_csv(taf_path(config, hour))
        by_date = daily.set_index("local_date")
        aligned = by_date.loc[
            frame["local_date"].astype(str)
        ].reset_index(drop=True)
        taf_features = prepare_taf_features(aligned)
        combined = pd.concat(
            [metar_features.reset_index(drop=True), taf_features], axis=1
        )
        combined = add_hour_features(combined, hour)
        for split_name, split_mask in masks.items():
            indices = eligible_indices(
                frame,
                split_mask,
                [hour],
                config.task["lookback_hours"],
            )
            selected = combined.iloc[indices].reset_index(drop=True)
            feature_parts[split_name].append(selected)
            max_so_far = frame.iloc[indices][
                "max_temperature_so_far_c"
            ].to_numpy(dtype=float)
            raw_taf = aligned.iloc[indices][
                "taf_last_target_tx_c"
            ].to_numpy(dtype=float)
            operational_taf = np.where(
                np.isnan(raw_taf), max_so_far, raw_taf
            )
            metadata_parts[split_name].append(
                pd.DataFrame(
                    {
                        "local_date": frame.iloc[indices]["local_date"]
                        .astype(str)
                        .to_numpy(),
                        "month": pd.to_datetime(
                            frame.iloc[indices]["local_date"]
                        ).dt.month.to_numpy(),
                        "decision_hour": hour,
                        "actual": frame.iloc[indices][
                            "daily_max_reported_temperature_c"
                        ].to_numpy(dtype=float),
                        "max_so_far": max_so_far,
                        "taf": operational_taf,
                    }
                )
            )
    features = {
        name: pd.concat(parts, ignore_index=True)
        for name, parts in feature_parts.items()
    }
    metadata = {
        name: pd.concat(parts, ignore_index=True)
        for name, parts in metadata_parts.items()
    }
    return {
        "features": features,
        "metadata": metadata,
    }


def train_unified(
    features: dict[str, pd.DataFrame],
    metadata: dict[str, pd.DataFrame],
    seed: int,
) -> dict[str, Any]:
    train_actual = metadata["train"]["actual"].to_numpy()
    validation_actual = metadata["validation"]["actual"].to_numpy()
    test_actual = metadata["test"]["actual"].to_numpy()
    train_taf = metadata["train"]["taf"].to_numpy()
    validation_taf = metadata["validation"]["taf"].to_numpy()
    test_taf = metadata["test"]["taf"].to_numpy()
    validation_max = metadata["validation"]["max_so_far"].to_numpy()
    test_max = metadata["test"]["max_so_far"].to_numpy()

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
            "min_data_in_leaf": 80,
            "feature_fraction": 0.85,
            "bagging_fraction": 0.9,
            "bagging_freq": 1,
            "lambda_l1": 0.2,
            "lambda_l2": 2.0,
            "verbosity": -1,
            "seed": seed,
            "num_threads": 4,
        }
        train_data = lgb.Dataset(features["train"], label=train_target)
        validation_data = lgb.Dataset(
            features["validation"],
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
        validation_raw = model.predict(
            features["validation"], num_iteration=model.best_iteration
        )
        validation_prediction = (
            validation_taf + validation_raw
            if target_kind == "residual"
            else validation_raw
        )
        validation_prediction = np.maximum(
            validation_prediction, validation_max
        )
        candidates.append(
            {
                "name": name,
                "target_kind": target_kind,
                "objective": objective,
                "num_leaves": leaves,
                "best_iteration": model.best_iteration,
                "validation_prediction": validation_prediction,
            }
        )
        models.append(model)

    selected_index = min(
        range(len(candidates)),
        key=lambda index: float(
            np.mean(
                np.abs(
                    candidates[index]["validation_prediction"]
                    - validation_actual
                )
            )
        ),
    )
    candidate = candidates[selected_index]
    selected_model = models[selected_index]
    validation_prediction = candidate["validation_prediction"]
    test_raw = selected_model.predict(
        features["test"], num_iteration=selected_model.best_iteration
    )
    test_prediction = (
        test_taf + test_raw
        if candidate["target_kind"] == "residual"
        else test_raw
    )
    test_prediction = np.maximum(test_prediction, test_max)
    selection = {
        "kind": "unified_candidate",
        "candidate_index": selected_index,
        "candidate_name": candidate["name"],
        "target_kind": candidate["target_kind"],
        "validation_mae_c": float(
            np.mean(np.abs(validation_prediction - validation_actual))
        ),
    }
    return {
        "selection": selection,
        "model": selected_model,
        "validation_prediction": validation_prediction,
        "test_prediction": test_prediction,
        "validation_metrics": metrics(
            validation_actual, validation_prediction
        ),
        "test_metrics": metrics(test_actual, test_prediction),
    }


def load_scheme_a(config: ProjectConfig) -> dict[str, Any]:
    validation_mae = []
    test_parts = []
    for hour in HOURS:
        suffix = artifact_suffix(hour)
        report = json.loads(
            (
                config.root
                / "artifacts"
                / "reports"
                / f"{config.station.icao.lower()}_taf_three_way_report{suffix}_v1.json"
            ).read_text(encoding="utf-8")
        )
        validation_mae.append(report["validation"]["fusion"]["mae_c"])
        prediction_path = (
            config.root
            / "artifacts"
            / "reports"
            / f"{config.station.icao.lower()}_taf_three_way_predictions{suffix}_v1.csv"
        )
        frame = pd.read_csv(prediction_path)
        frame["decision_hour"] = hour
        frame["month"] = pd.to_datetime(frame["local_date"]).dt.month
        test_parts.append(frame)
    test = pd.concat(test_parts, ignore_index=True)
    return {
        "validation_mae_c": float(np.mean(validation_mae)),
        "test_frame": test,
        "test_prediction": test["fusion_prediction_c"].to_numpy(),
        "test_actual": test["actual_daily_max_c"].to_numpy(),
        "test_metrics": metrics(
            test["actual_daily_max_c"].to_numpy(),
            test["fusion_prediction_c"].to_numpy(),
        ),
    }


def grouped_metrics(
    metadata: pd.DataFrame,
    actual: np.ndarray,
    predicted: np.ndarray,
    key: str,
) -> dict[str, Any]:
    output = {}
    for value in sorted(metadata[key].unique()):
        mask = metadata[key].to_numpy() == value
        output[str(int(value))] = metrics(actual[mask], predicted[mask])
    return output


def run(config: ProjectConfig) -> dict[str, Any]:
    data = build_stacked_data(config)
    full = data["features"]
    metadata = data["metadata"]
    scheme_a = load_scheme_a(config)

    scheme_b_features = {
        name: values.drop(
            columns=SEASONAL_CLOCK_COLUMNS, errors="ignore"
        )
        for name, values in full.items()
    }
    scheme_c_features = {
        name: add_season_features(
            values,
            metadata[name]["local_date"],
        )
        for name, values in full.items()
    }
    seed = int(config.training["seed"])
    print("training scheme B: unified hour-aware model", flush=True)
    scheme_b = train_unified(
        scheme_b_features, metadata, seed
    )
    print("training scheme C: unified seasonal model", flush=True)
    scheme_c = train_unified(
        scheme_c_features, metadata, seed
    )

    validation_actual = metadata["validation"]["actual"].to_numpy()
    test_actual = metadata["test"]["actual"].to_numpy()
    validation_month = metadata["validation"]["month"].to_numpy()
    test_month = metadata["test"]["month"].to_numpy()
    month_corrections = {
        int(month): float(
            np.mean(
                validation_actual[validation_month == month]
                - scheme_c["validation_prediction"][validation_month == month]
            )
        )
        for month in range(1, 13)
    }
    validation_d = scheme_c["validation_prediction"] + np.array(
        [month_corrections[int(month)] for month in validation_month]
    )
    test_d = scheme_c["test_prediction"] + np.array(
        [month_corrections[int(month)] for month in test_month]
    )
    validation_d = np.maximum(
        validation_d, metadata["validation"]["max_so_far"].to_numpy()
    )
    test_d = np.maximum(
        test_d, metadata["test"]["max_so_far"].to_numpy()
    )

    test_metadata = metadata["test"]
    schemes = {
        "A_per_hour_fusion": {
            "validation": {"mae_c": scheme_a["validation_mae_c"]},
            "test": scheme_a["test_metrics"],
            "test_prediction": scheme_a["test_prediction"],
        },
        "B_unified_hour": {
            "feature_count": scheme_b_features["train"].shape[1],
            "selection": scheme_b["selection"],
            "validation": scheme_b["validation_metrics"],
            "test": scheme_b["test_metrics"],
            "test_prediction": scheme_b["test_prediction"],
        },
        "C_unified_season": {
            "feature_count": scheme_c_features["train"].shape[1],
            "selection": scheme_c["selection"],
            "validation": scheme_c["validation_metrics"],
            "test": scheme_c["test_metrics"],
            "test_prediction": scheme_c["test_prediction"],
        },
        "D_seasonal_calibration": {
            "base": "C_unified_season",
            "month_corrections_fit_on": "2024 validation only",
            "month_corrections_c": month_corrections,
            "validation_calibration_fit": metrics(
                validation_actual, validation_d
            ),
            "test": metrics(test_actual, test_d),
            "test_prediction": test_d,
        },
    }

    prediction_output = test_metadata.copy()
    for name, result in schemes.items():
        prediction_output[name] = result.pop("test_prediction")
        result["test_by_hour"] = grouped_metrics(
            test_metadata,
            test_actual,
            prediction_output[name].to_numpy(),
            "decision_hour",
        )
        result["test_by_month"] = grouped_metrics(
            test_metadata,
            test_actual,
            prediction_output[name].to_numpy(),
            "month",
        )

    configured_report = Path(config.training["report_json"])
    configured_checkpoint = Path(config.training["checkpoint"])
    if not configured_report.is_absolute():
        configured_report = config.root / configured_report
    if not configured_checkpoint.is_absolute():
        configured_checkpoint = config.root / configured_checkpoint
    report_dir = configured_report.parent
    model_dir = configured_checkpoint.parent
    report_dir.mkdir(parents=True, exist_ok=True)
    model_dir.mkdir(parents=True, exist_ok=True)
    prefix = config.station.icao.lower()
    for label, result in (("b", scheme_b), ("c", scheme_c)):
        if result["model"] is not None:
            result["model"].save_model(
                str(
                    model_dir
                    / f"{prefix}_unified_scheme_{label}_v1.txt"
                )
            )
    prediction_path = (
        report_dir / f"{prefix}_unified_season_predictions_v1.csv"
    )
    prediction_output.to_csv(prediction_path, index=False)
    report = {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "station": config.station.icao,
        "hours": list(HOURS),
        "splits": {
            "train": "2016-01-02..2023-12-31",
            "validation": "2024-01-01..2024-12-31",
            "test": "2025-01-01..2025-12-31",
        },
        "counts": {
            name: int(len(values)) for name, values in metadata.items()
        },
        "leakage_controls": {
            "chronological_disjoint_splits": True,
            "B_and_C_fit_train_only": True,
            "candidate_and_blend_selection_validation_only": True,
            "D_month_corrections_fit_validation_only": True,
            "test_labels_evaluation_only": True,
        },
        "schemes": schemes,
        "artifacts": {"predictions_csv": str(prediction_path)},
    }
    report_path = report_dir / f"{prefix}_unified_season_report_v1.json"
    report_path.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        " | ".join(
            f"{name}={value['test']['mae_c']:.4f}C"
            for name, value in schemes.items()
        ),
        flush=True,
    )
    return report


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    args = parser.parse_args()
    run(load_config(args.config))


if __name__ == "__main__":
    main()
