"""Physical-feature ablations for compact TAF+METAR Tmax correction."""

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
from .train_compact import (
    BOOST_ROUNDS,
    OUTER_VALIDATION_YEARS,
    build_experiment_frame,
    fit_predict,
    model_params,
)


CORE8 = [
    "taf_last_target_tx_c",
    "max_temperature_so_far_c",
    "temperature_c",
    "temperature_change_3h_c",
    "temperature_change_23h_c",
    "temperature_range_6h_c",
    "temperature_change_12h_c",
    "temperature_range_12h_c",
]

FEATURE_SETS = {
    "core8": CORE8,
    "moisture11": CORE8
    + [
        "dewpoint_depression_c",
        "relative_humidity_pct",
        "dewpoint_change_6h_c",
    ],
    "pressure10": CORE8
    + ["qnh_change_3h_hpa", "qnh_change_6h_hpa"],
    "cloud11": CORE8
    + ["cloud_cover_oktas", "ceiling_ft", "visibility_m"],
    "precip11": CORE8
    + [
        "precipitation_hours_6h",
        "taf_has_precipitation",
        "taf_has_thunderstorm",
    ],
    "wind11": CORE8
    + ["wind_speed_mps", "wind_direction_sin", "wind_direction_cos"],
    "physical14": CORE8
    + [
        "dewpoint_depression_c",
        "relative_humidity_pct",
        "qnh_change_6h_hpa",
        "cloud_cover_oktas",
        "precipitation_hours_6h",
        "wind_speed_mps",
    ],
    "physical17": CORE8
    + [
        "dewpoint_depression_c",
        "relative_humidity_pct",
        "qnh_change_6h_hpa",
        "cloud_cover_oktas",
        "precipitation_hours_6h",
        "wind_speed_mps",
        "ceiling_ft",
        "taf_has_precipitation",
        "wind_direction_cos",
    ],
    "physical20": CORE8
    + [
        "dewpoint_depression_c",
        "relative_humidity_pct",
        "qnh_change_6h_hpa",
        "cloud_cover_oktas",
        "precipitation_hours_6h",
        "wind_speed_mps",
        "ceiling_ft",
        "taf_has_precipitation",
        "wind_direction_cos",
        "dewpoint_change_6h_c",
        "qnh_change_3h_hpa",
        "visibility_m",
    ],
}


def add_physical_features(features: pd.DataFrame) -> pd.DataFrame:
    result = features.copy()
    result["dewpoint_depression_c"] = (
        result["temperature_c"] - result["dewpoint_c"]
    )
    return result


def regime_frame(features: pd.DataFrame) -> pd.DataFrame:
    regimes = pd.DataFrame(index=features.index)
    regimes["all"] = True
    regimes["observed_precip_6h"] = features["precipitation_hours_6h"] > 0
    regimes["taf_precip"] = features["taf_has_precipitation"] > 0
    regimes["taf_thunderstorm"] = features["taf_has_thunderstorm"] > 0
    regimes["humid"] = features["relative_humidity_pct"] >= 80
    regimes["low_cloud"] = features["ceiling_ft"].between(0, 2000)
    regimes["falling_pressure"] = features["qnh_change_6h_hpa"] <= -2
    regimes["windy"] = features["wind_speed_mps"] >= 6
    regimes["complex_weather"] = regimes[
        [
            "observed_precip_6h",
            "taf_precip",
            "taf_thunderstorm",
            "humid",
            "low_cloud",
            "falling_pressure",
            "windy",
        ]
    ].any(axis=1)
    regimes["clear_dry"] = (
        ~regimes["observed_precip_6h"]
        & ~regimes["taf_precip"]
        & (features["relative_humidity_pct"] < 70)
        & (features["cloud_cover_oktas"].fillna(0) <= 2)
    )
    return regimes


def error_metrics(actual: np.ndarray, predicted: np.ndarray) -> dict[str, Any]:
    error = predicted - actual
    absolute = np.abs(error)
    return {
        "count": int(len(actual)),
        "mae_c": float(absolute.mean()),
        "rmse_c": float(np.sqrt(np.mean(error**2))),
        "bias_c": float(error.mean()),
        "p95_abs_error_c": float(np.quantile(absolute, 0.95)),
        "over_2_0c": int((absolute > 2.0).sum()),
        "over_3_0c": int((absolute > 3.0).sum()),
        "max_abs_error_c": float(absolute.max()),
    }


def summarize_predictions(
    predictions: pd.DataFrame,
    regimes: pd.DataFrame,
    daily_dates: pd.Series,
) -> dict[str, dict[str, Any]]:
    date_to_index = {
        str(value): index for index, value in enumerate(daily_dates)
    }
    summary: dict[str, dict[str, Any]] = {}
    for name, group in predictions.groupby("feature_set"):
        group = group.sort_values("local_date")
        actual = group["actual_daily_max_c"].to_numpy()
        predicted = group["prediction_c"].to_numpy()
        indices = np.asarray(
            [date_to_index[value] for value in group["local_date"]]
        )
        regime_metrics: dict[str, Any] = {}
        for regime in regimes.columns:
            mask = regimes.iloc[indices][regime].to_numpy(dtype=bool)
            if mask.sum() < 10:
                continue
            regime_metrics[regime] = error_metrics(
                actual[mask], predicted[mask]
            )
        yearly = {
            str(year): error_metrics(
                part["actual_daily_max_c"].to_numpy(),
                part["prediction_c"].to_numpy(),
            )
            for year, part in group.groupby("validation_year")
        }
        summary[name] = {
            "feature_count": len(FEATURE_SETS[name]),
            "features": FEATURE_SETS[name],
            "overall": error_metrics(actual, predicted),
            "yearly": yearly,
            "regimes": regime_metrics,
        }
    return summary


def select_recommended(summary: dict[str, dict[str, Any]]) -> str:
    best_mae = min(value["overall"]["mae_c"] for value in summary.values())
    eligible = {
        name: value
        for name, value in summary.items()
        if value["overall"]["mae_c"] <= best_mae + 0.01
    }
    return min(
        eligible,
        key=lambda name: (
            eligible[name]["overall"]["over_2_0c"],
            eligible[name]["regimes"]["complex_weather"]["mae_c"],
            eligible[name]["overall"]["p95_abs_error_c"],
            eligible[name]["feature_count"],
            eligible[name]["overall"]["mae_c"],
        ),
    )


def run(config: ProjectConfig) -> dict[str, Any]:
    daily, raw_features = build_experiment_frame(config)
    features = add_physical_features(raw_features)
    missing = {
        column
        for columns in FEATURE_SETS.values()
        for column in columns
        if column not in features.columns
    }
    if missing:
        raise ValueError(f"Physical feature columns missing: {sorted(missing)}")
    actual = daily["daily_max_reported_temperature_c"].astype(float)
    taf_anchor = features["taf_last_target_tx_c"].astype(float)
    max_so_far = daily["max_temperature_so_far_c"].astype(float)
    residual = actual - taf_anchor
    years = pd.to_datetime(daily["local_date"]).dt.year
    predictions: list[pd.DataFrame] = []

    for validation_year in OUTER_VALIDATION_YEARS:
        train_rows = np.flatnonzero(years < validation_year)
        validation_rows = np.flatnonzero(years == validation_year)
        for name, columns in FEATURE_SETS.items():
            prediction, _ = fit_predict(
                features,
                residual,
                taf_anchor,
                max_so_far,
                train_rows,
                validation_rows,
                columns,
                int(config.training["seed"]) + validation_year,
            )
            actual_validation = actual.iloc[validation_rows].to_numpy()
            predictions.append(
                pd.DataFrame(
                    {
                        "local_date": daily.iloc[validation_rows][
                            "local_date"
                        ].astype(str),
                        "validation_year": validation_year,
                        "feature_set": name,
                        "actual_daily_max_c": actual_validation,
                        "prediction_c": prediction,
                    }
                )
            )
            print(
                f"year={validation_year} {name} "
                f"mae={np.mean(np.abs(prediction - actual_validation)):.4f}C",
                flush=True,
            )

    prediction_frame = pd.concat(predictions, ignore_index=True)
    regimes = regime_frame(features)
    summary = summarize_predictions(
        prediction_frame, regimes, daily["local_date"].astype(str)
    )
    recommended_name = select_recommended(summary)
    recommended = summary[recommended_name]

    final_train_rows = np.flatnonzero(years <= 2023)
    final_model = lgb.train(
        model_params(int(config.training["seed"])),
        lgb.Dataset(
            features.iloc[final_train_rows][recommended["features"]],
            label=residual.iloc[final_train_rows],
        ),
        num_boost_round=BOOST_ROUNDS,
    )
    configured_report = Path(config.training["report_json"])
    configured_checkpoint = Path(config.training["checkpoint"])
    if not configured_report.is_absolute():
        configured_report = config.root / configured_report
    if not configured_checkpoint.is_absolute():
        configured_checkpoint = config.root / configured_checkpoint
    report_dir = configured_report.parent
    checkpoint_dir = configured_checkpoint.parent
    report_dir.mkdir(parents=True, exist_ok=True)
    checkpoint_dir.mkdir(parents=True, exist_ok=True)
    prefix = config.station.icao.lower()
    model_path = checkpoint_dir / f"{prefix}_taf_physical_v1.txt"
    final_model.save_model(str(model_path))
    prediction_path = (
        report_dir / f"{prefix}_taf_physical_rolling_predictions_v1.csv"
    )
    prediction_frame.to_csv(prediction_path, index=False)
    report = {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "objective": "actual daily Tmax minus causal TAF target-day TX",
        "rolling_validation_years": list(OUTER_VALIDATION_YEARS),
        "selection_rule": (
            "Among sets within 0.01C of best pooled MAE, minimize errors over "
            "2C, then complex-weather MAE, pooled 95th-percentile absolute "
            "error, and feature count."
        ),
        "leakage_controls": {
            "all_feature_sets_are_predeclared": True,
            "each_fold_trains_only_on_prior_years": True,
            "regimes_use_only_information_available_at_decision_time": True,
            "2025_labels_not_used": True,
        },
        "summary": summary,
        "recommended": {
            "name": recommended_name,
            **recommended,
        },
        "taf_weather_note": (
            "TAF precipitation/thunderstorm flags currently describe the "
            "selected TAF as a whole; they are known at cutoff but are not "
            "yet time-segmented to the remaining target day."
        ),
        "artifacts": {
            "model": str(model_path),
            "predictions_csv": str(prediction_path),
        },
    }
    report_path = report_dir / f"{prefix}_taf_physical_report_v1.json"
    report_path.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        f"recommended={recommended_name} "
        f"mae={recommended['overall']['mae_c']:.4f}C "
        f"p95={recommended['overall']['p95_abs_error_c']:.4f}C",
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
