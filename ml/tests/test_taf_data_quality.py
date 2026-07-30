import json
from pathlib import Path

import pandas as pd

from zbaa_tmax.config import load_config


PROJECT_ROOT = Path(__file__).resolve().parents[1]


def test_taf_daily_table_is_complete_aligned_and_causal():
    config = load_config(PROJECT_ROOT / "configs" / "zbaa.json")
    taf = pd.read_csv(config.data.taf_daily_12h_csv)
    hourly = pd.read_csv(
        config.data.processed_csv,
        usecols=["local_date", "local_hour"],
        low_memory=False,
    )
    metar_dates = hourly.loc[hourly["local_hour"] == 12, "local_date"]

    assert len(taf) == 3652
    assert taf["local_date"].is_unique
    assert set(taf["local_date"]) == set(metar_dates)
    assert taf["taf_available"].eq(1).all()
    assert taf["taf_last_target_tx_c"].notna().all()

    decision = pd.to_datetime(taf["decision_time_utc"], utc=True)
    selected_issue = pd.to_datetime(
        taf["selected_taf_issued_utc"], utc=True
    )
    fallback_issue = pd.to_datetime(
        taf["taf_last_target_tx_issued_utc"], utc=True
    )
    assert (selected_issue <= decision).all()
    assert (fallback_issue <= decision).all()

    local_dates = pd.to_datetime(taf["local_date"]).dt.date
    fallback_occurrence = pd.to_datetime(
        taf["taf_last_target_tx_time_utc"], utc=True
    ).dt.tz_convert("Asia/Shanghai").dt.date
    assert (fallback_occurrence == local_dates).all()

    current_mask = taf["taf_tx_c"].notna()
    current_occurrence = pd.to_datetime(
        taf.loc[current_mask, "taf_tx_time_utc"], utc=True
    ).dt.tz_convert("Asia/Shanghai").dt.date
    assert (current_occurrence == local_dates[current_mask]).all()


def test_taf_audit_has_no_post_cutoff_selection():
    config = load_config(PROJECT_ROOT / "configs" / "zbaa.json")
    audit = json.loads(
        config.data.taf_daily_12h_audit_json.read_text(encoding="utf-8")
    )

    assert audit["raw_record_count"] == 15029
    assert audit["parse_error_counts"] == {"header_unrecognized": 4}
    assert audit["internal_issue_time_missing_count"] == 3
    assert audit["internal_issue_time_mismatch_count"] == 3
    assert audit["selected_after_cutoff_count"] == 0
    assert audit["selected_inside_propagation_buffer_count"] == 0
    assert audit["experiment_split_coverage"]["test_2025"]["current_tx"][
        "coverage"
    ] == 1.0
