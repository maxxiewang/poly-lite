"""Train a fresh station-specific LSTM, LightGBM, and TAF fusion pipeline."""

from __future__ import annotations

import argparse
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd

from .config import ProjectConfig, load_config
from .train import run_training
from .train_boost import run as run_boost
from .train_taf_fusion import run as run_final_fusion


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def preflight(config: ProjectConfig) -> dict[str, Any]:
    if not config.data.processed_csv.exists():
        raise FileNotFoundError(config.data.processed_csv)
    if not config.data.taf_daily_12h_csv.exists():
        raise FileNotFoundError(config.data.taf_daily_12h_csv)

    periods = {}
    for name in ("train", "validation", "test"):
        start = pd.Timestamp(
            config.training[f"{name}_start_date"]
        ).date()
        end = pd.Timestamp(config.training[f"{name}_end_date"]).date()
        if end < start:
            raise ValueError(f"{name} split ends before it starts")
        periods[name] = (start, end)
    if not (
        periods["train"][1] < periods["validation"][0]
        and periods["validation"][1] < periods["test"][0]
    ):
        raise ValueError("Splits must be strictly chronological and disjoint")

    taf = pd.read_csv(
        config.data.taf_daily_12h_csv,
        usecols=[
            "local_date",
            "decision_time_utc",
            "selected_taf_issued_utc",
            "taf_last_target_tx_issued_utc",
            "taf_last_target_tx_c",
        ],
    )
    if taf["local_date"].duplicated().any():
        raise ValueError("TAF daily table contains duplicate local dates")
    decision = pd.to_datetime(taf["decision_time_utc"], utc=True)
    cutoff = decision - pd.Timedelta(minutes=10)
    selected = pd.to_datetime(taf["selected_taf_issued_utc"], utc=True)
    fallback = pd.to_datetime(
        taf["taf_last_target_tx_issued_utc"], utc=True
    )
    selected_after_cutoff = int(
        (selected > cutoff).fillna(False).sum()
    )
    fallback_after_cutoff = int(
        (fallback > cutoff).fillna(False).sum()
    )
    if selected_after_cutoff or fallback_after_cutoff:
        raise ValueError("TAF table contains post-cutoff information")

    return {
        "station": config.station.icao,
        "processed_metar_sha256": sha256(config.data.processed_csv),
        "processed_taf_sha256": sha256(config.data.taf_daily_12h_csv),
        "splits": {
            name: {
                "start": value[0].isoformat(),
                "end": value[1].isoformat(),
            }
            for name, value in periods.items()
        },
        "data_quality_exclusions": config.training.get(
            "data_quality_exclusions", []
        ),
        "taf_rows": int(len(taf)),
        "taf_missing_fallback_tx_rows": int(
            taf["taf_last_target_tx_c"].isna().sum()
        ),
        "selected_taf_after_cutoff": selected_after_cutoff,
        "fallback_taf_after_cutoff": fallback_after_cutoff,
    }


def run(
    config: ProjectConfig,
    device: str = "auto",
    epochs: int | None = None,
) -> dict[str, Any]:
    audit = preflight(config)
    prefix = config.station.icao.lower()
    print(
        f"[1/3] training {config.station.icao} LSTM from scratch",
        flush=True,
    )
    lstm_report = run_training(
        config,
        smoke=False,
        requested_device=device,
        epoch_override=epochs,
    )
    print(
        f"[2/3] training {config.station.icao} hourly LightGBM ensemble",
        flush=True,
    )
    boost_report = run_boost(config)
    print(
        f"[3/3] selecting TAF+METAR fusion on validation only",
        flush=True,
    )
    fusion_report = run_final_fusion(
        config,
        artifact_prefix=prefix,
    )

    pipeline_report = {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "station": config.station.icao,
        "preflight": audit,
        "pipeline": [
            "fresh_multitask_lstm",
            "hour_specific_lightgbm_plus_lstm",
            "taf_metar_residual_lightgbm_fusion",
        ],
        "isolation": {
            "chronological_non_overlapping_splits": True,
            "preprocessor_fit_on_train_only": True,
            "early_stopping_on_validation_only": True,
            "base_ensemble_selection_on_validation_only": True,
            "final_fusion_selection_on_validation_only": True,
            "test_predictions_not_used_as_training_features": True,
            "test_labels_used_only_for_frozen_model_evaluation": True,
        },
        "stage_results": {
            "lstm_validation": lstm_report["validation"]["model"],
            "lstm_test": lstm_report["test"]["model"],
            "boost_validation": boost_report["validation"],
            "boost_test": boost_report["test"],
            "fusion_validation": fusion_report["validation"],
            "fusion_test": fusion_report["test"],
        },
        "selected_fusion": fusion_report["selected_fusion"],
        "artifacts": fusion_report["artifacts"],
    }
    configured_report = Path(config.training["report_json"])
    if not configured_report.is_absolute():
        configured_report = config.root / configured_report
    report_path = (
        configured_report.parent
        / f"{prefix}_fresh_fusion_pipeline_v1.json"
    )
    report_path.write_text(
        json.dumps(pipeline_report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"pipeline report: {report_path}", flush=True)
    return pipeline_report


def main() -> None:
    parser = argparse.ArgumentParser(
        description=(
            "Train a fresh, leakage-safe station TAF+METAR fusion pipeline."
        )
    )
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument(
        "--device",
        default="auto",
        choices=["auto", "cpu", "mps", "cuda"],
    )
    parser.add_argument("--epochs", type=int)
    args = parser.parse_args()
    run(
        load_config(args.config),
        device=args.device,
        epochs=args.epochs,
    )


if __name__ == "__main__":
    main()
