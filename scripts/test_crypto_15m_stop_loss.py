#!/usr/bin/env python3
"""Offline tests for the 15-minute stop-loss replay."""

import unittest
from datetime import datetime, timezone

from backtest_polymarket_crypto_15m_stop_loss import replay_stop_loss


class StopLossReplayTests(unittest.TestCase):
    def setUp(self) -> None:
        self.start = 1_783_698_300
        self.event = {
            "asset": "BTC", "event_slug": "test", "event_title": "test",
            "window_start_utc": datetime.fromtimestamp(self.start, timezone.utc).isoformat(),
            "window_end_utc": datetime.fromtimestamp(self.start + 900, timezone.utc).isoformat(),
            "up_token_id": "up", "down_token_id": "down", "winning_outcome": "Up",
            "fees_enabled": "true", "status": "ready",
        }
        self.histories = {
            ("BTC", "test", "up"): [(self.start + 590, .60), (self.start + 630, .66), (self.start + 670, .54)],
            ("BTC", "test", "down"): [(self.start + 590, .40), (self.start + 630, .34), (self.start + 670, .46)],
        }

    def test_stop_exits_once_at_the_first_later_touch_and_records_a_recovered_winner(self) -> None:
        row = replay_stop_loss(self.event, self.histories, [10, 11, 12, 13, 14], [65] * 5, 60, 55, "stop")
        self.assertEqual(row["status"], "signal")
        self.assertEqual(row["exit_status"], "stopped_out")
        self.assertEqual(row["assumed_exit_price_cents"], 55)
        self.assertEqual(row["stopped_would_have_won"], "true")
        self.assertAlmostEqual(float(row["net_pnl_cents"]), -13.325)

    def test_no_stop_keeps_the_original_settlement_pnl(self) -> None:
        row = replay_stop_loss(self.event, self.histories, [10, 11, 12, 13, 14], [65] * 5, 60, None, "stop")
        self.assertEqual(row["exit_status"], "settled")
        self.assertAlmostEqual(float(row["net_pnl_cents"]), 33.4075)

    def test_observed_stop_fill_uses_the_first_recorded_price_below_the_stop(self) -> None:
        row = replay_stop_loss(self.event, self.histories, [10, 11, 12, 13, 14], [65] * 5, 60, 55, "observed")
        self.assertEqual(row["observed_exit_price_cents"], 54.0)
        self.assertEqual(row["assumed_exit_price_cents"], 54.0)
        self.assertAlmostEqual(float(row["net_pnl_cents"]), -14.3313)


if __name__ == "__main__":
    unittest.main()
