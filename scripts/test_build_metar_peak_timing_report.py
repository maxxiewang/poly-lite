#!/usr/bin/env python3
"""Offline behavioural tests for METAR daily-high timing aggregation."""

from __future__ import annotations

from datetime import date, datetime, timezone
from pathlib import Path
import sys
import unittest
from zoneinfo import ZoneInfo


sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_metar_peak_timing_report import build_report  # noqa: E402
from download_high_score_city_metar_history import CitySpec  # noqa: E402


class MetarPeakTimingTests(unittest.TestCase):
    def test_first_peak_and_equal_peak_are_distinct_for_tied_high(self) -> None:
        city = CitySpec(900, "fixture", "Fixture", "TEST", "UTC", (0,))
        records = []
        for local_day, highs in ((date(2026, 1, 1), {14: 30}), (date(2026, 1, 2), {13: 30, 14: 30})):
            for hour in range(24):
                observed = datetime(local_day.year, local_day.month, local_day.day, hour, tzinfo=timezone.utc)
                records.append({"observed_utc": observed, "observed_local": observed.astimezone(ZoneInfo("UTC")), "temp_c": float(highs.get(hour, 20))})
        report = build_report(records, city, Path("/tmp/input.jsonl.gz"), Path("/tmp/input.manifest.json"))
        slots = {row["report_local"]: row for row in report["all_history"]["slots"]}
        self.assertEqual(report["all_history"]["complete_days"], 2)
        self.assertEqual(slots["13:00"]["first_daily_max"]["successes"], 1)
        self.assertEqual(slots["14:00"]["first_daily_max"]["successes"], 1)
        self.assertEqual(slots["14:00"]["equals_daily_max"]["successes"], 2)


if __name__ == "__main__":
    unittest.main()
