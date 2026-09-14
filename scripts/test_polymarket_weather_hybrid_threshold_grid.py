#!/usr/bin/env python3
"""Offline behavioural tests for the Qingdao hybrid threshold replay."""

from __future__ import annotations

import unittest
from pathlib import Path
import sys
from zoneinfo import ZoneInfo


sys.path.insert(0, str(Path(__file__).resolve().parent))
from backtest_polymarket_weather_hybrid_threshold_grid import (  # noqa: E402
    fill_signal,
    first_signal_after,
    panel_at,
)


PANEL = [
    {"token": "a", "title": "24°C", "bucket_order": 24, "start_ts": 0},
    {"token": "b", "title": "25°C", "bucket_order": 25, "start_ts": 0},
]


class HybridReplayTests(unittest.TestCase):
    def test_earlier_crossing_does_not_disqualify_later_reentry(self) -> None:
        # It reached 70 before the 13:00 checkpoint, is below it at 13:00,
        # then reaches it again.  The later crossing must produce the trade.
        histories = {
            "a": [{"t": 90, "p": 0.72}, {"t": 100, "p": 0.60}, {"t": 110, "p": 0.71}],
            "b": [{"t": 90, "p": 0.20}, {"t": 100, "p": 0.30}, {"t": 110, "p": 0.25}],
        }
        at_checkpoint = panel_at(PANEL, histories, 100, 5)
        self.assertIsNotNone(at_checkpoint)
        self.assertLess(at_checkpoint[0]["price"], 0.70)
        later = first_signal_after(PANEL, histories, 100, 120, 0.70, 5)
        self.assertIsNotNone(later)
        self.assertEqual(later[0], 110)
        self.assertEqual(later[1][0]["token"], "a")

    def test_checkpoint_crossing_is_not_a_later_signal(self) -> None:
        histories = {
            "a": [{"t": 100, "p": 0.70}],
            "b": [{"t": 100, "p": 0.20}],
        }
        self.assertIsNone(first_signal_after(PANEL, histories, 100, 120, 0.70, 5))

    def test_proxy_pnl_is_settlement_minus_display_price(self) -> None:
        row: dict[str, object] = {}
        ranked = [
            {**PANEL[0], "price": 0.70, "observed_ts": 100},
            {**PANEL[1], "price": 0.20, "observed_ts": 100},
        ]
        fill_signal(row, ranked, 100, 100, "a", "24°C", ZoneInfo("Asia/Shanghai"), "checkpoint")
        self.assertEqual(row["won"], "true")
        self.assertEqual(row["proxy_pnl_cents"], 30.0)
        self.assertEqual(row["stake_proxy_pnl_usd"], 0.428571)
        fill_signal(row, ranked, 100, 100, "b", "25°C", ZoneInfo("Asia/Shanghai"), "checkpoint")
        self.assertEqual(row["won"], "false")
        self.assertEqual(row["proxy_pnl_cents"], -70.0)
        self.assertEqual(row["stake_proxy_pnl_usd"], -1.0)


if __name__ == "__main__":
    unittest.main()
