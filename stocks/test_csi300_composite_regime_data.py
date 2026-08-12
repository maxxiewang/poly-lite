from __future__ import annotations

import numpy as np
import pandas as pd

from build_csi300_composite_regime_data import build_state


def test_composite_state_is_prefix_invariant():
    dates = pd.bdate_range("2020-01-02", periods=420)
    close = 100.0 * np.exp(np.linspace(0.0, 0.25, len(dates)) + 0.02 * np.sin(np.arange(len(dates)) / 8))
    index = pd.DataFrame({"date": dates, "close": close})
    rows = []
    for number, symbol in enumerate(["SH600000", "SH600001", "SH600002"]):
        stock_close = close * (1.0 + 0.01 * number + 0.01 * np.sin(np.arange(len(dates)) / (5 + number)))
        change = pd.Series(stock_close).pct_change().fillna(0.0).to_numpy()
        for date, price, daily_change in zip(dates, stock_close, change):
            rows.append(
                {
                    "instrument": symbol,
                    "datetime": date,
                    "close": price,
                    "change": daily_change,
                    "limit_rate": 0.095,
                    "paused": 0.0,
                }
            )
    prices = pd.DataFrame(rows)
    grouped = prices.groupby("instrument", sort=False)
    prices["ma20"] = grouped["close"].transform(lambda x: x.rolling(20, min_periods=20).mean())
    prices["ma60"] = grouped["close"].transform(lambda x: x.rolling(60, min_periods=60).mean())

    full = build_state(index, index, prices, str(dates[300].date()), str(dates[-1].date()))
    cutoff = dates[380]
    truncated = build_state(
        index[index.date <= cutoff],
        index[index.date <= cutoff],
        prices[prices.datetime <= cutoff],
        str(dates[300].date()),
        str(cutoff.date()),
    )

    columns = ["composite_score", "target_exposure", "breadth_ma20", "vol_percentile252"]
    pd.testing.assert_frame_equal(
        full.loc[full.date <= cutoff, ["date", *columns]].reset_index(drop=True),
        truncated[["date", *columns]].reset_index(drop=True),
    )
