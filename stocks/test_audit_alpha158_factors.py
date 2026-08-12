import unittest

import numpy as np
import pandas as pd

from audit_alpha158_factors import (
    aggregate_daily_history,
    classify_factors,
    daily_factor_statistics,
    vector_pearson,
)


class FactorAuditTests(unittest.TestCase):
    def test_vector_pearson_finds_both_directions(self):
        y = np.arange(10, dtype=float)
        x = np.column_stack([y, -y])
        result = vector_pearson(x, y)
        np.testing.assert_allclose(result, [1.0, -1.0])

    def test_daily_statistics_detect_predictive_feature(self):
        dates = np.repeat([20200102, 20200103, 20200106], 30)
        label = np.tile(np.arange(30, dtype=float), 3)
        features = np.column_stack([label, np.ones(len(label))]).astype("float32")
        result, daily = daily_factor_statistics(features, label.astype("float32"), dates)
        self.assertAlmostEqual(result["rank_ic"][0], 1.0, places=6)
        self.assertTrue(np.isnan(result["rank_ic"][1]))
        annual = aggregate_daily_history(daily, ["A", "B"], 2020)
        self.assertEqual(annual["evaluation_days"].iloc[0], 3)

    def test_redundant_feature_keeps_stronger_representative(self):
        rows = []
        for year in range(2017, 2022):
            rows.extend(
                [
                    {"year": year, "feature": "A", "coverage": 1.0, "rank_ic": 0.03,
                     "rank_icir": 0.4, "quintile_spread": 0.02},
                    {"year": year, "feature": "B", "coverage": 1.0, "rank_ic": 0.02,
                     "rank_icir": 0.3, "quintile_spread": 0.01},
                ]
            )
        history = pd.DataFrame(rows)
        correlations = pd.DataFrame([[1.0, 0.95], [0.95, 1.0]], index=["A", "B"], columns=["A", "B"])
        importance = pd.DataFrame(
            {"feature": ["A", "B"], "gain_share": [0.6, 0.4], "split_share": [0.5, 0.5]}
        )
        result = classify_factors(history, correlations, importance).set_index("feature")
        self.assertEqual(result.loc["A", "category"], "core")
        self.assertEqual(result.loc["B", "category"], "redundant")
        self.assertEqual(result.loc["B", "redundant_with"], "A")

    def test_high_model_gain_prevents_univariate_rejection(self):
        history = pd.DataFrame(
            [
                {"year": year, "feature": "X", "coverage": 1.0, "rank_ic": 0.001,
                 "rank_icir": 0.01, "quintile_spread": 0.0}
                for year in range(2017, 2022)
            ]
        )
        correlation = pd.DataFrame([[1.0]], index=["X"], columns=["X"])
        importance = pd.DataFrame(
            {"feature": ["X"], "gain_share": [0.02], "split_share": [0.01]}
        )
        result = classify_factors(history, correlation, importance).set_index("feature")
        self.assertEqual(result.loc["X", "category"], "conditional")
        self.assertEqual(result.loc["X", "reason"], "weak_univariate_but_model_interaction_evidence")


if __name__ == "__main__":
    unittest.main()
