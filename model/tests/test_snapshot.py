import unittest
from datetime import datetime, timezone

from nwp_metar_backtest.contracts import MetarObservation, NwpForecastPoint
from nwp_metar_backtest.quality import RejectionReason
from nwp_metar_backtest.snapshot import SnapshotRejected, build_snapshot, select_asof_nwp_path


UTC = timezone.utc


def at(hour: int, minute: int = 0) -> datetime:
    return datetime(2025, 7, 1, hour, minute, tzinfo=UTC)


def point(run_hour: int, available_hour: int, valid_hour: int, temp: float) -> NwpForecastPoint:
    return NwpForecastPoint(
        provider="open_meteo",
        model="ecmwf_ifs",
        station_icao="LIMC",
        run_initialized_at_utc=at(run_hour),
        run_available_at_utc=at(available_hour),
        valid_at_utc=at(valid_hour),
        temperature_2m_c=temp,
    )


class SnapshotTests(unittest.TestCase):
    def test_rejects_future_run_even_when_its_valid_time_matches(self) -> None:
        with self.assertRaises(SnapshotRejected) as context:
            select_asof_nwp_path([point(12, 14, 13, 30.0)], "LIMC", at(13))
        self.assertEqual(context.exception.reason, RejectionReason.NWP_NOT_AVAILABLE_AT_DECISION)

    def test_selects_latest_run_available_at_decision(self) -> None:
        rows = select_asof_nwp_path(
            [
                point(6, 8, 12, 25.0),
                point(6, 8, 13, 26.0),
                point(12, 14, 13, 28.0),
            ],
            "LIMC",
            at(13),
        )
        self.assertEqual([row.temperature_2m_c for row in rows], [26.0])

    def test_snapshot_contains_no_future_metar(self) -> None:
        observations = [
            MetarObservation("LIMC", at(11), 24.0, "METAR 11Z"),
            MetarObservation("LIMC", at(12), 25.0, "METAR 12Z"),
            MetarObservation("LIMC", at(14), 31.0, "METAR 14Z"),
        ]
        snapshot = build_snapshot(
            observations,
            [point(6, 8, 12, 25.0), point(6, 8, 13, 26.0)],
            "LIMC",
            at(13),
        )
        self.assertEqual([row.temperature_c for row in snapshot.metar_rows], [24.0, 25.0])


if __name__ == "__main__":
    unittest.main()
