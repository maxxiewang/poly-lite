from pathlib import Path

from zbaa_tmax.audit import audit_raw
from zbaa_tmax.config import load_config


ROOT = Path(__file__).resolve().parents[1]


def test_raw_zbaa_dataset_passes_quality_gates() -> None:
    config = load_config(ROOT / "configs" / "zbaa.json")
    report = audit_raw(config)

    assert report["overall_status"] == "PASS_WITH_WARNINGS"
    assert not report["failed_gates"]
    assert report["source"]["sha256"] == config.data.raw_sha256
    assert report["coverage"]["row_count"] == 175715
    assert report["coverage"]["scheduled_completeness"] >= 0.999
    assert report["continuity"]["exact_duplicate_rows"] == 0
    assert report["continuity"]["sort_violations"] == 0
    assert report["temperature_validation"]["iem_temperature_nonmissing_rate"] >= 0.9999
    assert report["temperature_validation"]["raw_temperature_match_rate"] >= 0.9999

