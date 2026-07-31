import pandas as pd

from zbaa_tmax.run_unified_season_experiment import add_season_features


def test_season_features_are_calendar_only_and_cycle_correctly():
    base = pd.DataFrame({"safe_weather_feature": [1.0, 2.0, 3.0, 4.0]})
    dates = pd.Series(
        ["2025-01-15", "2025-04-15", "2025-07-15", "2025-10-15"]
    )
    result = add_season_features(base, dates)

    assert result["month_01"].tolist() == [1, 0, 0, 0]
    assert result["month_07"].tolist() == [0, 0, 1, 0]
    assert result[["season_0", "season_1", "season_2", "season_3"]].values.tolist() == [
        [1, 0, 0, 0],
        [0, 1, 0, 0],
        [0, 0, 1, 0],
        [0, 0, 0, 1],
    ]
    assert not any(
        fragment in column
        for column in result.columns
        for fragment in ("actual", "daily_max", "remaining_rise")
    )
