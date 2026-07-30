from datetime import datetime, timezone
from pathlib import Path

from zbaa_tmax.config import load_config
from zbaa_tmax.download_iem import (
    REPORT_TYPES,
    annual_intervals,
    build_url,
    request_intervals,
)


ROOT = Path(__file__).resolve().parents[1]


def test_zbaa_config_has_ten_complete_years() -> None:
    config = load_config(ROOT / "configs" / "zbaa.json")
    assert config.station.icao == "ZBAA"
    assert config.data.network == "CN__ASOS"
    assert config.data.start_utc == datetime(2016, 1, 1, tzinfo=timezone.utc)
    assert config.data.end_utc == datetime(2026, 1, 1, tzinfo=timezone.utc)
    assert config.data.scheduled_report_minutes == (0, 30)
    assert config.data.request_chunk_months == 3
    assert len(list(annual_intervals(config.data.start_utc, config.data.end_utc))) == 10
    assert (
        len(
            list(
                request_intervals(
                    config.data.start_utc,
                    config.data.end_utc,
                    config.data.request_chunk_months,
                )
            )
        )
        == 40
    )


def test_iem_url_requests_routine_or_special_explicitly() -> None:
    config = load_config(ROOT / "configs" / "zbaa.json")
    for report_type in REPORT_TYPES:
        url = build_url(
            config,
            datetime(2025, 1, 1, tzinfo=timezone.utc),
            datetime(2025, 1, 2, tzinfo=timezone.utc),
            report_type,
        )
        assert "station=ZBAA" in url
        assert "network=CN__ASOS" in url
        assert f"report_type={report_type}" in url
