from datetime import datetime, timezone

import pandas as pd

from zbaa_tmax.taf import build_daily_taf_features, parse_taf
from zbaa_tmax.train_taf_fusion import TAF_FEATURE_COLUMNS, select_fusion


def utc(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def test_modern_and_legacy_tx_formats_resolve_to_the_forecast_day():
    modern = parse_taf(
        "TAF ZBAA 010330Z 0106/0206 CAVOK TX06/0107Z TNM06/0123Z=",
        utc("2016-01-01T03:30:00Z"),
        "ROUTINE",
    )
    legacy = parse_taf(
        "TAF ZBAA 260320Z 260606 CAVOK TX02/07Z TNM08/21Z=",
        utc("2016-01-26T03:20:00Z"),
        "ROUTINE",
    )

    assert modern.usable
    assert modern.temperatures[0].occurrence_utc == utc(
        "2016-01-01T07:00:00Z"
    )
    assert legacy.usable
    assert legacy.valid_end_utc == utc("2016-01-27T06:00:00Z")
    assert legacy.temperatures[0].occurrence_utc == utc(
        "2016-01-26T07:00:00Z"
    )


def test_zspd_taf_is_supported_and_station_mismatch_is_rejected():
    raw = "TAF ZSPD 010330Z 0106/0206 CAVOK TX30/0107Z="
    report = parse_taf(
        raw,
        utc("2024-07-01T03:30:00Z"),
        "ROUTINE",
        expected_station="ZSPD",
    )
    mismatch = parse_taf(
        raw,
        utc("2024-07-01T03:30:00Z"),
        "ROUTINE",
        expected_station="ZBAA",
    )

    assert report.usable
    assert mismatch.parse_error == "header_unrecognized"
    assert not mismatch.usable


def test_post_cutoff_amendment_is_never_selected():
    routine = parse_taf(
        "TAF ZBAA 010330Z 0106/0206 CAVOK TX30/0107Z=",
        utc("2024-07-01T03:30:00Z"),
        "ROUTINE",
    )
    after_cutoff = parse_taf(
        "TAF AMD ZBAA 010410Z 0106/0206 CAVOK TX20/0107Z=",
        utc("2024-07-01T04:10:00Z"),
        "AMD",
    )

    daily = build_daily_taf_features(
        [routine, after_cutoff], "2024-07-01", "2024-07-01"
    )

    assert daily.loc[0, "decision_time_utc"] == "2024-07-01T04:00:00Z"
    assert daily.loc[0, "selected_taf_issued_utc"] == "2024-07-01T03:30:00Z"
    assert daily.loc[0, "taf_tx_c"] == 30


def test_pre_cutoff_correction_supersedes_routine():
    routine = parse_taf(
        "TAF ZBAA 010330Z 0106/0206 CAVOK TX30/0107Z=",
        utc("2024-07-01T03:30:00Z"),
        "ROUTINE",
    )
    correction = parse_taf(
        "TAF COR ZBAA 010350Z 0106/0206 CAVOK TX28/0107Z=",
        utc("2024-07-01T03:50:00Z"),
        "COR",
    )

    daily = build_daily_taf_features(
        [routine, correction], "2024-07-01", "2024-07-01"
    )

    assert daily.loc[0, "selected_taf_status"] == "COR"
    assert daily.loc[0, "taf_tx_c"] == 28
    assert daily.loc[0, "taf_revision_count_before_cutoff"] == 1


def test_ogimet_and_internal_issue_time_mismatch_is_unusable():
    report = parse_taf(
        "TAF ZBAA 081503Z 0818/0924 CAVOK TX32/0905Z=",
        utc("2025-06-10T15:30:00Z"),
        "ROUTINE",
    )

    assert report.parse_error is None
    assert not report.issue_time_consistent
    assert not report.usable


def test_adding_future_reports_cannot_change_the_current_feature_row():
    routine = parse_taf(
        "TAF ZBAA 010330Z 0106/0206 CAVOK TX30/0107Z=",
        utc("2024-07-01T03:30:00Z"),
        "ROUTINE",
    )
    future = parse_taf(
        "TAF AMD ZBAA 011200Z 0106/0206 TSRA TX10/0107Z=",
        utc("2024-07-01T12:00:00Z"),
        "AMD",
    )

    before = build_daily_taf_features(
        [routine], "2024-07-01", "2024-07-01"
    )
    after = build_daily_taf_features(
        [routine, future], "2024-07-01", "2024-07-01"
    )

    pd.testing.assert_frame_equal(before, after)


def test_fusion_features_are_target_free_and_selection_uses_validation_only():
    forbidden_fragments = ("actual", "daily_max", "remaining_rise")
    assert not any(
        fragment in column
        for column in TAF_FEATURE_COLUMNS
        for fragment in forbidden_fragments
    )
    validation_actual = pd.Series([10.0, 20.0, 30.0]).to_numpy()
    validation_metar = pd.Series([11.0, 19.0, 31.0]).to_numpy()
    validation_taf = pd.Series([12.0, 18.0, 29.0]).to_numpy()
    candidates = [
        {
            "name": "candidate",
            "validation_prediction": pd.Series(
                [10.5, 20.5, 29.5]
            ).to_numpy(),
        }
    ]

    first = select_fusion(
        validation_actual,
        validation_metar,
        validation_taf,
        candidates,
    )
    # There is intentionally no test-label argument to the selection API.
    second = select_fusion(
        validation_actual,
        validation_metar,
        validation_taf,
        candidates,
    )

    assert first == second


def test_required_learned_taf_excludes_simple_and_metar_only_choices():
    actual = pd.Series([10.0, 20.0, 30.0]).to_numpy()
    metar = actual.copy()
    taf = pd.Series([12.0, 18.0, 29.0]).to_numpy()
    candidates = [
        {
            "name": "taf_aware_candidate",
            "validation_prediction": pd.Series(
                [10.5, 20.5, 29.5]
            ).to_numpy(),
        }
    ]

    selected = select_fusion(
        actual,
        metar,
        taf,
        candidates,
        require_learned_taf=True,
    )

    assert selected["kind"] == "learned_model_metar_blend"
    assert selected["candidate_name"] == "taf_aware_candidate"
    assert selected["model_weight"] >= 0.5
