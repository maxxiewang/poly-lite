#!/usr/bin/env python3
"""Tests for additive checkpoint prefix summaries."""

import unittest

from backtest_polymarket_crypto_15m_additive_prefixes import summarize_prefixes


class AdditivePrefixTests(unittest.TestCase):
    def test_prefixes_keep_later_distinct_entries_but_remove_exact_duplicates(self) -> None:
        rows = [
            {"leg": "base", "won": "true", "net_pnl_cents": 10, "duplicate_prior_leg": "false"},
            {"leg": "additive_11m", "won": "true", "net_pnl_cents": 20, "duplicate_prior_leg": "true"},
            {"leg": "additive_12m", "won": "false", "net_pnl_cents": -5, "duplicate_prior_leg": "false"},
        ]
        results = summarize_prefixes(asset="ETH", rows=rows, total_markets=1, base_minutes=[10, 11, 12, 13, 14],
                                     additive_minutes=[11, 12], threshold_cents=75, days=1)
        dedup_11 = next(row for row in results if row["scope"] == "base_plus_prefix_dedup_same_signal" and row["additive_minutes"] == "11")
        dedup_12 = next(row for row in results if row["scope"] == "base_plus_prefix_dedup_same_signal" and row["additive_minutes"] == "11,12")
        self.assertEqual(dedup_11["trade_count"], 1)
        self.assertEqual(dedup_12["trade_count"], 2)
        self.assertEqual(dedup_12["duplicate_signal_count"], 1)


if __name__ == "__main__":
    unittest.main()
