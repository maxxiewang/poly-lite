import csv
from pathlib import Path

import pytest

from zbaa_tmax.config import load_config
from zbaa_tmax.prepare import read_raw, validate_rows


ROOT = Path(__file__).resolve().parents[1]


def test_processed_zbaa_dataset_is_hourly_causal_and_consistent() -> None:
    config = load_config(ROOT / "configs" / "zbaa.json")
    if not config.data.processed_csv.exists():
        pytest.skip("Run zbaa-prepare before validating the processed CSV")
    with config.data.processed_csv.open("r", encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))

    for row in rows:
        for key in (
            "source_report_fresh",
            "lookback_complete",
            "future_curve_complete",
            "primary_training_eligible",
        ):
            row[key] = int(row[key])
        for key in (
            "off_schedule_reports_last_hour",
            "reports_last_hour",
        ):
            row[key] = int(row[key])

    validation = validate_rows(config, rows)
    assert validation["passed"]
    assert validation["counts"]["rows"] == 87648
    assert validation["counts"]["primary_training_eligible_rows"] > 87000
    assert validation["checks"]["future_label_shift_violations"] == 0
    assert validation["checks"]["label_invariant_violations"] == 0
    assert validation["checks"]["source_after_anchor"] == 0


def test_raw_source_remains_immutable_after_prepare() -> None:
    config = load_config(ROOT / "configs" / "zbaa.json")
    assert config.data.raw_csv.exists()
    assert len(read_raw(config.data.raw_csv)) == 175715
