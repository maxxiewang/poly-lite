import pandas as pd

from zbaa_tmax.model_agreement_audit import (
    attach_weather_to_signals,
    assess_predictions,
    first_tradable_signals,
    market_target,
    parse_prediction_arguments,
    replay_prediction_frame,
    replay_station_files,
    regime_hit_summary,
    round_half_up,
    summarize_replay,
    weather_at_decision,
    wilson_interval,
)


def test_agreement_follows_one_decimal_production_display():
    assessment = assess_predictions(32.04, 32.03)

    assert assessment.kind == "signal"
    assert assessment.display == "32.0"
    assert assessment.target_c == 32
    assert assess_predictions(32.04, 32.06).kind == "disagreed"


def test_matching_fractional_predictions_are_ignored():
    assessment = assess_predictions(36.1, 36.1)

    assert assessment.kind == "ignored"
    assert assessment.target_c is None


def test_missing_route_is_uncertainty_not_disagreement():
    assert assess_predictions(None, 32.0).kind == "ignored"
    assert assess_predictions(32.0, None).kind == "ignored"


def test_market_targets_use_half_up_rounding_in_market_unit():
    assert round_half_up(32.49) == 32
    assert round_half_up(32.5) == 33
    assert round_half_up(-2.5) == -3
    assert market_target(32, "C") == 32
    assert market_target(32, "F") == 90


def test_unknown_market_unit_is_rejected():
    try:
        market_target(32, "K")  # type: ignore[arg-type]
    except ValueError as error:
        assert "unsupported market unit" in str(error)
    else:
        raise AssertionError("unknown market unit was accepted")


def test_replay_keeps_only_whole_degree_agreement_signals():
    frame = pd.DataFrame(
        {
            "local_date": ["2025-01-01", "2025-01-02", "2025-01-03"],
            "actual_daily_max_c": [32.0, 33.0, 36.0],
            "fusion_prediction_c": [32.04, 32.04, 36.1],
            "metar_prediction_c": [32.03, 32.06, 36.1],
        }
    )

    signals = replay_prediction_frame(frame, "ZBAA", 12)

    assert len(signals) == 1
    assert signals.iloc[0]["local_date"] == "2025-01-01"
    assert bool(signals.iloc[0]["market_hit"])


def test_summary_uses_first_signal_within_trading_window_per_day():
    early = replay_prediction_frame(
        pd.DataFrame(
            {
                "local_date": ["2025-01-01"],
                "actual_daily_max_c": [33.0],
                "fusion_prediction_c": [32.0],
                "metar_prediction_c": [32.0],
            }
        ),
        "ZBAA",
        8,
    )
    first = early.copy()
    first["decision_hour"] = 9
    first["inside_trading_window"] = True
    later = first.copy()
    later["decision_hour"] = 10
    later["target_c"] = 33
    later["target_market_temperature"] = 33
    later["market_error"] = 0
    later["market_hit"] = True

    summary = summarize_replay(pd.concat([early, first, later]))
    first_rows = first_tradable_signals(pd.concat([early, first, later]))

    assert first_rows["decision_hour"].tolist() == [9]
    assert summary["all_signals"]["signals"] == 3
    assert summary["tradable_signals"]["signals"] == 2
    assert summary["first_tradable_signal_per_station_day"] == {
        "signals": 1,
        "market_hits": 0,
        "market_hit_ratio": 0.0,
    }


def test_station_replay_orders_hours_before_selecting_first_signal(tmp_path):
    columns = {
        "local_date": ["2025-01-01"],
        "actual_daily_max_c": [33.0],
        "fusion_prediction_c": [32.0],
        "metar_prediction_c": [32.0],
    }
    hour_10 = tmp_path / "hour_10.csv"
    hour_09 = tmp_path / "hour_09.csv"
    pd.DataFrame(columns).to_csv(hour_10, index=False)
    pd.DataFrame(columns).assign(
        fusion_prediction_c=33.0, metar_prediction_c=33.0
    ).to_csv(hour_09, index=False)

    paths = parse_prediction_arguments(
        [f"10={hour_10}", f"9={hour_09}"]
    )
    signals = replay_station_files(paths, "ZBAA")
    summary = summarize_replay(signals)

    assert signals["decision_hour"].tolist() == [9, 10]
    assert summary["first_tradable_signal_per_station_day"][
        "market_hit_ratio"
    ] == 1.0


def test_weather_regimes_use_only_rows_at_or_before_decision():
    hours = pd.date_range("2025-07-01T00:00:00Z", periods=9, freq="h")
    hourly = pd.DataFrame(
        {
            "hour_utc": hours,
            "local_date": ["2025-07-01"] * 9,
            "local_hour": list(range(9)),
            "has_precipitation": [0, 0, 1, 0, 0, 0, 0, 1, 0],
            "has_thunderstorm": [0, 0, 0, 0, 0, 0, 0, 1, 0],
            "has_fog_mist_haze": [0] * 9,
            "has_snow": [0] * 9,
            "relative_humidity_pct": [60, 60, 60, 60, 60, 60, 85, 90, 90],
            "ceiling_ft": [5000, 5000, 5000, 5000, 5000, 5000, 1500, 500, 500],
            "visibility_m": [9999, 9999, 9999, 9999, 9999, 9999, 4000, 1000, 1000],
            "wind_speed_mps": [2, 2, 2, 2, 2, 2, 7, 8, 8],
            "wind_gust_mps": [float("nan")] * 8 + [12],
            "qnh_hpa": [1010, 1009.5, 1009, 1008.5, 1008, 1007, 1006, 1005, 1004],
            "cloud_cover_oktas": [1] * 9,
        }
    )
    taf = pd.Series(
        {
            "taf_has_precipitation": 1,
            "taf_has_thunderstorm": 0,
            "taf_has_fog_mist_haze": 0,
            "selected_taf_status": "AMD",
            "taf_revision_count_before_cutoff": 1,
        }
    )

    weather = weather_at_decision(hourly, "2025-07-01", 6, taf)

    assert weather["observed_precipitation_6h"] is True
    assert weather["observed_thunderstorm_24h"] is False
    assert weather["humid_80pct"] is True
    assert weather["low_cloud_2000ft"] is True
    assert weather["low_visibility_5000m"] is True
    assert weather["windy_6mps"] is True
    assert weather["gusty_10mps"] is False
    assert weather["falling_pressure_2hpa_6h"] is True
    assert weather["taf_precipitation"] is True
    assert weather["taf_amended_or_corrected"] is True
    assert weather["complex_weather"] is True
    # Thunderstorm, gust, and worse later weather at hours 7–8 are not visible.
    assert weather["wind_gust_mps_at_decision"] != 12


def test_missing_taf_weather_flags_are_false():
    hourly = pd.DataFrame(
        {
            "hour_utc": pd.date_range(
                "2025-01-01T00:00:00Z", periods=7, freq="h"
            ),
            "local_date": ["2025-01-01"] * 7,
            "local_hour": list(range(7)),
            "has_precipitation": [0] * 7,
            "has_thunderstorm": [0] * 7,
            "has_fog_mist_haze": [0] * 7,
            "has_snow": [0] * 7,
            "relative_humidity_pct": [60] * 7,
            "ceiling_ft": [5000] * 7,
            "visibility_m": [9999] * 7,
            "wind_speed_mps": [2] * 7,
            "wind_gust_mps": [float("nan")] * 7,
            "qnh_hpa": [1010] * 7,
            "cloud_cover_oktas": [1] * 7,
        }
    )
    taf = pd.Series(
        {
            "taf_has_precipitation": float("nan"),
            "taf_has_thunderstorm": float("nan"),
            "taf_has_fog_mist_haze": float("nan"),
            "taf_revision_count_before_cutoff": float("nan"),
        }
    )

    weather = weather_at_decision(hourly, "2025-01-01", 6, taf)

    assert weather["taf_precipitation"] is False
    assert weather["taf_thunderstorm"] is False
    assert weather["taf_fog_mist_haze"] is False
    assert weather["taf_amended_or_corrected"] is False


def test_wilson_interval_and_regime_summary_include_uncertainty():
    lower, upper = wilson_interval(8, 10)
    assert lower is not None and upper is not None
    assert round(lower, 3) == 0.490
    assert round(upper, 3) == 0.943

    summary = regime_hit_summary(
        pd.DataFrame(
            {
                "market_hit": [True] * 8 + [False] * 2,
                "rain": [True] * 5 + [False] * 5,
            }
        ),
        ["rain"],
    )
    rain = summary.loc[summary["state"]].iloc[0]
    dry = summary.loc[~summary["state"]].iloc[0]
    assert rain["signals"] == 5 and rain["market_hits"] == 5
    assert dry["signals"] == 5 and dry["market_hits"] == 3
    assert rain["wilson_95_lower"] < rain["market_hit_ratio"]


def test_attach_weather_uses_taf_file_for_each_signal_hour(tmp_path):
    hourly = pd.DataFrame(
        {
            "hour_utc": pd.date_range(
                "2025-01-01T00:00:00Z", periods=11, freq="h"
            ),
            "local_date": ["2025-01-01"] * 11,
            "local_hour": list(range(11)),
            "has_precipitation": [0] * 11,
            "has_thunderstorm": [0] * 11,
            "has_fog_mist_haze": [0] * 11,
            "has_snow": [0] * 11,
            "relative_humidity_pct": [60] * 11,
            "ceiling_ft": [5000] * 11,
            "visibility_m": [9999] * 11,
            "wind_speed_mps": [2] * 11,
            "wind_gust_mps": [float("nan")] * 11,
            "qnh_hpa": [1010] * 11,
            "cloud_cover_oktas": [1] * 11,
        }
    )
    hour_09 = tmp_path / "taf_09.csv"
    hour_10 = tmp_path / "taf_10.csv"
    pd.DataFrame(
        {
            "local_date": ["2025-01-01"],
            "taf_has_precipitation": [1],
            "taf_has_thunderstorm": [0],
            "taf_has_fog_mist_haze": [0],
            "selected_taf_status": ["ROUTINE"],
            "taf_revision_count_before_cutoff": [0],
        }
    ).to_csv(hour_09, index=False)
    pd.DataFrame(
        {
            "local_date": ["2025-01-01"],
            "taf_has_precipitation": [0],
            "taf_has_thunderstorm": [1],
            "taf_has_fog_mist_haze": [0],
            "selected_taf_status": ["AMD"],
            "taf_revision_count_before_cutoff": [1],
        }
    ).to_csv(hour_10, index=False)
    signals = pd.DataFrame(
        {
            "station": ["TEST", "TEST"],
            "local_date": ["2025-01-01", "2025-01-01"],
            "decision_hour": [9, 10],
            "market_hit": [True, False],
        }
    )

    enriched = attach_weather_to_signals(
        signals, hourly, {9: hour_09, 10: hour_10}
    )

    assert bool(enriched.iloc[0]["taf_precipitation"])
    assert not bool(enriched.iloc[0]["taf_thunderstorm"])
    assert bool(enriched.iloc[1]["taf_thunderstorm"])
    assert bool(enriched.iloc[1]["taf_amended_or_corrected"])
