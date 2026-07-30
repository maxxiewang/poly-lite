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
        standardized_features: np.ndarray,
        sample_indices: np.ndarray,
        lookback_hours: int,
        horizons: list[int],
    ) -> None:
        self.frame = frame
        self.features = standardized_features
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

