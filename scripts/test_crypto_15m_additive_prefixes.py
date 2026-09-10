#!/usr/bin/env python3
"""Tests for additive checkpoint prefix summaries."""

import unittest

from backtest_polymarket_crypto_15m_additive_prefixes import apply_production_direction_policy, summarize_prefixes


class AdditivePrefixTests(unittest.TestCase):
    def test_prefixes_keep_later_distinct_entries_but_remove_exact_duplicates(self) -> None:
        rows = [
            {"leg": "base", "condition_id": "a", "selected_outcome": "UP", "signal_time_utc": "1", "assumed_entry_price_cents": "75", "won": "true", "net_pnl_cents": 10, "duplicate_prior_leg": "false"},
            {"leg": "additive_11m", "condition_id": "a", "selected_outcome": "UP", "signal_time_utc": "1", "assumed_entry_price_cents": "75", "won": "true", "net_pnl_cents": 20, "duplicate_prior_leg": "true"},
            {"leg": "additive_12m", "condition_id": "a", "selected_outcome": "UP", "signal_time_utc": "2", "assumed_entry_price_cents": "75", "won": "false", "net_pnl_cents": -5, "duplicate_prior_leg": "false"},
        ]
        results = summarize_prefixes(asset="ETH", rows=rows, total_markets=1, base_minutes=[10, 11, 12, 13, 14],
                                     additive_minutes=[11, 12], threshold_cents=75, days=1)
        dedup_11 = next(row for row in results if row["scope"] == "base_plus_prefix_dedup_same_signal" and row["additive_minutes"] == "11")
        dedup_12 = next(row for row in results if row["scope"] == "base_plus_prefix_dedup_same_signal" and row["additive_minutes"] == "11,12")
        self.assertEqual(dedup_11["trade_count"], 1)
        self.assertEqual(dedup_12["trade_count"], 2)
        self.assertEqual(dedup_12["duplicate_signal_count"], 1)

    def test_production_policy_keeps_later_same_direction_but_blocks_opposite(self) -> None:
        rows = [
            {"leg": "base", "condition_id": "a", "selected_outcome": "UP", "signal_time_utc": "1", "assumed_entry_price_cents": "75"},
            {"leg": "additive_12m", "condition_id": "a", "selected_outcome": "UP", "signal_time_utc": "2", "assumed_entry_price_cents": "75"},
            {"leg": "additive_13m", "condition_id": "a", "selected_outcome": "DOWN", "signal_time_utc": "3", "assumed_entry_price_cents": "75"},
        ]
        kept, duplicates, opposites = apply_production_direction_policy(rows)
        self.assertEqual([row["leg"] for row in kept], ["base", "additive_12m"])
        self.assertEqual(duplicates, 0)
        self.assertEqual(opposites, 1)


if __name__ == "__main__":
    unittest.main()
