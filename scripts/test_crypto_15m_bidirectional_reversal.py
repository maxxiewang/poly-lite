#!/usr/bin/env python3
"""Offline tests for the bidirectional 15m reversal candidate replay."""

import unittest
from datetime import datetime, timezone

from backtest_polymarket_crypto_15m_bidirectional_reversal import replay_event


class BidirectionalReversalTests(unittest.TestCase):
    def setUp(self):
        self.start = 1783698300
        self.event = {
            "asset": "BTC", "event_slug": "test", "window_start_utc": datetime.fromtimestamp(self.start, timezone.utc).isoformat(),
            "window_end_utc": datetime.fromtimestamp(self.start + 900, timezone.utc).isoformat(),
            "up_token_id": "up", "down_token_id": "down", "winning_outcome": "Down", "fees_enabled": "true", "status": "ready",
        }

    def test_each_direction_enters_once_and_opposite_entry_closes_old_direction(self):
        histories = {
            ("BTC", "test", "up"): [(self.start + 720, .50), (self.start + 730, .70), (self.start + 760, .50), (self.start + 780, .70)],
            ("BTC", "test", "down"): [(self.start + 720, .30), (self.start + 740, .50), (self.start + 750, .70)],
        }
        actions, metrics = replay_event(self.event, histories, 12, 15, 70, 90)
        self.assertEqual([action["outcome"] for action in actions], ["Up", "Down"])
        self.assertEqual(metrics["buy_count"], 2)
        self.assertEqual(metrics["sell_count"], 1)
        self.assertEqual(actions[0]["status"], "closed_by_opposite_entry")
        self.assertEqual(actions[1]["status"], "settled")

    def test_same_timestamp_crossing_is_skipped_as_ambiguous(self):
        histories = {
            ("BTC", "test", "up"): [(self.start + 720, .50), (self.start + 730, .70)],
            ("BTC", "test", "down"): [(self.start + 720, .40), (self.start + 730, .70)],
        }
        actions, metrics = replay_event(self.event, histories, 12, 15, 70, 90)
        self.assertEqual(actions, [])
        self.assertEqual(metrics["ambiguous_ties"], 1)


if __name__ == "__main__":
    unittest.main()
