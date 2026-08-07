import json
from pathlib import Path

from zbaa_tmax.data_utils import raw_qnh_hpa
from zbaa_tmax.download_ogimet import parse_records
from zbaa_tmax.download_station import (
    STATION_PRESETS,
    build_config_payload,
    station_paths,
)
from zbaa_tmax.download_batch import DEFAULT_STATIONS, command_for_station


ROOT = Path(__file__).resolve().parents[1]


def test_requested_city_batch_has_complete_presets():
    assert set(DEFAULT_STATIONS) == {
        "RKSI",
        "RKPK",
        "ZSJN",
        "ZHCC",
        "ZSQD",
        "ZGGG",
        "ZHHH",
        "ZUUU",
        "ZUCK",
        "ZGSZ",
        "RPLL",
        "UUWW",
        "LLBG",
        "FACT",
        "LEMD",
        "SAEZ",
        "SBGR",
        "MMMX",
    }
    assert set(DEFAULT_STATIONS).issubset(STATION_PRESETS)
    assert STATION_PRESETS["RKSI"].scheduled_report_minutes == (0, 30)
    assert STATION_PRESETS["LLBG"].scheduled_report_minutes == (20, 50)
    assert STATION_PRESETS["UUWW"].scheduled_report_minutes == (0, 30)
    assert STATION_PRESETS["MMMX"].scheduled_report_minutes == (45,)


def test_batch_phase_builds_resumable_station_commands():
    metar = command_for_station("RKSI", "metar", 2016, 2025, 10.0)
    taf = command_for_station("RKSI", "taf", 2016, 2025, 10.0)

    assert metar[-1] == "--skip-taf"
    assert taf[-1] == "--skip-metar"
    assert "zbaa_tmax.download_station" in metar
    assert "10.0" in taf


def test_sbgr_preset_and_paths_are_station_isolated():
    preset = STATION_PRESETS["SBGR"]
    paths = station_paths("SBGR", 2016, 2025)

    assert preset.network == "BR__ASOS"
    assert preset.timezone == "America/Sao_Paulo"
    assert preset.scheduled_report_minutes == (0,)
    assert paths["raw_csv"] == (
        "data/stations/sbgr/raw/metar/SBGR_METAR_SPECI_2016_2025.csv"
    )
    assert paths["taf_raw_csv"].endswith(
        "SBGR_TAF_2016-01_to_2025-12.csv"
    )


def test_generated_sbgr_config_has_strict_temporal_splits():
    template = json.loads(
        (ROOT / "configs" / "zbaa.json").read_text(encoding="utf-8")
    )
    payload = build_config_payload(
        template, "SBGR", STATION_PRESETS["SBGR"], 2016, 2025
    )

    assert payload["station"]["icao"] == "SBGR"
    assert payload["data"]["network"] == "BR__ASOS"
    assert payload["data"]["scheduled_report_minutes"] == [0]
    assert payload["data"]["start_utc"] == "2016-01-01T02:00:00Z"
    assert payload["data"]["end_utc"] == "2026-01-01T03:00:00Z"
    assert payload["task"]["local_day_timezone"] == "America/Sao_Paulo"
    assert payload["training"]["train_end_date"] == "2023-12-31"
    assert payload["training"]["validation_start_date"] == "2024-01-01"
    assert payload["training"]["test_start_date"] == "2025-01-01"


def test_lemd_preset_and_positive_timezone_year_boundaries():
    preset = STATION_PRESETS["LEMD"]
    template = json.loads(
        (ROOT / "configs" / "zbaa.json").read_text(encoding="utf-8")
    )
    payload = build_config_payload(template, "LEMD", preset, 2016, 2025)

    assert preset.network == "ES__ASOS"
    assert preset.timezone == "Europe/Madrid"
    assert preset.scheduled_report_minutes == (0, 30)
    assert payload["data"]["start_utc"] == "2015-12-31T23:00:00Z"
    assert payload["data"]["end_utc"] == "2025-12-31T23:00:00Z"
    assert payload["training"]["train_end_date"] == "2023-12-31"
    assert payload["training"]["validation_start_date"] == "2024-01-01"
    assert payload["training"]["test_start_date"] == "2025-01-01"
    assert station_paths("LEMD", 2016, 2025)["taf_raw_csv"].endswith(
        "LEMD_TAF_2016-01_to_2025-12.csv"
    )


def test_ogimet_parser_accepts_sbgr_taf():
    source = b"""
    <html><body><table>
    <tr><td>FT</td><td>31/07/2025 03:00-></td><td><pre>
    TAF SBGR 310300Z 3106/0112 09005KT CAVOK TX24/3118Z=
    </pre></td></tr>
    </table></body></html>
    """

    records = parse_records(source, "SBGR", "2025-07")

    assert len(records) == 1
    assert records[0]["station"] == "SBGR"
    assert records[0]["issued_utc"] == "2025-07-31T03:00:00Z"
    assert records[0]["taf_status"] == "ROUTINE"


def test_ogimet_parser_records_a_legitimate_missing_month():
    source = b"""
    <html><body>
    <h3>No large TAF reports from SBGR during solicited interval.</h3>
    </body></html>
    """

    assert parse_records(source, "SBGR", "2025-08") == []


def test_sbgr_malformed_qnh_whitespace_is_recovered():
    assert raw_qnh_hpa("SBGR 200600Z 06011KT Q1 014") == 1014.0
    assert raw_qnh_hpa("SBGR 071024Z 17005KT Q102 3") == 1023.0
    assert raw_qnh_hpa("SBGR 010000Z CAVOK Q1019") == 1019.0
