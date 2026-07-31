"""Compare frozen station fusion results across local decision hours."""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

import pandas as pd


def round_half_up(value: float) -> int:
    return int(
        Decimal(str(float(value))).quantize(
            Decimal("1"), rounding=ROUND_HALF_UP
        )
    )


def artifact_paths(
    report_dir: Path, prefix: str, hour: int
) -> tuple[Path, Path]:
    suffix = "" if hour == 12 else f"_{hour:02d}h"
    return (
        report_dir / f"{prefix}_taf_three_way_report{suffix}_v1.json",
        report_dir
        / f"{prefix}_taf_three_way_predictions{suffix}_v1.csv",
    )


def summarize(report_path: Path, predictions_path: Path) -> dict[str, object]:
    report = json.loads(report_path.read_text(encoding="utf-8"))
    frame = pd.read_csv(predictions_path)
    actual_integer = frame["actual_daily_max_c"].map(round_half_up)
    prediction_integer = frame["fusion_prediction_c"].map(round_half_up)
    integer_error = (prediction_integer - actual_integer).abs()
    persistence_error = (
        frame["actual_daily_max_c"] - frame["max_so_far_c"]
    ).abs()
    already_reached = (
        frame["actual_daily_max_c"] == frame["max_so_far_c"]
    )
    return {
        "decision_time": report["decision_time"],
        "selected_fusion": report["selected_fusion"],
        "validation": report["validation"],
        "test": report["test"],
        "test_persistence": {
            "mae_c": float(persistence_error.mean()),
            "daily_max_already_reached_days": int(already_reached.sum()),
            "daily_max_already_reached_ratio": float(already_reached.mean()),
        },
        "test_integer_fusion": {
            "exact_days": int((integer_error == 0).sum()),
            "exact_ratio": float((integer_error == 0).mean()),
            "within_1c_days": int((integer_error <= 1).sum()),
            "within_1c_ratio": float((integer_error <= 1).mean()),
            "within_2c_days": int((integer_error <= 2).sum()),
            "within_2c_ratio": float((integer_error <= 2).mean()),
            "integer_mae_c": float(integer_error.mean()),
        },
        "artifacts": {
            "report": str(report_path.resolve()),
            "predictions": str(predictions_path.resolve()),
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--report-dir", type=Path, required=True)
    parser.add_argument("--prefix", required=True)
    parser.add_argument("--hours", type=int, nargs="+", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    comparison = {}
    for hour in args.hours:
        report_path, predictions_path = artifact_paths(
            args.report_dir, args.prefix, hour
        )
        comparison[str(hour)] = summarize(
            report_path, predictions_path
        )
    output = {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "selection_rule": (
            "The shared base models use 2016-2023 training data. "
            "Hour-specific candidates and weights are selected independently "
            "with 2024 validation data; 2025 is evaluation only."
        ),
        "hours": comparison,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = args.output.with_suffix(args.output.suffix + ".tmp")
    temporary.write_text(
        json.dumps(output, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    temporary.replace(args.output)
    print(json.dumps(output, ensure_ascii=False, indent=2))
