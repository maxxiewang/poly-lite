#!/usr/bin/env python3
"""Offline tests for the one-entry-only hold grid."""

import unittest
from datetime import datetime, timezone

from backtest_polymarket_crypto_15m_single_entry_hold import one_entry_row


class SingleEntryHoldTests(unittest.TestCase):
    def test_only_the_first_direction_is_retained(self):
        start = 1783698300
        event = {"asset": "ETH", "event_slug": "test", "window_start_utc": datetime.fromtimestamp(start, timezone.utc).isoformat(),
            "window_end_utc": datetime.fromtimestamp(start + 900, timezone.utc).isoformat(), "up_token_id": "up",
            "down_token_id": "down", "winning_outcome": "Down", "fees_enabled": "true", "status": "ready"}
        histories = {("ETH", "test", "up"): [(start + 780, .40), (start + 790, .75), (start + 830, .10)],
                     ("ETH", "test", "down"): [(start + 780, .30), (start + 800, .40), (start + 820, .75)]}
        row, _ = one_entry_row(event, histories, start_minute=13, threshold_cents=75, max_staleness_seconds=90,
                               execution_cap_cents=90)
        self.assertEqual(row["outcome"], "Up")
        self.assertEqual(row["entry_elapsed_minutes"], round(790 / 60, 4))
        self.assertEqual(row["won"], "false")
        self.assertEqual(row["cap_eligible"], "true")


if __name__ == "__main__":
    unittest.main()
