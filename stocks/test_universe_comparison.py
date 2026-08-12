import unittest

from universe_comparison import UNIVERSE_SPEC, UNIVERSES_BY_ID


class UniverseComparisonTests(unittest.TestCase):
    def test_five_frozen_universes(self):
        self.assertEqual(len(UNIVERSE_SPEC["universes"]), 5)
        self.assertEqual(
            set(UNIVERSES_BY_ID),
            {
                "csi300",
                "csi500",
                "csi1000",
                "other_smallcap_1000",
                "chinext_ex_300_500_1000",
            },
        )

    def test_index_codes_and_st_rule_are_fixed(self):
        self.assertEqual(UNIVERSES_BY_ID["csi300"]["index_code"], "000300")
        self.assertEqual(UNIVERSES_BY_ID["csi500"]["index_code"], "000905")
        self.assertEqual(UNIVERSES_BY_ID["csi1000"]["index_code"], "000852")
        self.assertTrue(UNIVERSE_SPEC["shared_eligibility"]["exclude_st_always"])
        policy = UNIVERSE_SPEC["comparison_policy"]
        self.assertEqual(policy["feature_set"], "Alpha158")
        self.assertEqual(policy["prediction_horizon_trading_days"], 20)
        self.assertTrue(policy["reuse_same_full_market_trained_model_and_predictions"])
        self.assertFalse(policy["retrain_per_universe"])

    def test_chinext_is_non_promoting_stress_group(self):
        stress = UNIVERSES_BY_ID["chinext_ex_300_500_1000"]
        self.assertEqual(stress["role"], "stress_only")
        self.assertFalse(stress["may_replace_primary_result"])


if __name__ == "__main__":
    unittest.main()
