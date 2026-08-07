"""Leakage-safe feature preparation and PyTorch datasets."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

import numpy as np
import pandas as pd
import torch
from torch.utils.data import Dataset

from .config import ProjectConfig


FEATURE_COLUMNS = [
    "temperature_c",
    "temperature_missing",
    "temperature_hour_min_c",
    "temperature_hour_max_c",
    "temperature_hour_mean_c",
    "dewpoint_c",
    "dewpoint_missing",
    "relative_humidity_pct",
    "relative_humidity_missing",
    "wind_direction_sin",
    "wind_direction_cos",
    "wind_direction_missing",
    "wind_speed_mps",
    "wind_gust_mps",
    "wind_gust_reported",
    "visibility_m",
    "visibility_missing",
    "qnh_hpa",
    "qnh_missing",
    "cloud_cover_oktas",
    "cloud_cover_missing",
    "ceiling_ft",
    "ceiling_reported",
    "has_precipitation",
    "has_thunderstorm",
    "has_fog_mist_haze",
    "has_snow",
    "has_dust_sand",
    "is_cavok",
    "reports_last_hour",
    "off_schedule_reports_last_hour",
    "source_is_iem_special",
    "source_is_off_schedule_candidate",
    "report_age_minutes",
    "source_report_fresh",
    "local_hour_sin",
    "local_hour_cos",
    "day_of_year_sin",
    "day_of_year_cos",
    "hours_remaining_in_local_day",
    "max_temperature_so_far_c",
]

CONTEXT_COLUMNS = [
    "temperature_change_1h_c",
    "temperature_change_3h_c",
    "temperature_change_6h_c",
    "temperature_change_12h_c",
    "temperature_change_23h_c",
    "temperature_mean_3h_c",
    "temperature_mean_6h_c",
    "temperature_mean_12h_c",
    "temperature_mean_24h_c",
    "temperature_range_6h_c",
    "temperature_range_12h_c",
    "temperature_range_24h_c",
    "temperature_valid_hours_24h",
    "local_day_min_so_far_c",
    "rise_from_local_day_min_c",
    "dewpoint_change_3h_c",
    "dewpoint_change_6h_c",
    "qnh_change_3h_hpa",
    "qnh_change_6h_hpa",
    "cloud_cover_change_3h_oktas",
    "cloud_cover_change_6h_oktas",
    "precipitation_hours_3h",
    "precipitation_hours_6h",
    "precipitation_hours_12h",
    "precipitation_hours_24h",
    "thunderstorm_hours_24h",
    "fog_mist_haze_hours_6h",
    "off_schedule_reports_6h",
    "off_schedule_reports_24h",
    "fresh_source_fraction_6h",
    "fresh_source_fraction_24h",
]

MODEL_FEATURE_COLUMNS = FEATURE_COLUMNS + CONTEXT_COLUMNS

BOOST_LAG_COLUMNS = [
    "temperature_c",
    "dewpoint_c",
    "relative_humidity_pct",
    "qnh_hpa",
    "cloud_cover_oktas",
    "wind_speed_mps",
    "visibility_m",
]

FORBIDDEN_FEATURE_COLUMNS = {
    "daily_max_reported_temperature_c",
    "remaining_rise_c",
    "daily_temperature_report_count",
    "future_curve_complete",
    "primary_training_eligible",
    "temperature_t_plus_1h_c",
    "temperature_t_plus_2h_c",
    "temperature_t_plus_3h_c",
    "temperature_t_plus_4h_c",
    "temperature_t_plus_5h_c",
    "temperature_t_plus_6h_c",
}


def load_hourly_frame(path: Path) -> pd.DataFrame:
    frame = pd.read_csv(path, low_memory=False)
    frame["hour_utc"] = pd.to_datetime(frame["hour_utc"], utc=True)
    frame["local_date"] = pd.to_datetime(frame["local_date"]).dt.date
    frame = frame.sort_values("hour_utc").reset_index(drop=True)
    if frame["hour_utc"].duplicated().any():
        raise ValueError("Processed data contains duplicate hour_utc values")
    differences = frame["hour_utc"].diff().dropna()
    if not (differences == pd.Timedelta(hours=1)).all():
        raise ValueError("Processed data is not a continuous hourly grid")
    return frame


def feature_frame(frame: pd.DataFrame) -> pd.DataFrame:
    features = frame.copy()
    radians = np.deg2rad(features["wind_direction_deg"])
    features["wind_direction_sin"] = np.sin(radians)
    features["wind_direction_cos"] = np.cos(radians)
    features.loc[features["wind_direction_deg"].isna(), "wind_direction_sin"] = np.nan
    features.loc[features["wind_direction_deg"].isna(), "wind_direction_cos"] = np.nan
    features["hours_remaining_in_local_day"] = 24.0 - features["local_hour"].astype(
        float
    )
    overlap = FORBIDDEN_FEATURE_COLUMNS.intersection(FEATURE_COLUMNS)
    if overlap:
        raise RuntimeError(f"Target leakage in feature list: {sorted(overlap)}")
    return features[FEATURE_COLUMNS].astype(float)


def context_frame(frame: pd.DataFrame) -> pd.DataFrame:
    """Build summaries using only the current and previous 23 hourly rows."""
    context = pd.DataFrame(index=frame.index)
    temperature = frame["temperature_c"].astype(float)

    for hours in (1, 3, 6, 12, 23):
        context[f"temperature_change_{hours}h_c"] = (
            temperature - temperature.shift(hours)
        )
    for hours in (3, 6, 12, 24):
        rolling = temperature.rolling(hours, min_periods=1)
        context[f"temperature_mean_{hours}h_c"] = rolling.mean()
    for hours in (6, 12, 24):
        rolling = temperature.rolling(hours, min_periods=1)
        context[f"temperature_range_{hours}h_c"] = (
            rolling.max() - rolling.min()
        )
    context["temperature_valid_hours_24h"] = temperature.rolling(
        24, min_periods=1
    ).count()

    local_day_min = temperature.groupby(frame["local_date"]).cummin()
    context["local_day_min_so_far_c"] = local_day_min
    context["rise_from_local_day_min_c"] = temperature - local_day_min

    for column, prefix, unit in (
        ("dewpoint_c", "dewpoint", "c"),
        ("qnh_hpa", "qnh", "hpa"),
        ("cloud_cover_oktas", "cloud_cover", "oktas"),
    ):
        values = frame[column].astype(float)
        for hours in (3, 6):
            context[f"{prefix}_change_{hours}h_{unit}"] = (
                values - values.shift(hours)
            )

    for hours in (3, 6, 12, 24):
        context[f"precipitation_hours_{hours}h"] = (
            frame["has_precipitation"]
            .astype(float)
            .rolling(hours, min_periods=1)
            .sum()
        )
    context["thunderstorm_hours_24h"] = (
        frame["has_thunderstorm"]
        .astype(float)
        .rolling(24, min_periods=1)
        .sum()
    )
    context["fog_mist_haze_hours_6h"] = (
        frame["has_fog_mist_haze"]
        .astype(float)
        .rolling(6, min_periods=1)
        .sum()
    )
    for hours in (6, 24):
        context[f"off_schedule_reports_{hours}h"] = (
            frame["off_schedule_reports_last_hour"]
            .astype(float)
            .rolling(hours, min_periods=1)
            .sum()
        )
    for hours in (6, 24):
        context[f"fresh_source_fraction_{hours}h"] = (
            frame["source_report_fresh"]
            .astype(float)
            .rolling(hours, min_periods=1)
            .mean()
        )

    if list(context.columns) != CONTEXT_COLUMNS:
        raise RuntimeError("Context feature construction order changed")
    return context.astype(float)


def model_feature_frame(frame: pd.DataFrame) -> pd.DataFrame:
    return pd.concat([feature_frame(frame), context_frame(frame)], axis=1)


def boost_feature_frame(frame: pd.DataFrame) -> pd.DataFrame:
    """Build a tree-model matrix whose oldest input is exactly t-23."""
    features = model_feature_frame(frame)
    lagged: dict[str, pd.Series] = {}
    for lag in range(1, 24):
        lagged[f"temperature_c_lag_{lag}h"] = frame["temperature_c"].shift(lag)
    for column in BOOST_LAG_COLUMNS[1:]:
        for lag in (1, 3, 6, 12, 23):
            lagged[f"{column}_lag_{lag}h"] = frame[column].shift(lag)
    return pd.concat([features, pd.DataFrame(lagged, index=frame.index)], axis=1)


def split_masks(
    frame: pd.DataFrame,
    config: ProjectConfig,
) -> dict[str, np.ndarray]:
    dates = frame["local_date"]
    training = config.training

    def between(start_key: str, end_key: str) -> np.ndarray:
        start = pd.Timestamp(training[start_key]).date()
        end = pd.Timestamp(training[end_key]).date()
        return ((dates >= start) & (dates <= end)).to_numpy()

    masks = {
        "train": between("train_start_date", "train_end_date"),
        "validation": between(
            "validation_start_date", "validation_end_date"
        ),
        "test": between("test_start_date", "test_end_date"),
    }
    excluded = np.zeros(len(frame), dtype=bool)
    for interval in training.get("data_quality_exclusions", []):
        start = pd.Timestamp(interval["start_date"]).date()
        end = pd.Timestamp(interval["end_date"]).date()
        if end < start:
            raise ValueError("data-quality exclusion ends before it starts")
        excluded |= ((dates >= start) & (dates <= end)).to_numpy()
    if excluded.any():
        masks = {name: mask & ~excluded for name, mask in masks.items()}
    if any(np.logical_and(masks[left], masks[right]).any() for left, right in (
        ("train", "validation"),
        ("train", "test"),
        ("validation", "test"),
    )):
        raise ValueError("Chronological split masks overlap")
    return masks


@dataclass
class TrainOnlyStandardizer:
    feature_names: list[str]
    medians: np.ndarray
    means: np.ndarray
    scales: np.ndarray
    fit_start_date: str
    fit_end_date: str
    fit_row_count: int

    @classmethod
    def fit(
        cls,
        features: pd.DataFrame,
        frame: pd.DataFrame,
        train_mask: np.ndarray,
    ) -> "TrainOnlyStandardizer":
        train_values = features.loc[train_mask].to_numpy(dtype=np.float64)
        if not len(train_values):
            raise ValueError("Training split is empty")
        medians = np.nanmedian(train_values, axis=0)
        if np.isnan(medians).any():
            missing = [
                FEATURE_COLUMNS[index]
                for index in np.flatnonzero(np.isnan(medians))
            ]
            raise ValueError(f"All training values are missing for: {missing}")
        imputed = np.where(np.isnan(train_values), medians, train_values)
        means = imputed.mean(axis=0)
        scales = imputed.std(axis=0)
        scales[scales < 1e-8] = 1.0
        train_dates = frame.loc[train_mask, "local_date"]
        return cls(
            feature_names=list(features.columns),
            medians=medians,
            means=means,
            scales=scales,
            fit_start_date=min(train_dates).isoformat(),
            fit_end_date=max(train_dates).isoformat(),
            fit_row_count=len(train_values),
        )

    def transform(self, features: pd.DataFrame) -> np.ndarray:
        if list(features.columns) != self.feature_names:
            raise ValueError("Feature columns differ from fitted preprocessor")
        values = features.to_numpy(dtype=np.float64)
        values = np.where(np.isnan(values), self.medians, values)
        values = (values - self.means) / self.scales
        return values.astype(np.float32)

    def to_dict(self) -> dict[str, Any]:
        return {
            "feature_names": self.feature_names,
            "medians": self.medians.tolist(),
            "means": self.means.tolist(),
            "scales": self.scales.tolist(),
            "fit_start_date": self.fit_start_date,
            "fit_end_date": self.fit_end_date,
            "fit_row_count": self.fit_row_count,
        }

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(
            json.dumps(self.to_dict(), ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )


def eligible_indices(
    frame: pd.DataFrame,
    split_mask: np.ndarray,
    decision_hours: list[int],
    lookback_hours: int,
) -> np.ndarray:
    eligible = (
        split_mask
        & (frame["primary_training_eligible"].to_numpy() == 1)
        & frame["local_hour"].isin(decision_hours).to_numpy()
    )
    indices = np.flatnonzero(eligible)
    indices = indices[indices >= lookback_hours - 1]
    return indices.astype(np.int64)


def evenly_spaced_subset(indices: np.ndarray, maximum: Optional[int]) -> np.ndarray:
    if maximum is None or len(indices) <= maximum:
        return indices
    positions = np.linspace(0, len(indices) - 1, maximum, dtype=np.int64)
    return indices[positions]


class AirportSequenceDataset(Dataset):
    def __init__(
        self,
        frame: pd.DataFrame,
        standardized_sequence_features: np.ndarray,
        standardized_context_features: np.ndarray,
        sample_indices: np.ndarray,
        lookback_hours: int,
        horizons: list[int],
    ) -> None:
        self.frame = frame
        self.features = standardized_sequence_features
        self.context = standardized_context_features
        self.indices = sample_indices
        self.lookback = lookback_hours
        self.horizons = horizons

    def __len__(self) -> int:
        return len(self.indices)

    def __getitem__(self, item: int) -> dict[str, torch.Tensor]:
        index = int(self.indices[item])
        start = index - self.lookback + 1
        row = self.frame.iloc[index]
        current_temperature = float(row["temperature_c"])
        curve = []
        curve_mask = []
        for horizon in self.horizons:
            value = row[f"temperature_t_plus_{horizon}h_c"]
            if pd.isna(value):
                curve.append(0.0)
                curve_mask.append(0.0)
            else:
                curve.append(float(value) - current_temperature)
                curve_mask.append(1.0)
        remaining_rise = float(row["remaining_rise_c"])
        return {
            "x": torch.from_numpy(self.features[start : index + 1]),
            "context": torch.from_numpy(self.context[index]),
            "current_temperature": torch.tensor(
                current_temperature, dtype=torch.float32
            ),
            "max_so_far": torch.tensor(
                float(row["max_temperature_so_far_c"]), dtype=torch.float32
            ),
            "daily_max": torch.tensor(
                float(row["daily_max_reported_temperature_c"]),
                dtype=torch.float32,
            ),
            "remaining_rise": torch.tensor(
                remaining_rise, dtype=torch.float32
            ),
            "curve_delta": torch.tensor(curve, dtype=torch.float32),
            "curve_mask": torch.tensor(curve_mask, dtype=torch.float32),
            "new_high": torch.tensor(
                float(remaining_rise > 0.0), dtype=torch.float32
            ),
            "local_hour": torch.tensor(
                int(row["local_hour"]), dtype=torch.int64
            ),
            "has_precipitation": torch.tensor(
                int(row["has_precipitation"]), dtype=torch.int64
            ),
            "row_index": torch.tensor(index, dtype=torch.int64),
        }
