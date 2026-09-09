"""Unit tests for random-window selection; they never call the network."""

import unittest
from datetime import datetime, timezone

from run_polymarket_crypto_15m_random_window_robustness import select_window


class RandomWindowTests(unittest.TestCase):
    def test_same_seed_selects_same_complete_window(self) -> None:
        start = datetime(2025, 9, 12, tzinfo=timezone.utc)
        end = datetime(2026, 9, 9, tzinfo=timezone.utc)
        self.assertEqual(select_window(start, end, 60, 7), select_window(start, end, 60, 7))

    def test_window_is_complete_and_has_requested_length(self) -> None:
        start = datetime(2025, 9, 12, tzinfo=timezone.utc)
        end = datetime(2025, 12, 1, tzinfo=timezone.utc)
        chosen_start, chosen_end = select_window(start, end, 60, 1)
        self.assertGreaterEqual(chosen_start, start)
        self.assertLessEqual(chosen_end, end)
        self.assertEqual((chosen_end - chosen_start).days, 60)


if __name__ == "__main__":
    unittest.main()
