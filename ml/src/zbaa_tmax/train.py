"""Leakage-safe training, baselines, evaluation and artifact generation."""

from __future__ import annotations

import argparse
import copy
import csv
import json
import math
import random
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

import numpy as np
import pandas as pd
import torch
from torch import nn
from torch.utils.data import DataLoader

from .config import ProjectConfig, load_config
from .dataset import (
    FEATURE_COLUMNS,
    AirportSequenceDataset,
    TrainOnlyStandardizer,
    eligible_indices,
    evenly_spaced_subset,
    feature_frame,
    load_hourly_frame,
    split_masks,
)
from .model import MultiTaskTemperatureLSTM


def project_path(config: ProjectConfig, value: str) -> Path:
    path = Path(value)
    return path if path.is_absolute() else config.root / path


def variant_path(path: Path, suffix: str) -> Path:
    if not suffix:
        return path
    return path.with_name(f"{path.stem}{suffix}{path.suffix}")


def set_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)


def select_device(requested: str) -> torch.device:
    if requested != "auto":
        return torch.device(requested)
    if torch.backends.mps.is_available():
        return torch.device("mps")
    if torch.cuda.is_available():
        return torch.device("cuda")
    return torch.device("cpu")


def smooth_l1_masked(
    prediction: torch.Tensor,
    target: torch.Tensor,
    mask: torch.Tensor,
) -> torch.Tensor:
    values = nn.functional.smooth_l1_loss(
        prediction, target, reduction="none"
    )
    return (values * mask).sum() / mask.sum().clamp_min(1.0)


def batch_loss(
    model: MultiTaskTemperatureLSTM,
    batch: dict[str, torch.Tensor],
    device: torch.device,
    classification_loss: nn.Module,
    weights: dict[str, float],
) -> tuple[torch.Tensor, dict[str, float]]:
    inputs = batch["x"].to(device)
    remaining = batch["remaining_rise"].to(device)
    curve = batch["curve_delta"].to(device)
    curve_mask = batch["curve_mask"].to(device)
    new_high = batch["new_high"].to(device)
    predicted_rise, predicted_curve, new_high_logit = model(inputs)
    rise_loss = nn.functional.smooth_l1_loss(predicted_rise, remaining)
    curve_loss = smooth_l1_masked(
        predicted_curve, curve, curve_mask
    )
    new_high_loss = classification_loss(new_high_logit, new_high)
    total = (
        weights["rise"] * rise_loss
        + weights["curve"] * curve_loss
        + weights["new_high"] * new_high_loss
    )
    return total, {
        "rise": float(rise_loss.detach().cpu()),
        "curve": float(curve_loss.detach().cpu()),
        "new_high": float(new_high_loss.detach().cpu()),
        "total": float(total.detach().cpu()),
    }


def train_epoch(
    model: MultiTaskTemperatureLSTM,
    loader: DataLoader,
    optimizer: torch.optim.Optimizer,
    device: torch.device,
    classification_loss: nn.Module,
    weights: dict[str, float],
    gradient_clip_norm: float,
) -> dict[str, float]:
    model.train()
    totals = {"rise": 0.0, "curve": 0.0, "new_high": 0.0, "total": 0.0}
    batches = 0
    for batch in loader:
        optimizer.zero_grad(set_to_none=True)
        loss, parts = batch_loss(
            model, batch, device, classification_loss, weights
        )
        loss.backward()
        nn.utils.clip_grad_norm_(model.parameters(), gradient_clip_norm)
        optimizer.step()
        for key in totals:
            totals[key] += parts[key]
        batches += 1
    return {key: value / max(batches, 1) for key, value in totals.items()}


def collect_predictions(
    model: MultiTaskTemperatureLSTM,
    loader: DataLoader,
    device: torch.device,
) -> dict[str, np.ndarray]:
    model.eval()
    collected: dict[str, list[np.ndarray]] = {
        "row_index": [],
        "current_temperature": [],
        "max_so_far": [],
        "daily_max": [],
        "remaining_rise": [],
        "predicted_rise": [],
        "curve_delta": [],
        "curve_mask": [],
        "predicted_curve_delta": [],
        "new_high": [],
        "new_high_probability": [],
        "local_hour": [],
        "has_precipitation": [],
    }
    with torch.no_grad():
        for batch in loader:
            predicted_rise, predicted_curve, logit = model(
                batch["x"].to(device)
            )
            values = {
                "row_index": batch["row_index"],
                "current_temperature": batch["current_temperature"],
                "max_so_far": batch["max_so_far"],
                "daily_max": batch["daily_max"],
                "remaining_rise": batch["remaining_rise"],
                "predicted_rise": predicted_rise.cpu(),
                "curve_delta": batch["curve_delta"],
                "curve_mask": batch["curve_mask"],
                "predicted_curve_delta": predicted_curve.cpu(),
                "new_high": batch["new_high"],
                "new_high_probability": torch.sigmoid(logit).cpu(),
                "local_hour": batch["local_hour"],
                "has_precipitation": batch["has_precipitation"],
            }
            for key, tensor in values.items():
                collected[key].append(tensor.numpy())
    return {
        key: np.concatenate(parts, axis=0)
        for key, parts in collected.items()
    }


def regression_metrics(
    actual: np.ndarray,
    predicted: np.ndarray,
) -> dict[str, float]:
    error = predicted - actual
    return {
        "count": int(len(actual)),
        "mae_c": float(np.mean(np.abs(error))),
        "rmse_c": float(np.sqrt(np.mean(error ** 2))),
        "bias_c": float(np.mean(error)),
        "within_0_5c": float(np.mean(np.abs(error) <= 0.5)),
        "within_1_0c": float(np.mean(np.abs(error) <= 1.0)),
        "within_2_0c": float(np.mean(np.abs(error) <= 2.0)),
    }


def classification_metrics(
    actual: np.ndarray,
    probability: np.ndarray,
) -> dict[str, float]:
    predicted = probability >= 0.5
    actual_bool = actual >= 0.5
    true_positive = int(np.logical_and(predicted, actual_bool).sum())
    false_positive = int(np.logical_and(predicted, ~actual_bool).sum())
    false_negative = int(np.logical_and(~predicted, actual_bool).sum())
    true_negative = int(np.logical_and(~predicted, ~actual_bool).sum())
    precision = true_positive / max(true_positive + false_positive, 1)
    recall = true_positive / max(true_positive + false_negative, 1)
    return {
        "accuracy": float(np.mean(predicted == actual_bool)),
        "precision": float(precision),
        "recall": float(recall),
        "f1": float(2 * precision * recall / max(precision + recall, 1e-12)),
        "brier": float(np.mean((probability - actual) ** 2)),
        "true_positive": true_positive,
        "false_positive": false_positive,
        "false_negative": false_negative,
        "true_negative": true_negative,
    }


def curve_mae(predictions: dict[str, np.ndarray]) -> float:
    error = np.abs(
        predictions["predicted_curve_delta"] - predictions["curve_delta"]
    )
    mask = predictions["curve_mask"]
    return float((error * mask).sum() / max(mask.sum(), 1.0))


def model_metrics(predictions: dict[str, np.ndarray]) -> dict[str, Any]:
    predicted_daily_max = (
        predictions["max_so_far"] + predictions["predicted_rise"]
    )
    overall = regression_metrics(
        predictions["daily_max"], predicted_daily_max
    )
    overall["remaining_rise_mae_c"] = float(
        np.mean(
            np.abs(
                predictions["predicted_rise"]
                - predictions["remaining_rise"]
            )
        )
    )
    overall["future_curve_mae_c"] = curve_mae(predictions)
    overall["new_high_classification"] = classification_metrics(
        predictions["new_high"], predictions["new_high_probability"]
    )

    per_hour: dict[str, Any] = {}
    for hour in sorted(np.unique(predictions["local_hour"])):
        mask = predictions["local_hour"] == hour
        per_hour[str(int(hour))] = regression_metrics(
            predictions["daily_max"][mask], predicted_daily_max[mask]
        )

    subgroups: dict[str, Any] = {}
    groups = {
        "future_new_high": predictions["new_high"] >= 0.5,
        "no_future_new_high": predictions["new_high"] < 0.5,
        "precipitation_at_decision": predictions["has_precipitation"] == 1,
        "no_precipitation_at_decision": predictions["has_precipitation"] == 0,
    }
    for name, mask in groups.items():
        if mask.any():
            subgroups[name] = regression_metrics(
                predictions["daily_max"][mask], predicted_daily_max[mask]
            )
    return {
        "overall": overall,
        "per_local_hour": per_hour,
        "subgroups": subgroups,
    }


def climatology_tables(
    frame: pd.DataFrame,
    train_indices: np.ndarray,
) -> tuple[dict[tuple[int, int], float], dict[int, float], float]:
    training = frame.iloc[train_indices].copy()
    training["month"] = [
        value.month for value in training["local_date"]
    ]
    detailed = (
        training.groupby(["month", "local_hour"])["remaining_rise_c"]
        .mean()
        .to_dict()
    )
    by_hour = (
        training.groupby("local_hour")["remaining_rise_c"].mean().to_dict()
    )
    fallback = float(training["remaining_rise_c"].mean())
    return detailed, by_hour, fallback


def climatology_prediction(
    frame: pd.DataFrame,
    row_indices: np.ndarray,
    tables: tuple[dict[tuple[int, int], float], dict[int, float], float],
) -> np.ndarray:
    detailed, by_hour, fallback = tables
    predictions = []
    for index in row_indices:
        row = frame.iloc[int(index)]
        key = (row["local_date"].month, int(row["local_hour"]))
        rise = detailed.get(
            key, by_hour.get(int(row["local_hour"]), fallback)
        )
        predictions.append(float(row["max_temperature_so_far_c"]) + rise)
    return np.asarray(predictions, dtype=np.float32)


def baseline_metrics(
    frame: pd.DataFrame,
    predictions: dict[str, np.ndarray],
    climatology: tuple[dict[tuple[int, int], float], dict[int, float], float],
) -> dict[str, Any]:
    actual = predictions["daily_max"]
    persistence = predictions["max_so_far"]
    climate = climatology_prediction(
        frame, predictions["row_index"], climatology
    )
    return {
        "persistence_max_so_far": regression_metrics(actual, persistence),
        "train_only_month_hour_climatology": regression_metrics(actual, climate),
    }


def write_predictions(
    path: Path,
    frame: pd.DataFrame,
    predictions: dict[str, np.ndarray],
    climate_prediction: np.ndarray,
    horizons: list[int],
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = [
        "hour_utc",
        "hour_local",
        "local_hour",
        "actual_daily_max_c",
        "max_so_far_c",
        "persistence_prediction_c",
        "climatology_prediction_c",
        "model_prediction_c",
        "actual_remaining_rise_c",
        "predicted_remaining_rise_c",
        "actual_new_high",
        "predicted_new_high_probability",
        "has_precipitation",
    ]
    for horizon in horizons:
        fieldnames.extend(
            [
                f"actual_t_plus_{horizon}h_c",
                f"predicted_t_plus_{horizon}h_c",
                f"t_plus_{horizon}h_available",
            ]
        )
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fieldnames)
        writer.writeheader()
        for position, row_index in enumerate(predictions["row_index"]):
            source = frame.iloc[int(row_index)]
            current = predictions["current_temperature"][position]
            output: dict[str, Any] = {
                "hour_utc": source["hour_utc"].isoformat(),
                "hour_local": source["hour_local"],
                "local_hour": int(predictions["local_hour"][position]),
                "actual_daily_max_c": float(predictions["daily_max"][position]),
                "max_so_far_c": float(predictions["max_so_far"][position]),
                "persistence_prediction_c": float(
                    predictions["max_so_far"][position]
                ),
                "climatology_prediction_c": float(climate_prediction[position]),
                "model_prediction_c": float(
                    predictions["max_so_far"][position]
                    + predictions["predicted_rise"][position]
                ),
                "actual_remaining_rise_c": float(
                    predictions["remaining_rise"][position]
                ),
                "predicted_remaining_rise_c": float(
                    predictions["predicted_rise"][position]
                ),
                "actual_new_high": int(predictions["new_high"][position]),
                "predicted_new_high_probability": float(
                    predictions["new_high_probability"][position]
                ),
                "has_precipitation": int(
                    predictions["has_precipitation"][position]
                ),
            }
            for curve_index, horizon in enumerate(horizons):
                available = bool(
                    predictions["curve_mask"][position, curve_index]
                )
                output[f"actual_t_plus_{horizon}h_c"] = (
                    float(
                        current
                        + predictions["curve_delta"][position, curve_index]
                    )
                    if available
                    else ""
                )
                output[f"predicted_t_plus_{horizon}h_c"] = float(
                    current
                    + predictions["predicted_curve_delta"][
                        position, curve_index
                    ]
                )
                output[f"t_plus_{horizon}h_available"] = int(available)
            writer.writerow(output)


def positive_class_weight(
    frame: pd.DataFrame, indices: np.ndarray
) -> float:
    positive = (
        frame.iloc[indices]["remaining_rise_c"].to_numpy(dtype=float) > 0.0
    )
    return float((~positive).sum() / max(positive.sum(), 1))


def run_training(
    config: ProjectConfig,
    smoke: bool = False,
    requested_device: str = "auto",
    epoch_override: Optional[int] = None,
) -> dict[str, Any]:
    training = config.training
    seed = int(training["seed"])
    set_seed(seed)
    device = select_device(requested_device)
    frame = load_hourly_frame(config.data.processed_csv)
    features = feature_frame(frame)
    masks = split_masks(frame, config)
    preprocessor = TrainOnlyStandardizer.fit(features, frame, masks["train"])
    standardized = preprocessor.transform(features)
    lookback = int(config.task["lookback_hours"])
    horizons = [int(value) for value in config.task["curve_horizons_hours"]]
    decision_hours = [int(value) for value in training["decision_hours"]]
    indices = {
        name: eligible_indices(
            frame, mask, decision_hours, lookback
        )
        for name, mask in masks.items()
    }
    if smoke:
        indices = {
            "train": evenly_spaced_subset(indices["train"], 4096),
            "validation": evenly_spaced_subset(indices["validation"], 1024),
            "test": evenly_spaced_subset(indices["test"], 1024),
        }

    datasets = {
        name: AirportSequenceDataset(
            frame, standardized, split_indices, lookback, horizons
        )
        for name, split_indices in indices.items()
    }
    batch_size = int(training["batch_size"])
    generator = torch.Generator().manual_seed(seed)
    loaders = {
        "train": DataLoader(
            datasets["train"],
            batch_size=batch_size,
            shuffle=True,
            num_workers=0,
            generator=generator,
        ),
        "validation": DataLoader(
            datasets["validation"],
            batch_size=batch_size,
            shuffle=False,
            num_workers=0,
        ),
        "test": DataLoader(
            datasets["test"],
            batch_size=batch_size,
            shuffle=False,
            num_workers=0,
        ),
    }

    model = MultiTaskTemperatureLSTM(
        input_size=len(FEATURE_COLUMNS),
        hidden_size=int(config.model["hidden_size"]),
        num_layers=int(config.model["num_layers"]),
        dropout=float(config.model["dropout"]),
        curve_horizons=len(horizons),
    ).to(device)
    optimizer = torch.optim.Adam(
        model.parameters(),
        lr=float(training["learning_rate"]),
        weight_decay=float(training["weight_decay"]),
    )
    pos_weight = positive_class_weight(frame, indices["train"])
    classification_loss = nn.BCEWithLogitsLoss(
        pos_weight=torch.tensor(pos_weight, device=device)
    )
    weights = {
        "rise": float(training["rise_loss_weight"]),
        "curve": float(training["curve_loss_weight"]),
        "new_high": float(training["new_high_loss_weight"]),
    }
    epochs = (
        int(epoch_override)
        if epoch_override is not None
        else (2 if smoke else int(training["epochs"]))
    )
    patience = int(training["early_stopping_patience"])
    history: list[dict[str, Any]] = []
    best_state = None
    best_validation_mae = math.inf
    best_epoch = 0
    epochs_without_improvement = 0

    for epoch in range(1, epochs + 1):
        losses = train_epoch(
            model,
            loaders["train"],
            optimizer,
            device,
            classification_loss,
            weights,
            float(training["gradient_clip_norm"]),
        )
        validation_predictions = collect_predictions(
            model, loaders["validation"], device
        )
        validation_metrics = model_metrics(validation_predictions)
        validation_mae = validation_metrics["overall"]["mae_c"]
        history.append(
            {
                "epoch": epoch,
                "train_loss": losses,
                "validation_daily_max_mae_c": validation_mae,
            }
        )
        print(
            f"epoch={epoch:02d} loss={losses['total']:.4f} "
            f"val_mae={validation_mae:.4f}C",
            flush=True,
        )
        if validation_mae < best_validation_mae - 1e-6:
            best_validation_mae = validation_mae
            best_epoch = epoch
            best_state = copy.deepcopy(
                {
                    key: value.detach().cpu()
                    for key, value in model.state_dict().items()
                }
            )
            epochs_without_improvement = 0
        else:
            epochs_without_improvement += 1
            if epochs_without_improvement >= patience:
                print("early stopping", flush=True)
                break

    if best_state is None:
        raise RuntimeError("Training did not produce a checkpoint")
    model.load_state_dict(best_state)
    model.to(device)
    validation_predictions = collect_predictions(
        model, loaders["validation"], device
    )
    test_predictions = collect_predictions(model, loaders["test"], device)
    climatology = climatology_tables(frame, indices["train"])
    validation_model_metrics = model_metrics(validation_predictions)
    test_model_metrics = model_metrics(test_predictions)
    validation_baselines = baseline_metrics(
        frame, validation_predictions, climatology
    )
    test_baselines = baseline_metrics(frame, test_predictions, climatology)

    suffix = "_smoke" if smoke else ""
    checkpoint_path = variant_path(
        project_path(config, training["checkpoint"]), suffix
    )
    preprocessor_path = variant_path(
        project_path(config, training["preprocessor"]), suffix
    )
    report_path = variant_path(
        project_path(config, training["report_json"]), suffix
    )
    predictions_path = variant_path(
        project_path(config, training["predictions_csv"]), suffix
    )
    checkpoint_path.parent.mkdir(parents=True, exist_ok=True)
    torch.save(
        {
            "model_state_dict": best_state,
            "feature_columns": FEATURE_COLUMNS,
            "lookback_hours": lookback,
            "horizons": horizons,
            "model_config": config.model,
            "best_epoch": best_epoch,
            "seed": seed,
        },
        checkpoint_path,
    )
    preprocessor.save(preprocessor_path)
    climate_test_prediction = climatology_prediction(
        frame, test_predictions["row_index"], climatology
    )
    write_predictions(
        predictions_path,
        frame,
        test_predictions,
        climate_test_prediction,
        horizons,
    )
    report = {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "mode": "smoke" if smoke else "full",
        "device": str(device),
        "seed": seed,
        "data": {
            "processed_csv": str(config.data.processed_csv),
            "splits": {
                "train": {
                    "start": training["train_start_date"],
                    "end": training["train_end_date"],
                    "samples": len(indices["train"]),
                },
                "validation": {
                    "start": training["validation_start_date"],
                    "end": training["validation_end_date"],
                    "samples": len(indices["validation"]),
                },
                "test": {
                    "start": training["test_start_date"],
                    "end": training["test_end_date"],
                    "samples": len(indices["test"]),
                },
            },
            "decision_hours": decision_hours,
            "lookback_hours": lookback,
            "feature_columns": FEATURE_COLUMNS,
            "target_columns_excluded_from_features": True,
        },
        "leakage_controls": {
            "preprocessor_fit_start_date": preprocessor.fit_start_date,
            "preprocessor_fit_end_date": preprocessor.fit_end_date,
            "preprocessor_fit_row_count": preprocessor.fit_row_count,
            "validation_used_for_early_stopping_only": True,
            "test_used_after_checkpoint_selection_only": True,
            "chronological_target_date_splits": True,
            "sequence_inputs_end_at_prediction_hour": True,
            "future_labels_excluded_from_features": True,
            "climatology_baseline_fit_on_training_split_only": True,
        },
        "training": {
            "epochs_requested": epochs,
            "epochs_completed": len(history),
            "best_epoch": best_epoch,
            "positive_class_weight": pos_weight,
            "loss_weights": weights,
            "history": history,
        },
        "validation": {
            "model": validation_model_metrics,
            "baselines": validation_baselines,
        },
        "test": {
            "model": test_model_metrics,
            "baselines": test_baselines,
        },
        "artifacts": {
            "checkpoint": str(checkpoint_path),
            "preprocessor": str(preprocessor_path),
            "predictions_csv": str(predictions_path),
        },
    }
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        f"best_epoch={best_epoch} "
        f"test_mae={test_model_metrics['overall']['mae_c']:.4f}C "
        f"persistence_mae="
        f"{test_baselines['persistence_max_so_far']['mae_c']:.4f}C",
        flush=True,
    )
    return report


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Train the leakage-safe ZBAA multi-task LSTM."
    )
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--smoke", action="store_true")
    parser.add_argument(
        "--device",
        default="auto",
        choices=["auto", "cpu", "mps", "cuda"],
    )
    parser.add_argument("--epochs", type=int)
    args = parser.parse_args()
    run_training(
        load_config(args.config),
        smoke=args.smoke,
        requested_device=args.device,
        epoch_override=args.epochs,
    )


if __name__ == "__main__":
    main()
