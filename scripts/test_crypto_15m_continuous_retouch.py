#!/usr/bin/env python3
"""Offline tests for continuous minute-10 threshold-touch replay."""

import unittest
from datetime import datetime, timezone

from backtest_polymarket_crypto_15m_continuous_retouch import replay_continuous_retouch


class ContinuousRetouchTests(unittest.TestCase):
    def setUp(self):
        self.start = 1783698300
        self.event = {
            "asset": "BTC", "event_slug": "test", "event_title": "test",
            "window_start_utc": datetime.fromtimestamp(self.start, timezone.utc).isoformat(),
            "window_end_utc": datetime.fromtimestamp(self.start + 900, timezone.utc).isoformat(),
            "up_token_id": "up", "down_token_id": "down", "winning_outcome": "Up",
            "fees_enabled": "true", "status": "ready",
        }

    def history(self, points):
        return {("BTC", "test", token): [(self.start + t, p if token == "up" else 1 - p) for t, p in points]
                for token in ("up", "down")}

    def test_below_threshold_waits_for_up_cross(self):
        row = replay_continuous_retouch(self.event, self.history([(590, .60), (630, .65)]), 10, 65, 90)
        self.assertEqual((row["status"], row["selected_outcome"], row["entry_mode"]), ("signal", "Up", "up_cross"))

    def test_above_threshold_waits_for_down_retouch(self):
        row = replay_continuous_retouch(self.event, self.history([(590, .70), (630, .65)]), 10, 65, 90)
        self.assertEqual((row["status"], row["selected_outcome"], row["entry_mode"]), ("signal", "Up", "down_retouch"))

    def test_initial_touch_enters_at_minute_ten(self):
        row = replay_continuous_retouch(self.event, self.history([(600, .65)]), 10, 65, 90)
        self.assertEqual(row["entry_mode"], "at_start_touch")
        self.assertEqual(row["signal_elapsed_minutes"], 10)

    def test_above_threshold_without_retouch_does_not_enter(self):
        row = replay_continuous_retouch(self.event, self.history([(590, .70), (630, .72), (700, .80)]), 10, 65, 90)
        self.assertEqual(row["status"], "never_reached_or_retouched_threshold")

    def test_above_threshold_ignores_losing_side_up_cross(self):
        # At 10m Up is the favourite at 70c.  Down later rises above 65c, but
        # the policy permits only Up's return to 65c in this branch.
        histories = {
            ("BTC", "test", "up"): [(self.start + 590, .70), (self.start + 630, .69)],
            ("BTC", "test", "down"): [(self.start + 590, .20), (self.start + 630, .66)],
        }
        row = replay_continuous_retouch(self.event, histories, 10, 65, 90)
        self.assertEqual(row["status"], "never_reached_or_retouched_threshold")

    def test_one_entry_only_when_the_original_favourite_retouches(self):
        row = replay_continuous_retouch(self.event, self.history([(590, .70), (630, .65), (700, .35)]), 10, 65, 90)
        self.assertEqual((row["selected_outcome"], row["signal_elapsed_minutes"]), ("Up", 10.5))


if __name__ == "__main__":
    unittest.main()
