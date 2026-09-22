#!/usr/bin/env python3
"""Offline tests for Qingdao's pre-14:00 descriptive rule matrix."""

from __future__ import annotations

from pathlib import Path
import sys
import unittest


sys.path.insert(0, str(Path(__file__).resolve().parent))
from mine_qingdao_autumn_1500_rules import FEATURE_LABELS, add_pre_1400_features, evaluate_rule  # noqa: E402


def fixture_day() -> dict:
    hourly = {
        f"{hour:02}:00": {"temp_c": 15.0, "raw_text": "ZSQD 010000Z 02003MPS CAVOK 15/06 Q1018 NOSIG"}
        for hour in range(24)
    }
    hourly["10:00"]["temp_c"] = 16.0
    hourly["12:00"]["temp_c"] = 18.0
    hourly["13:00"]["temp_c"] = 19.0
    hourly["14:00"]["temp_c"] = 19.0
    return {"date": "2026-09-01", "hourly": hourly, "target_first_daily_high_at_1500": True}


class QingdaoRuleMatrixTests(unittest.TestCase):
    def test_pre_1400_temperature_shape_uses_only_prior_hours(self) -> None:
        day = fixture_day()
        add_pre_1400_features(day)
        self.assertEqual(day["features"]["12_to_14_shape"], "rise_then_plateau")
        self.assertEqual(day["features"]["13_to_14_trend"], "flat")
        self.assertEqual(day["features"]["12_to_14_dewpoint_spread_trend"], "flat")
        self.assertEqual(day["features"]["14_is_max_so_far"], "yes")

    def test_rule_metrics_include_every_matching_date_and_target_hit(self) -> None:
        first = fixture_day()
        add_pre_1400_features(first)
        second = fixture_day()
        second["date"] = "2026-09-02"
        second["target_first_daily_high_at_1500"] = False
        add_pre_1400_features(second)
        conditions = (("12_to_14_shape", "rise_then_plateau"),)
        result = evaluate_rule([first, second], conditions, total_targets=1)
        self.assertEqual(result["trigger_days"], 2)
        self.assertEqual(result["target_hits"], 1)
        self.assertEqual(result["target_dates"], ["2026-09-01"])
        self.assertEqual(result["rule"], f"{FEATURE_LABELS['12_to_14_shape']}=rise_then_plateau")


if __name__ == "__main__":
    unittest.main()
