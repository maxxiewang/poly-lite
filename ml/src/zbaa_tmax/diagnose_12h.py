"""Diagnostics for the operational 12:00 local daily-maximum forecast."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from .config import ProjectConfig, load_config
from .dataset import load_hourly_frame
from .train import regression_metrics


def resolve(config: ProjectConfig, value: str) -> Path:
    path = Path(value)
    return path if path.is_absolute() else config.root / path


def subset_metrics(rows: pd.DataFrame) -> dict[str, Any]:
    return regression_metrics(
        rows["actual_daily_max_c"].to_numpy(),
        rows["ensemble_prediction_c"].to_numpy(),
    )


def build_diagnostics(
    config: ProjectConfig,
    predictions_path: Path,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    frame = load_hourly_frame(config.data.processed_csv)
    predictions = pd.read_csv(predictions_path)
    predictions = predictions[predictions["local_hour"] == 12].copy()
    predictions = predictions.reset_index(drop=True)

    past_24h_dry = []
    dry_through_first_max = []
    whole_day_dry = []
    first_max_hour = []
    for row in predictions.itertuples():
        index = int(row.row_index)
        source = frame.iloc[index]
        local_date = source["local_date"]
        day_indices = frame.index[frame["local_date"] == local_date].to_numpy()
        day = frame.iloc[day_indices]
        daily_max = float(source["daily_max_reported_temperature_c"])
        reached = day_indices[
            day["max_temperature_so_far_c"].to_numpy(dtype=float)
            >= daily_max - 1e-6
        ]
        peak_index = int(reached[0]) if len(reached) else int(day_indices[-1])
        past_start = max(0, index - 23)
        known_dry = not bool(
            frame.iloc[past_start : index + 1]["has_precipitation"].max()
        )
        end_index = max(index, peak_index)
        through_peak_dry = not bool(
            frame.iloc[past_start : end_index + 1][
                "has_precipitation"
            ].max()
        )
        all_day_dry = not bool(day["has_precipitation"].max())
        past_24h_dry.append(known_dry)
        dry_through_first_max.append(through_peak_dry)
        whole_day_dry.append(all_day_dry)
        first_max_hour.append(int(frame.iloc[peak_index]["local_hour"]))

    source_rows = frame.iloc[predictions["row_index"].to_numpy()].reset_index(
        drop=True
    )
    predictions["local_date"] = source_rows["local_date"].astype(str)
    predictions["month"] = pd.to_datetime(predictions["local_date"]).dt.month
    predictions["quarter"] = (
        (predictions["month"] - 1) // 3 + 1
    ).astype(int)
    predictions["past_24h_dry"] = np.asarray(past_24h_dry, dtype=int)
    predictions["dry_through_first_daily_max"] = np.asarray(
        dry_through_first_max, dtype=int
    )
    predictions["whole_local_day_dry"] = np.asarray(
        whole_day_dry, dtype=int
    )
    predictions["first_daily_max_local_hour"] = first_max_hour
    predictions["absolute_error_c"] = np.abs(
        predictions["ensemble_prediction_c"]
        - predictions["actual_daily_max_c"]
    )

    rain_groups = {}
    for column in (
        "past_24h_dry",
        "dry_through_first_daily_max",
        "whole_local_day_dry",
    ):
        rain_groups[column] = {
            "dry": subset_metrics(predictions[predictions[column] == 1]),
            "not_dry": subset_metrics(predictions[predictions[column] == 0]),
        }
    monthly = {
        str(month): subset_metrics(group)
        for month, group in predictions.groupby("month")
    }
    quarterly = {
        f"Q{quarter}": subset_metrics(group)
        for quarter, group in predictions.groupby("quarter")
    }
    report = {
        "forecast_local_hour": 12,
        "definition": (
            "Predict the final Asia/Shanghai local-day maximum reported "
            "METAR/SPECI temperature from information available at 12:00."
        ),
        "overall": subset_metrics(predictions),
        "rain_definitions": {
            "past_24h_dry": (
                "No hourly precipitation flag from t-23 through 12:00; "
                "known at prediction time."
            ),
            "dry_through_first_daily_max": (
                "past_24h_dry plus no hourly precipitation flag from "
                "12:00 through the first time the daily maximum is observed; "
                "evaluation-only because it uses future information."
            ),
            "whole_local_day_dry": (
                "No hourly precipitation flag anywhere in the local day; "
                "the stricter definition used in the earlier analysis."
            ),
        },
        "rain_groups": rain_groups,
        "monthly": monthly,
        "quarterly": quarterly,
    }
    return predictions, report


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Create 12:00 forecast rain/month/quarter diagnostics."
    )
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument(
        "--predictions",
        default=(
            "artifacts/stations/zbaa/reports/"
            "zbaa_boost_ensemble_predictions_v1.csv"
        ),
    )
    parser.add_argument(
        "--output-json",
        default=(
            "artifacts/stations/zbaa/reports/"
            "zbaa_12h_diagnostics_v1.json"
        ),
    )
    parser.add_argument(
        "--output-csv",
        default=(
            "artifacts/stations/zbaa/reports/"
            "zbaa_12h_diagnostics_v1.csv"
        ),
    )
    args = parser.parse_args()
    config = load_config(args.config)
    rows, report = build_diagnostics(
        config, resolve(config, args.predictions)
    )
    json_path = resolve(config, args.output_json)
    csv_path = resolve(config, args.output_csv)
    json_path.parent.mkdir(parents=True, exist_ok=True)
    json_path.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    rows.to_csv(csv_path, index=False)
    print(
        f"rows={len(rows)} mae={report['overall']['mae_c']:.4f}C "
        f"json={json_path}",
        flush=True,
    )


if __name__ == "__main__":
    main()
