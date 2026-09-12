#!/usr/bin/env python3
"""Offline tests for the contrarian-rebound experiment."""

import unittest
from datetime import datetime, timezone

from backtest_polymarket_crypto_15m_contrarian_rebound import replay_event


class ContrarianReboundTests(unittest.TestCase):
    def event(self, asset: str):
        start = 1783698300
        return start, {"asset": asset, "event_slug": "test", "window_start_utc": datetime.fromtimestamp(start, timezone.utc).isoformat(),
            "window_end_utc": datetime.fromtimestamp(start + 900, timezone.utc).isoformat(), "up_token_id": "up",
            "down_token_id": "down", "winning_outcome": "Down", "fees_enabled": "true", "status": "ready"}

    def test_btc_high_cross_buys_low_opposite_and_takes_rebound_profit(self):
        start, event = self.event("BTC")
        histories = {("BTC", "test", "up"): [(start + 720, .60), (start + 730, .70)],
                     ("BTC", "test", "down"): [(start + 720, .30), (start + 740, .45)]}
        row, metrics = replay_event(event, histories, take_profit_multiple=1.5, stop_multiple=0, max_staleness_seconds=90)
        self.assertEqual(row["high_signal_outcome"], "Up")
        self.assertEqual(row["entry_outcome"], "Down")
        self.assertEqual(row["exit_kind"], "take_profit")
        self.assertEqual(metrics["eligible_low_entries"], 1)

    def test_entry_is_skipped_when_opposite_is_not_low_enough(self):
        start, event = self.event("ETH")
        histories = {("ETH", "test", "up"): [(start + 780, .60), (start + 790, .75)],
                     ("ETH", "test", "down"): [(start + 780, .30), (start + 790, .30)]}
        row, metrics = replay_event(event, histories, take_profit_multiple=2, stop_multiple=0, max_staleness_seconds=90)
        self.assertIsNone(row)
        self.assertEqual(metrics["low_price_above_cap"], 1)

    def test_stop_exits_when_low_side_falls_below_configured_fraction(self):
        start, event = self.event("BTC")
        histories = {("BTC", "test", "up"): [(start + 720, .60), (start + 730, .70)],
                     ("BTC", "test", "down"): [(start + 720, .30), (start + 740, .15)]}
        row, metrics = replay_event(event, histories, take_profit_multiple=2, stop_multiple=.5, max_staleness_seconds=90)
        self.assertEqual(row["exit_kind"], "stop")
        self.assertEqual(metrics["stop_exits"], 1)

    def test_zero_take_profit_holds_the_low_side_to_settlement(self):
        start, event = self.event("BTC")
        histories = {("BTC", "test", "up"): [(start + 720, .60), (start + 730, .70)],
                     ("BTC", "test", "down"): [(start + 720, .30), (start + 740, .90)]}
        row, metrics = replay_event(event, histories, take_profit_multiple=0, stop_multiple=0, max_staleness_seconds=90)
        self.assertEqual(row["exit_kind"], "settlement")
        self.assertEqual(metrics["take_profit_exits"], 0)


if __name__ == "__main__":
    unittest.main()
