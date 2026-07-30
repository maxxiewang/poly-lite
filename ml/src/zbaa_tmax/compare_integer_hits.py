"""Compare integer-degree hit rates for TAF and fusion predictions."""

from __future__ import annotations

import argparse
import json
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

import numpy as np
import pandas as pd


def round_half_up(value: float) -> int:
    """Round to an integer with .5 away from zero."""
    return int(
        Decimal(str(float(value))).quantize(
            Decimal("1"), rounding=ROUND_HALF_UP
        )
    )


def hit_metrics(actual: np.ndarray, predicted: np.ndarray) -> dict[str, object]:
    difference = predicted - actual
    absolute = np.abs(difference)
    count = len(actual)

    def item(mask: np.ndarray) -> dict[str, object]:
        hits = int(mask.sum())
        return {
            "days": hits,
            "total_days": count,
            "ratio": hits / count,
        }

    return {
        "exact_hit": item(absolute == 0),
        "within_1c": item(absolute <= 1),
        "within_2c": item(absolute <= 2),
        "at_least_3c_error": item(absolute >= 3),
        "integer_mae_c": float(absolute.mean()),
        "integer_bias_c": float(difference.mean()),
        "signed_error_counts": {
            str(int(value)): int((difference == value).sum())
            for value in sorted(np.unique(difference))
        },
    }


def run(input_csv: Path, output_json: Path) -> dict[str, object]:
    frame = pd.read_csv(input_csv)
    required = {
        "actual_daily_max_c",
        "taf_raw_tx_c",
        "taf_operational_prediction_c",
        "fusion_prediction_c",
    }
    missing = required.difference(frame.columns)
    if missing:
        raise ValueError(f"Prediction columns missing: {sorted(missing)}")

    rounded = {
        column: frame[column].map(round_half_up).to_numpy(dtype=int)
        for column in required
    }
    actual = rounded["actual_daily_max_c"]
    taf = rounded["taf_raw_tx_c"]
    fusion = rounded["fusion_prediction_c"]
    report: dict[str, object] = {
        "rounding_rule": "ROUND_HALF_UP; 21.5 -> 22 and -0.5 -> -1",
        "source_csv": str(input_csv.resolve()),
        "count": len(frame),
        "actual_labels_non_integer_before_rounding": int(
            (
                np.abs(
                    frame["actual_daily_max_c"].to_numpy()
                    - np.round(frame["actual_daily_max_c"].to_numpy())
                )
                > 1e-9
            ).sum()
        ),
        "methods": {
            "taf_raw_tx": hit_metrics(actual, taf),
            "taf_with_observed_max_lower_bound": hit_metrics(
                actual, rounded["taf_operational_prediction_c"]
            ),
            "complex_fusion": hit_metrics(actual, fusion),
        },
        "paired_exact_hits": {
            "both_exact": int(((taf == actual) & (fusion == actual)).sum()),
            "fusion_only_exact": int(
                ((fusion == actual) & (taf != actual)).sum()
            ),
            "taf_only_exact": int(
                ((taf == actual) & (fusion != actual)).sum()
            ),
            "neither_exact": int(
                ((taf != actual) & (fusion != actual)).sum()
            ),
        },
        "paired_absolute_error": {
            "fusion_closer_days": int(
                (np.abs(fusion - actual) < np.abs(taf - actual)).sum()
            ),
            "taf_closer_days": int(
                (np.abs(taf - actual) < np.abs(fusion - actual)).sum()
            ),
            "tied_days": int(
                (np.abs(taf - actual) == np.abs(fusion - actual)).sum()
            ),
        },
    }
    output_json.parent.mkdir(parents=True, exist_ok=True)
    temporary = output_json.with_suffix(output_json.suffix + ".tmp")
    temporary.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    temporary.replace(output_json)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return report


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    run(args.input, args.output)


if __name__ == "__main__":
    main()
