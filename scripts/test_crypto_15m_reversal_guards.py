#!/usr/bin/env python3
"""Offline tests for the guarded 15m reversal experiment."""

import unittest
from datetime import datetime, timezone

from backtest_polymarket_crypto_15m_reversal_guards import replay_event


class GuardedReversalTests(unittest.TestCase):
    def setUp(self):
        self.start = 1783698300
        self.event = {
            "asset": "ETH", "event_slug": "test", "window_start_utc": datetime.fromtimestamp(self.start, timezone.utc).isoformat(),
            "window_end_utc": datetime.fromtimestamp(self.start + 900, timezone.utc).isoformat(),
            "up_token_id": "up", "down_token_id": "down", "winning_outcome": "Down", "fees_enabled": "true", "status": "ready",
        }

    def test_higher_reversal_threshold_blocks_a_lower_opposite_cross(self):
        histories = {
            ("ETH", "test", "up"): [(self.start + 720, .40), (self.start + 730, .75), (self.start + 750, .79)],
            ("ETH", "test", "down"): [(self.start + 720, .30), (self.start + 740, .40), (self.start + 750, .79)],
        }
        actions, metrics = replay_event(self.event, histories, start_minute=12, end_minute=15,
            initial_threshold_cents=75, reverse_threshold_cents=80, reversal_delay_seconds=0,
            reversal_cutoff_minute=15, max_staleness_seconds=90)
        self.assertEqual([row["outcome"] for row in actions], ["Up"])
        self.assertEqual(metrics["reverse_buy_count"], 0)

    def test_delay_requires_a_later_still_qualified_observation(self):
        histories = {
            ("ETH", "test", "up"): [(self.start + 720, .40), (self.start + 730, .75), (self.start + 800, .70)],
            ("ETH", "test", "down"): [(self.start + 720, .30), (self.start + 740, .40), (self.start + 750, .75), (self.start + 800, .75)],
        }
        actions, metrics = replay_event(self.event, histories, start_minute=12, end_minute=15,
            initial_threshold_cents=75, reverse_threshold_cents=75, reversal_delay_seconds=60,
            reversal_cutoff_minute=15, max_staleness_seconds=90)
        self.assertEqual([row["entry_kind"] for row in actions], ["initial", "reversal"])
        self.assertEqual(metrics["reverse_buy_count"], 1)
        self.assertEqual(actions[1]["entry_elapsed_minutes"], round(800 / 60, 4))

    def test_cutoff_blocks_an_otherwise_valid_reversal(self):
        histories = {
            ("ETH", "test", "up"): [(self.start + 720, .40), (self.start + 730, .75)],
            ("ETH", "test", "down"): [(self.start + 720, .30), (self.start + 840, .75)],
        }
        actions, metrics = replay_event(self.event, histories, start_minute=12, end_minute=15,
            initial_threshold_cents=75, reverse_threshold_cents=75, reversal_delay_seconds=0,
            reversal_cutoff_minute=14, max_staleness_seconds=90)
        self.assertEqual(len(actions), 1)
        self.assertEqual(metrics["reverse_buy_count"], 0)


if __name__ == "__main__":
    unittest.main()
