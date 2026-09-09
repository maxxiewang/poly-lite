"""Offline tests for skip-only 15-minute threshold fallbacks."""

import unittest
from datetime import datetime, timezone

from backtest_polymarket_crypto_15m_skip_fallback import replay_skip_fallback


class SkipFallbackTests(unittest.TestCase):
    def setUp(self) -> None:
        self.start = 1_783_698_300
        self.event = {
            "asset": "ETH", "event_slug": "test", "event_title": "test",
            "window_start_utc": datetime.fromtimestamp(self.start, timezone.utc).isoformat(),
            "window_end_utc": datetime.fromtimestamp(self.start + 900, timezone.utc).isoformat(),
            "up_token_id": "up", "down_token_id": "down", "winning_outcome": "Up",
            "fees_enabled": "true", "status": "ready",
        }

    def histories(self, up_points: list[tuple[int, float]]) -> dict[tuple[str, str, str], list[tuple[int, float]]]:
        return {
            ("ETH", "test", "up"): [(self.start + seconds, price) for seconds, price in up_points],
            ("ETH", "test", "down"): [(self.start + seconds, 1 - price) for seconds, price in up_points],
        }

    def test_first_below_threshold_owns_market_through_settlement(self) -> None:
        # 10m is below 75 and later reaches it; 11m must never replace that owner.
        row = replay_skip_fallback(
            self.event, self.histories([(590, .70), (630, .76), (670, .82)]), [10, 11, 12], 75, 90
        )
        self.assertEqual(row["status"], "signal")
        self.assertEqual(row["fallback_minute"], 10)

    def test_only_skipped_market_reaches_later_fallback(self) -> None:
        # 10m is already >=75, but it has reverted below 75 by 11m and can re-arm there.
        row = replay_skip_fallback(
            self.event, self.histories([(590, .76), (650, .70), (700, .76)]), [10, 11, 12], 75, 90
        )
        self.assertEqual(row["status"], "signal")
        self.assertEqual(row["fallback_minute"], 11)
        self.assertEqual(row["skipped_minutes"], "10")

    def test_all_minutes_at_or_above_threshold_are_skipped(self) -> None:
        row = replay_skip_fallback(
            self.event, self.histories([(590, .76), (650, .78), (710, .80)]), [10, 11, 12], 75, 90
        )
        self.assertEqual(row["status"], "skip_at_or_above_threshold_all_minutes")


if __name__ == "__main__":
    unittest.main()
