#!/usr/bin/env python3
"""Offline behavioural tests for the Qingdao hybrid threshold replay."""

from __future__ import annotations

import unittest
from datetime import date, datetime, time
from pathlib import Path
import sys
from zoneinfo import ZoneInfo


sys.path.insert(0, str(Path(__file__).resolve().parent))
from backtest_polymarket_weather_hybrid_threshold_grid import (  # noqa: E402
    DEFAULT_THRESHOLDS_CENTS,
    archive_audit,
    fill_signal,
    first_signal_after,
    monitor_cutoff,
    panel_at,
    process_archived_event,
    selected_detail_rows,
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

    def test_closed_time_price_is_not_a_later_signal(self) -> None:
        histories = {
            "a": [{"t": 100, "p": 0.60}, {"t": 120, "p": 0.90}],
            "b": [{"t": 100, "p": 0.20}, {"t": 120, "p": 0.10}],
        }
        self.assertIsNone(first_signal_after(PANEL, histories, 100, 120, 0.70, 5))

    def test_monitor_cutoff_is_local_1700_or_earlier_close(self) -> None:
        zone = ZoneInfo("America/Argentina/Buenos_Aires")
        day = date(2026, 9, 14)
        local_1700 = int(datetime.combine(day, time(17), tzinfo=zone).timestamp())
        self.assertEqual(monitor_cutoff(day, zone, local_1700 + 3_600), local_1700)
        self.assertEqual(monitor_cutoff(day, zone, local_1700 - 3_600), local_1700 - 3_600)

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

    def test_archive_replay_keeps_metadata_date_for_compound_city_slug(self) -> None:
        metadata = [
            {
                "market_date": "2026-06-30",
                "event_slug": "highest-temperature-in-buenos-aires-on-june-30-2026",
                "event_start_utc": "2026-06-29T12:00:00+00:00",
                "event_closed_utc": "2026-07-01T03:00:00+00:00",
                "yes_token": "winner",
                "bucket_title": "20°C",
                "bucket_threshold": "20",
                "is_winner": "true",
            },
        ]
        rows = process_archived_event(metadata, {}, [time(10)], [67], ZoneInfo("America/Argentina/Buenos_Aires"), 300)
        self.assertEqual(rows[0]["market_date"], "2026-06-30")
        self.assertEqual(rows[0]["status"], "price_history_empty")

    def test_default_threshold_grid_is_every_cent_from_60_to_85(self) -> None:
        self.assertEqual(DEFAULT_THRESHOLDS_CENTS, ",".join(str(value) for value in range(60, 86)))

    def test_detail_output_contains_only_selected_rule_daily_replay(self) -> None:
        rows = [
            {"market_date": "2026-06-30", "checkpoint_local": "2026-06-30T12:00:00+09:00", "threshold_cents": 70},
            {"market_date": "2026-06-30", "checkpoint_local": "2026-06-30T12:05:00+09:00", "threshold_cents": 70},
            {"market_date": "2026-07-01", "checkpoint_local": "2026-07-01T12:00:00+09:00", "threshold_cents": 70},
        ]
        selected = {"checkpoint_local": "12:00", "threshold_cents": 70}
        self.assertEqual(selected_detail_rows(rows, selected), [rows[0], rows[2]])

    def test_archive_audit_derives_matching_manifest_name(self) -> None:
        with self.subTest("without manifest"):
            markets = Path("/tmp/polymarket_tokyo_temperature_markets_closed_time_full.csv")
            audit = archive_audit(markets, Path("/tmp/polymarket_tokyo_temperature_price_history_1m_closed_time_full.csv"))
            self.assertEqual(audit["manifest"], "not_found")


if __name__ == "__main__":
    unittest.main()
