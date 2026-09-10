#!/usr/bin/env python3
"""Offline tests for additive late 15-minute checkpoints."""

import unittest
from datetime import datetime, timezone

from backtest_polymarket_crypto_15m_additive_checkpoints import replay_event


class AdditiveCheckpointTests(unittest.TestCase):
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
        return {("BTC", "test", token): [(self.start + second, price if token == "up" else 1 - price) for second, price in points]
                for token in ("up", "down")}

    def test_late_checkpoints_add_legs_even_after_base_trades(self):
        # Base owns at 10m and enters at 10.5m.  Each late standalone gate is
        # allowed to create an additional order in the same event.
        legs = replay_event(self.event, self.history([(590, .60), (630, .65), (770, .60), (790, .65), (830, .60), (850, .65)]),
                            [10, 11, 12, 13, 14], [13, 14], 65, 90)
        self.assertEqual([leg for leg, _ in legs], ["base", "additive_13m", "additive_14m"])
        self.assertEqual([row["signal_elapsed_minutes"] for _, row in legs], [10.5, round(790 / 60, 4), round(850 / 60, 4)])

    def test_no_base_trade_does_not_block_an_additive_trade(self):
        legs = replay_event(self.event, self.history([(590, .70), (780, .60), (790, .65)]),
                            [10, 11, 12, 13, 14], [13], 65, 90)
        self.assertEqual([leg for leg, _ in legs], ["additive_13m"])


if __name__ == "__main__":
    unittest.main()
