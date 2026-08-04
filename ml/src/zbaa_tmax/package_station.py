"""Build a checksum-verified deployment candidate from a frozen experiment."""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import tarfile
from datetime import datetime, timezone
from pathlib import Path

import lightgbm as lgb

from .config import load_config
from .train_taf_fusion import TAF_FEATURE_COLUMNS


def digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def copy_artifact(source: Path, destination: Path, bundle: Path) -> dict:
    if not source.exists():
        raise FileNotFoundError(source)
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, destination)
    return {
        "path": str(destination.relative_to(bundle)),
        "size_bytes": destination.stat().st_size,
        "sha256": digest(destination),
    }


def report_paths(report_dir: Path, prefix: str, hour: int) -> Path:
    suffix = "" if hour == 12 else f"_{hour:02d}h"
    return report_dir / f"{prefix}_taf_three_way_report{suffix}_v1.json"


def hour_range_tag(hours: list[int]) -> str:
    ordered = sorted(set(hours))
    if not ordered or ordered != list(range(ordered[0], ordered[-1] + 1)):
        raise ValueError("decision hours must be a non-empty consecutive range")
    return f"{ordered[0]:02d}_{ordered[-1]:02d}"


def run(
    config_path: Path,
    experiment_root: Path,
    output_root: Path,
    version: str,
    hours: list[int],
    minimum_fusion_gain_c: float = 0.02,
) -> dict:
    config = load_config(config_path)
    prefix = config.station.icao.lower()
    bundle = output_root / f"{prefix}_{version}"
    if bundle.exists():
        raise FileExistsError(f"refusing to overwrite deployment bundle: {bundle}")
    bundle.mkdir(parents=True)

    checkpoint = Path(config.training["checkpoint"])
    if not checkpoint.is_absolute():
        checkpoint = config.root / checkpoint
    preprocessor = checkpoint.with_name(
        checkpoint.name.replace("multitask_lstm", "preprocessor")
    ).with_suffix(".json")
    boost = config.training["boost"]
    boost_dir = Path(boost["model_directory"])
    boost_report = Path(boost["report_json"])
    if not boost_dir.is_absolute():
        boost_dir = config.root / boost_dir
    if not boost_report.is_absolute():
        boost_report = config.root / boost_report

    artifacts = {
        "config": copy_artifact(
            config_path, bundle / "config" / config_path.name, bundle
        ),
        "lstm_checkpoint": copy_artifact(
            checkpoint, bundle / "models" / "lstm" / checkpoint.name, bundle
        ),
        "preprocessor": copy_artifact(
            preprocessor, bundle / "models" / "lstm" / preprocessor.name, bundle
        ),
        "boost_report": copy_artifact(
            boost_report, bundle / "models" / "metar" / boost_report.name, bundle
        ),
        "hours": {},
    }
    hour_metadata = {}
    for hour in hours:
        report_path = report_paths(
            experiment_root / "reports", prefix, hour
        )
        report = json.loads(report_path.read_text(encoding="utf-8"))
        selected = report["selected_fusion"]
        if selected["kind"] != "learned_model_metar_blend":
            raise ValueError(
                f"hour {hour} is not a learned TAF+METAR fusion candidate"
            )
        fusion_model = Path(report["artifacts"]["model"])
        model = lgb.Booster(model_file=str(fusion_model))
        if not set(TAF_FEATURE_COLUMNS).issubset(set(model.feature_name())):
            raise ValueError(f"hour {hour} fusion model does not contain TAF features")
        artifacts["hours"][str(hour)] = {
            "metar_boost": copy_artifact(
                boost_dir / f"hour_{hour:02d}.txt",
                bundle / "models" / "metar" / f"hour_{hour:02d}.txt",
                bundle,
            ),
            "taf_metar_fusion": copy_artifact(
                fusion_model,
                bundle / "models" / "fusion" / f"hour_{hour:02d}.txt",
                bundle,
            ),
            "frozen_report": copy_artifact(
                report_path,
                bundle / "evaluation" / report_path.name,
                bundle,
            ),
        }
        hour_metadata[str(hour)] = {
            "selected_fusion": selected,
            "feature_count": report["feature_count"],
            "validation": report["validation"],
            "test": report["test"],
        }

        validation_fusion = float(report["validation"]["fusion"]["mae_c"])
        validation_metar = float(
            report["validation"]["metar_v3_lightgbm"]["mae_c"]
        )
        validation_gain = validation_metar - validation_fusion
        hour_metadata[str(hour)]["production_route"] = (
            "taf_metar_fusion"
            if validation_gain >= minimum_fusion_gain_c
            else "metar"
        )
        hour_metadata[str(hour)]["validation_fusion_gain_c"] = validation_gain

    range_tag = hour_range_tag(hours)
    comparison_source = (
        experiment_root
        / "reports"
        / f"{prefix}_standard_{range_tag}_comparison_v1.json"
    )
    summary_source = (
        experiment_root / "reports" / f"{prefix}_standard_{range_tag}_summary_v1.json"
    )
    artifacts["comparison"] = copy_artifact(
        comparison_source, bundle / "evaluation" / comparison_source.name, bundle
    )
    artifacts["summary"] = copy_artifact(
        summary_source, bundle / "evaluation" / summary_source.name, bundle
    )

    manifest = {
        "schema_version": 1,
        "bundle_version": version,
        "created_at_utc": datetime.now(timezone.utc).isoformat(),
        "station": config.station.icao,
        "timezone": config.station.timezone,
        "decision_hours_local": hours,
        "splits": {
            "train": f"{config.training['train_start_date']}..{config.training['train_end_date']}",
            "validation_model_selection_only": f"{config.training['validation_start_date']}..{config.training['validation_end_date']}",
            "frozen_test_only": f"{config.training['test_start_date']}..{config.training['test_end_date']}",
        },
        "prediction": {
            "primary": "validation_selected_hour_route",
            "available_routes": [
                "learned_taf_metar_fusion",
                "metar_lstm_lightgbm_ensemble",
            ],
            "minimum_fusion_validation_gain_c": minimum_fusion_gain_c,
            "output_unit": "degrees_celsius_float",
            "taf_feature_columns": TAF_FEATURE_COLUMNS,
        },
        "hours": hour_metadata,
        "artifacts": artifacts,
    }
    manifest_path = bundle / "manifest.json"
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    archive_path = output_root / f"{prefix}_{version}.tar.gz"
    with tarfile.open(archive_path, "w:gz") as archive:
        archive.add(bundle, arcname=bundle.name)
    print(f"bundle: {bundle}")
    print(f"archive: {archive_path}")
    print(f"archive_sha256: {digest(archive_path)}")
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--experiment-root", type=Path, required=True)
    parser.add_argument("--output-root", type=Path, required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--hours", type=int, nargs="+", required=True)
    parser.add_argument("--minimum-fusion-gain-c", type=float, default=0.02)
    args = parser.parse_args()
    run(
        args.config.resolve(),
        args.experiment_root.resolve(),
        args.output_root.resolve(),
        args.version,
        args.hours,
        args.minimum_fusion_gain_c,
    )


if __name__ == "__main__":
    main()
