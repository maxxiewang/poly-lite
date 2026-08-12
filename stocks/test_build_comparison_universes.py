import unittest

import pandas as pd

from build_comparison_universes import build_comparison_universes, is_chinext


def row(code, float_mv, amount=100.0, days=200, is_st=False, paused=False):
    return {
        "code": code,
        "float_mv": float_mv,
        "amount_244_mean": amount,
        "listing_trading_days": days,
        "is_st": is_st,
        "paused": paused,
    }


class ComparisonUniverseBuilderTests(unittest.TestCase):
    def setUp(self):
        self.memberships = {
            "csi300": ["600001.XSHG"],
            "csi500": ["600002"],
            "csi1000": ["300001.XSHE"],
        }

    def test_builds_index_other_smallcap_and_chinext_stress_groups(self):
        snapshot = pd.DataFrame(
            [
                row("600001", 500),
                row("600002", 300),
                row("300001", 200),
                row("300002", 100),
                row("301001", 90),
                row("002001", 80),
                row("002002", 70, amount=1),
            ]
        )
        result = build_comparison_universes(snapshot, self.memberships)
        self.assertEqual(result["csi300"], ["600001"])
        self.assertEqual(result["csi500"], ["600002"])
        self.assertEqual(result["csi1000"], ["300001"])
        self.assertNotIn("300001", result["other_smallcap_1000"])
        self.assertEqual(
            result["chinext_ex_300_500_1000"], ["300002", "301001"]
        )

    def test_st_suspended_and_young_stocks_are_excluded_everywhere(self):
        snapshot = pd.DataFrame(
            [
                row("600001", 500, is_st=True),
                row("600002", 300, paused=True),
                row("300001", 200, days=119),
                row("300002", 100),
            ]
        )
        result = build_comparison_universes(snapshot, self.memberships)
        self.assertEqual(result["csi300"], [])
        self.assertEqual(result["csi500"], [])
        self.assertEqual(result["csi1000"], [])
        self.assertEqual(result["chinext_ex_300_500_1000"], ["300002"])

    def test_overlapping_index_membership_is_rejected(self):
        snapshot = pd.DataFrame([row("600001", 500)])
        memberships = dict(self.memberships)
        memberships["csi500"] = ["600001"]
        with self.assertRaisesRegex(ValueError, "overlap"):
            build_comparison_universes(snapshot, memberships)

    def test_chinext_code_detection(self):
        self.assertTrue(is_chinext("300001.XSHE"))
        self.assertTrue(is_chinext("301001"))
        self.assertFalse(is_chinext("002001"))


if __name__ == "__main__":
    unittest.main()
