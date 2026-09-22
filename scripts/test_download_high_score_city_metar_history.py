#!/usr/bin/env python3
"""Offline unit tests for the score>=4 historical METAR collector."""

from __future__ import annotations

import unittest
from datetime import date
from pathlib import Path
import sys


sys.path.insert(0, str(Path(__file__).resolve().parent))
from download_high_score_city_metar_history import (  # noqa: E402
    CITY_BY_ID,
    PRIMARY_CITIES,
    parse_city_ids,
    parse_iem_rows,
    raw_temperature_c,
    source_url,
    subtract_calendar_years,
)


class DownloadHistoricalMetarTests(unittest.TestCase):
    def test_primary_catalogue_contains_thirteen_unique_cities(self) -> None:
        self.assertEqual(len(PRIMARY_CITIES), 13)
        self.assertEqual(len(CITY_BY_ID), 13)
        self.assertEqual(CITY_BY_ID[49].airport_code, "ZSQD")

    def test_source_url_is_global_asos_and_has_exclusive_end_date(self) -> None:
        url = source_url(CITY_BY_ID[49], date(2023, 9, 22), date(2026, 9, 22))
        self.assertIn("station=ZSQD", url)
        self.assertIn("network=ASOS", url)
        self.assertIn("year2=2026", url)
        self.assertIn("day2=22", url)
        self.assertIn("report_type=3", url)
        self.assertIn("report_type=4", url)

    def test_raw_temperature_handles_negative_celsius(self) -> None:
        self.assertEqual(raw_temperature_c("KORD 010000Z 18005KT 10SM M03/M09 A3010"), -3)
        self.assertIsNone(raw_temperature_c("KORD 010000Z 18005KT 10SM"))

    def test_csv_parser_preserves_raw_report_and_uses_tmpf_fallback(self) -> None:
        payload = "".join([
            "station,valid,tmpf,metar\n",
            "ZSQD,2026-09-01 00:00,75.2,ZSQD 010000Z 02005MPS CAVOK 24/17 Q1014 NOSIG\n",
            "ZSQD,2026-09-01 01:00,78.8,ZSQD 010100Z 02007MPS CAVOK //// Q1014 NOSIG\n",
            "OTHER,2026-09-01 01:00,80.0,OTHER 010100Z 00000KT 25/10 Q1010\n",
        ])
        rows = parse_iem_rows(payload, CITY_BY_ID[49])
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["temp_c"], 24)
        self.assertEqual(rows[0]["temp_source"], "raw_metar")
        self.assertAlmostEqual(rows[1]["temp_c"], 26.0)
        self.assertEqual(rows[1]["temp_source"], "iem_tmpf")
        self.assertEqual(rows[0]["observed_at_utc"], "2026-09-01T00:00:00Z")

    def test_csv_parser_uses_raw_icao_when_iem_uses_us_three_letter_code(self) -> None:
        payload = "".join([
            "station,valid,tmpf,metar\n",
            "ORD,2026-09-01 00:51,71.0,KORD 010051Z 08006KT 10SM SCT065 22/17 A3015\n",
        ])
        rows = parse_iem_rows(payload, CITY_BY_ID[30])
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["station"], "KORD")
        self.assertEqual(rows[0]["temp_c"], 22)

    def test_leap_day_year_subtraction_and_explicit_city_selection(self) -> None:
        self.assertEqual(subtract_calendar_years(date(2024, 2, 29), 1), date(2023, 2, 28))
        self.assertEqual([city.city_id for city in parse_city_ids([49, 3])], [49, 3])
        with self.assertRaises(ValueError):
            parse_city_ids([999])


if __name__ == "__main__":
    unittest.main()
