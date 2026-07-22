import json
import unittest
from datetime import datetime, timedelta, timezone
from tempfile import TemporaryDirectory
from unittest.mock import patch

from nwp_metar_backtest.ingest.iem_asos import normalize_csv
from nwp_metar_backtest.ingest.open_meteo_single_runs import build_url, normalize_payload
from nwp_metar_backtest import storage


UTC = timezone.utc


class IngestTests(unittest.TestCase):
    def test_open_meteo_normalization_preserves_run_availability_delay(self) -> None:
        payload = {
            "hourly": {
                "time": ["2025-07-01T06:00", "2025-07-01T07:00"],
                "temperature_2m": [20.0, 21.5],
                "cloud_cover": [20, 30],
                "precipitation": [0, 0.2],
                "wind_speed_10m": [18, 36],
            }
        }
        run_at = datetime(2025, 7, 1, 6, tzinfo=UTC)
        rows = normalize_payload(payload, "LIMC", run_at, timedelta(hours=5))
        self.assertEqual(rows[0].run_available_at_utc, datetime(2025, 7, 1, 11, tzinfo=UTC))
        self.assertAlmostEqual(rows[1].wind_speed_mps or 0, 10.0)

    def test_open_meteo_url_uses_single_run_and_utc(self) -> None:
        url = build_url(45.63, 8.72, datetime(2025, 7, 1, 6, tzinfo=UTC))
        self.assertIn("single-runs-api.open-meteo.com", url)
        self.assertIn("run=2025-07-01T06%3A00", url)

    def test_iem_csv_normalization_converts_units_and_keeps_raw_report(self) -> None:
        csv_text = (
            "station,valid,tmpf,dwpf,drct,sknt,skyc1,skyc2,wxcodes,metar\n"
            "MIA,2025-07-01 12:53,86.0,72.0,180,10,SCT,BKN,RA,"
            "KMIA 011253Z 18010KT 6SM RA SCT020 BKN050 30/22 A3000\n"
        )
        rows = normalize_csv(csv_text, "KMIA")
        self.assertEqual(len(rows), 1)
        self.assertAlmostEqual(rows[0].temperature_c, 30.0)
        self.assertAlmostEqual(rows[0].wind_speed_mps or 0, 5.14444, places=4)
        self.assertEqual(rows[0].weather_codes, ("RA",))
        self.assertIn("KMIA", rows[0].raw_text)

    def test_iem_falls_back_to_standard_metar_temperature_group(self) -> None:
        csv_text = (
            "station,valid,tmpf,dwpf,drct,sknt,skyc1,skyc2,wxcodes,metar\n"
            "MIA,2025-07-01 12:53,null,null,180,10,SCT,BKN,RA,"
            "KMIA 011253Z 18010KT 6SM RA SCT020 BKN050 30/22 A3000\n"
        )
        rows = normalize_csv(csv_text, "KMIA")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0].temperature_c, 30.0)
        self.assertEqual(rows[0].dewpoint_c, 22.0)

    def test_raw_artifact_is_content_addressed_and_manifested(self) -> None:
        with TemporaryDirectory() as directory:
            root = __import__("pathlib").Path(directory)
            with patch.object(storage, "RAW_ROOT", root / "raw"), patch.object(storage, "DATA_ROOT", root), patch.object(
                storage, "MANIFEST_PATH", root / "manifest.jsonl"
            ):
                path = storage.save_raw_artifact("test", "json", b'{"ok":true}', "https://example.test/data")
                self.assertTrue(path.exists())
                manifest = (root / "manifest.jsonl").read_text(encoding="utf-8")
                self.assertIn("https://example.test/data", manifest)


if __name__ == "__main__":
    unittest.main()
