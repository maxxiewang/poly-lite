"""Run the versioned, station-specific multi-hour production pipeline."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from .compare_decision_hours import artifact_paths, summarize
from .config import load_config
from .package_station import run as package_station
from .summarize_standard import run as summarize_standard
from .train_station_fusion import run as train_base
from .train_taf_fusion import run as train_hour


def range_tag(hours: list[int]) -> str:
    ordered = sorted(set(hours))
    if not ordered or ordered != list(range(ordered[0], ordered[-1] + 1)):
        raise ValueError("--hours must be a non-empty consecutive local-hour range")
    return f"{ordered[0]:02d}_{ordered[-1]:02d}"


def taf_daily_path(config_root: Path, prefix: str, hour: int) -> Path:
    return (
        config_root
        / "data"
        / "stations"
        / prefix
        / "processed"
        / f"{prefix}_taf_{hour}h_daily_2016_2025.csv"
    )


def validate_taf_coverage(hourly_path: Path, taf_path: Path) -> None:
    if not taf_path.exists():
        raise FileNotFoundError(taf_path)
    hourly_dates = set(
        pd.read_csv(hourly_path, usecols=["local_date"])["local_date"].astype(str)
    )
    taf = pd.read_csv(
        taf_path,
        usecols=["local_date", "decision_time_utc", "selected_taf_issued_utc"],
    )
    taf_dates = set(taf["local_date"].astype(str))
    missing = sorted(hourly_dates - taf_dates)
    if missing:
        raise ValueError(f"{taf_path.name} misses {len(missing)} dates: {missing[:3]}")
    decision = pd.to_datetime(taf["decision_time_utc"], utc=True)
    issued = pd.to_datetime(taf["selected_taf_issued_utc"], utc=True)
    if int((issued > decision).fillna(False).sum()):
        raise ValueError(f"{taf_path.name} contains post-decision TAF data")


def ensure_taf_coverage(config, prefix: str, hour: int) -> Path:
    path = taf_daily_path(config.root, prefix, hour)
    try:
        validate_taf_coverage(config.data.processed_csv, path)
        return path
    except (FileNotFoundError, ValueError) as error:
        print(f"rebuild causal TAF table for hour {hour:02d}: {error}", flush=True)
    dates = pd.read_csv(config.data.processed_csv, usecols=["local_date"])[
        "local_date"
    ].astype(str)
    audit = (
        config.root
        / "artifacts"
        / "stations"
        / prefix
        / "reports"
        / f"{prefix}_taf_{hour}h_daily_audit.json"
    )
    command = [
            sys.executable,
            "-m",
            "zbaa_tmax.prepare_taf",
            "--input",
            str(config.data.taf_raw_csv),
            "--output",
            str(path),
            "--audit",
            str(audit),
            "--start-date",
            dates.min(),
            "--end-date",
            dates.max(),
            "--timezone",
            config.station.timezone,
            "--decision-hour",
            str(hour),
            "--availability-delay-minutes",
            "10",
            "--station",
            config.station.icao,
        ]
    result = subprocess.run(
        command,
        check=False,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    if result.returncode:
        print(result.stdout, file=sys.stderr, flush=True)
        raise subprocess.CalledProcessError(
            result.returncode, command, output=result.stdout
        )
    validate_taf_coverage(config.data.processed_csv, path)
    print(f"rebuilt causal TAF table for hour {hour:02d}", flush=True)
    return path


def write_comparison(report_dir: Path, prefix: str, hours: list[int], output: Path) -> None:
    comparison = {}
    for hour in hours:
        report, predictions = artifact_paths(report_dir, prefix, hour)
        comparison[str(hour)] = summarize(report, predictions)
    payload = {
        "schema_version": 2,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "selection_rule": (
            "All candidates and production routes use validation data only; "
            "the frozen test split is evaluation only."
        ),
        "hours": comparison,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n")


def run(
    config_path: Path,
    hours: list[int],
    version: str | None,
    device: str,
    skip_base: bool,
    reuse_existing_hours: bool,
    minimum_fusion_gain_c: float,
) -> dict:
    config_path = config_path.resolve()
    config = load_config(config_path)
    ordered = sorted(set(hours))
    tag = range_tag(ordered)
    prefix = config.station.icao.lower()
    version = version or f"standard_{tag}_v1"
    experiment_root = (
        config.root / "artifacts" / "stations" / prefix / "experiments" / version
    )
    report_dir = experiment_root / "reports"

    taf_paths = {
        hour: ensure_taf_coverage(config, prefix, hour) for hour in ordered
    }
    if not skip_base:
        train_base(config, device=device)

    for hour in ordered:
        report_path, _ = artifact_paths(report_dir, prefix, hour)
        if reuse_existing_hours and report_path.exists():
            print(f"reuse {config.station.icao} hour {hour:02d}", flush=True)
            continue
        print(f"train {config.station.icao} hour {hour:02d}", flush=True)
        train_hour(
            config,
            artifact_prefix=prefix,
            decision_hour=hour,
            taf_daily_path=taf_paths[hour],
            output_root=experiment_root,
            require_learned_taf=True,
        )

    comparison = report_dir / f"{prefix}_standard_{tag}_comparison_v1.json"
    summary_json = report_dir / f"{prefix}_standard_{tag}_summary_v1.json"
    summary_md = report_dir / f"{prefix}_standard_{tag}_summary_v1.md"
    write_comparison(report_dir, prefix, ordered, comparison)
    summary = summarize_standard(
        comparison, summary_json, summary_md, minimum_fusion_gain_c
    )
    manifest = package_station(
        config_path,
        experiment_root,
        config.root / "artifacts" / "stations" / prefix / "deployment",
        version,
        ordered,
        minimum_fusion_gain_c,
    )
    return {"summary": summary, "manifest": manifest}


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Train, select and package one station over its configured local hours."
    )
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--hours", type=int, nargs="+", required=True)
    parser.add_argument("--version")
    parser.add_argument("--device", default="auto", choices=["auto", "cpu", "mps", "cuda"])
    parser.add_argument("--skip-base", action="store_true")
    parser.add_argument("--reuse-existing-hours", action="store_true")
    parser.add_argument("--minimum-fusion-gain-c", type=float, default=0.02)
    args = parser.parse_args()
    run(
        args.config,
        args.hours,
        args.version,
        args.device,
        args.skip_base,
        args.reuse_existing_hours,
        args.minimum_fusion_gain_c,
    )


if __name__ == "__main__":
    main()
