import unittest

import numpy as np
import pandas as pd

from prepare_alpha158_data import align_calendar, apply_factors, validate_clean


class Alpha158CleaningTests(unittest.TestCase):
    def setUp(self):
        self.raw = pd.DataFrame(
            {
                "instrument": ["sh600001", "sh600001"],
                "date": pd.to_datetime(["2026-01-05", "2026-01-07"]),
                "open": [10.0, 5.1],
                "high": [11.0, 5.3],
                "low": [9.0, 5.0],
                "close": [10.0, 5.2],
                "volume": [1000.0, 2000.0],
                "amount": [10000.0, 10400.0],
                "turnover_rate": [1.0, 2.0],
            }
        )
        self.factors = pd.DataFrame(
            {
                "date": pd.to_datetime(["1900-01-01", "2026-01-07"]),
                "hfq_factor": [1.0, 2.0],
            }
        )

    def test_adjustment_removes_split_jump(self):
        result = apply_factors(self.raw, self.factors)
        self.assertAlmostEqual(result.loc[0, "close"], 1.0)
        self.assertAlmostEqual(result.loc[1, "close"], 1.04)
        self.assertAlmostEqual(result.loc[1, "change"], 0.04)
        self.assertAlmostEqual(result.loc[0, "vwap"], 1.0)
        self.assertAlmostEqual(result.loc[1, "vwap"], 1.04)

    def test_calendar_gap_is_marked_paused(self):
        adjusted = apply_factors(self.raw, self.factors)
        calendar = pd.date_range("2026-01-05", "2026-01-07", freq="D", name="date")
        result = align_calendar(adjusted, calendar, "sh600001")
        gap = result.loc[result["date"] == pd.Timestamp("2026-01-06")].iloc[0]
        self.assertEqual(gap["paused"], 1)
        self.assertTrue(np.isnan(gap["close"]))
        self.assertEqual(result["symbol"].unique().tolist(), ["SH600001"])
        self.assertEqual(validate_clean(result, "sh600001"), [])


if __name__ == "__main__":
    unittest.main()
