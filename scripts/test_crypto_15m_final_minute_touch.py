#!/usr/bin/env python3
"""Offline tests for the standalone 15m final-minute touch replay."""

import unittest
from datetime import datetime, timezone

from backtest_polymarket_crypto_15m_final_minute_touch import replay_event


class FinalMinuteTouchTests(unittest.TestCase):
    def setUp(self):
        self.start = 1783698300
        self.event = {
            "asset": "BTC", "event_slug": "test", "event_title": "test",
            "window_start_utc": datetime.fromtimestamp(self.start, timezone.utc).isoformat(),
            "window_end_utc": datetime.fromtimestamp(self.start + 900, timezone.utc).isoformat(),
            "up_token_id": "up", "down_token_id": "down", "winning_outcome": "Down",
            "fees_enabled": "true", "status": "ready",
        }

    def test_strict_mode_does_not_treat_opening_touch_as_prior_low_crossing(self):
        histories = {
            ("BTC", "test", "up"): [(self.start + 840, .60)],
            ("BTC", "test", "down"): [(self.start + 840, .40), (self.start + 870, .65)],
        }
        default = replay_event(self.event, histories, 14, 15, 60, 90)
        strict = replay_event(
            self.event, histories, 14, 15, 60, 90,
            entry_requires_below_after_window_start=True,
        )
        self.assertEqual((default["selected_outcome"], default["entry_mode"]), ("Up", "at_window_start_touch"))
        self.assertEqual((strict["selected_outcome"], strict["entry_mode"]), ("Down", "up_cross"))

    def test_strict_mode_arms_only_after_the_window_opens_and_can_rearm_later(self):
        histories = {
            # This low quote is from before 14:00 and must not arm strict mode.
            ("BTC", "test", "up"): [(self.start + 830, .50), (self.start + 850, .65)],
            ("BTC", "test", "down"): [(self.start + 840, .40)],
        }
        before_open_low = replay_event(
            self.event, histories, 14, 15, 60, 90,
            entry_requires_below_after_window_start=True,
        )
        self.assertNotEqual(before_open_low["status"], "signal")

        rearm_histories = {
            ("BTC", "test", "up"): [(self.start + 830, .70), (self.start + 850, .50), (self.start + 870, .65)],
            ("BTC", "test", "down"): [(self.start + 830, .30), (self.start + 850, .40)],
        }
        rearmed = replay_event(
            self.event, rearm_histories, 14, 15, 60, 90,
            entry_requires_below_after_window_start=True,
        )
        self.assertEqual((rearmed["selected_outcome"], rearmed["entry_mode"]), ("Up", "up_cross"))

    def test_rearm_mode_uses_opening_state_but_allows_a_later_low_to_arm(self):
        histories = {
            ("BTC", "test", "up"): [(self.start + 840, .70), (self.start + 850, .50), (self.start + 870, .65)],
            ("BTC", "test", "down"): [(self.start + 840, .30)],
        }
        legacy = replay_event(self.event, histories, 14, 15, 60, 90)
        rearmed = replay_event(
            self.event, histories, 14, 15, 60, 90,
            rearm_after_window_start=True,
        )
        self.assertNotEqual(legacy["status"], "signal")
        self.assertEqual((rearmed["selected_outcome"], rearmed["entry_mode"]), ("Up", "up_cross"))

    def test_half_minute_window_boundary_is_supported(self):
        histories = {
            ("BTC", "test", "up"): [(self.start + 749, .50), (self.start + 751, .65)],
            ("BTC", "test", "down"): [(self.start + 749, .40), (self.start + 751, .35)],
        }
        row = replay_event(self.event, histories, 12.5, 15, 60, 90)
        self.assertEqual((row["status"], row["selected_outcome"]), ("signal", "Up"))
        self.assertEqual(row["signal_elapsed_minutes"], 12.5167)


if __name__ == "__main__":
    unittest.main()
