import pandas as pd

from zbaa_tmax.model_agreement_statistics import (
    benjamini_hochberg,
    compare_station_regimes,
    fisher_exact_two_sided,
    classify_station,
    simulate_order_filters,
    metar_window_filter_rows,
)


def test_fisher_exact_matches_known_scipy_example():
    assert abs(fisher_exact_two_sided(1, 9, 11, 3) - 0.002759456) < 1e-8


def test_bh_adjustment_is_monotone_in_ranked_order():
    adjusted = benjamini_hochberg([0.01, 0.04, 0.03, 0.20])
    assert adjusted == [0.04, 0.05333333333333334, 0.05333333333333334, 0.2]


def test_small_condition_group_is_not_formally_tested():
    frame = pd.DataFrame(
        {
            "market_hit": [True] * 80 + [False] * 20,
            **{
                name: ([True] * 10 + [False] * 90)
                for name in __import__(
                    "zbaa_tmax.model_agreement_audit", fromlist=["WEATHER_REGIME_COLUMNS"]
                ).WEATHER_REGIME_COLUMNS
            },
        }
    )
    result = compare_station_regimes("ZBAA", frame, minimum_group_size=30)

    assert not result["eligible_for_test"].any()
    assert result["fisher_p_value"].isna().all()
    assert result.iloc[0]["city_name_cn"] == "北京"
    assert result.iloc[0]["condition_sample_ratio"] == 0.10


def test_station_classification_requires_adjusted_significance_and_effect_size():
    base = pd.Series(
        {
            "hit_ratio_difference": -0.08,
            "fisher_p_value": 0.001,
            "bh_adjusted_p_value": 0.02,
        }
    )
    assert classify_station(base) == "候选禁用城市"
    adjusted = base.copy()
    adjusted["bh_adjusted_p_value"] = 0.20
    assert classify_station(adjusted) == "重点观察城市"
    small_effect = base.copy()
    small_effect["hit_ratio_difference"] = -0.03
    assert classify_station(small_effect) == "未发现整体负面证据"


def test_order_filter_reports_removed_winners_and_losers():
    frame = pd.DataFrame(
        {
            "market_hit": [True, True, False, False, True],
            "observed_precipitation_6h": [True, False, True, False, False],
            "observed_thunderstorm_24h": [False] * 5,
            "taf_precipitation": [False] * 5,
            "taf_thunderstorm": [False] * 5,
            "humid_80pct": [False] * 5,
        }
    )

    result = simulate_order_filters("ZBAA", frame)
    rain = result.loc[result["filter"].eq("observed_precipitation_6h")].iloc[0]
    combined = result.loc[result["filter"].eq("any_of_five")].iloc[0]
    metar_weather = result.loc[
        result["filter"].eq("metar_precip_or_thunder")
    ].iloc[0]

    assert rain["removed_signals"] == 2
    assert rain["removed_hits"] == 1
    assert rain["removed_misses"] == 1
    assert rain["filtered_hit_ratio"] == 2 / 3
    assert combined["filtered_signals"] == 3
    assert metar_weather["removed_signals"] == 2


def test_metar_window_filters_do_not_use_future_weather():
    hourly = pd.DataFrame(
        {
            "local_date": ["2025-01-01"] * 5,
            "local_hour": [8, 9, 10, 11, 12],
            "has_precipitation": [1, 0, 0, 0, 1],
            "has_thunderstorm": [0, 0, 0, 1, 0],
        }
    )
    signals = pd.DataFrame(
        {
            "local_date": ["2025-01-01"],
            "decision_hour": [10],
            "market_hit": [False],
        }
    )

    result = metar_window_filter_rows("ZBAA", signals, hourly)

    current = result.query("window_hours == 1 and weather_kind == 'precip_or_thunder'").iloc[0]
    trailing = result.query("window_hours == 3 and weather_kind == 'precip_or_thunder'").iloc[0]
    assert current["removed_signals"] == 0
    assert trailing["removed_signals"] == 1


def test_unrelated_repeated_local_hour_does_not_break_window_join():
    hourly = pd.DataFrame(
        {
            "local_date": ["2025-10-26", "2025-10-26", "2025-10-26"],
            "local_hour": [2, 2, 10],
            "has_precipitation": [0, 0, 1],
            "has_thunderstorm": [0, 0, 0],
        }
    )
    signals = pd.DataFrame(
        {
            "local_date": ["2025-10-26"],
            "decision_hour": [10],
            "market_hit": [True],
        }
    )

    result = metar_window_filter_rows("LEMD", signals, hourly)

    current = result.query("window_hours == 1 and weather_kind == 'precipitation'").iloc[0]
    assert current["removed_signals"] == 1
