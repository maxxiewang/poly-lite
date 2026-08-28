import asyncio

import pytest

from weather_agent.cli import STATION_CHOICES, _fetch_region, _live_provider
from weather_agent.profiles import StationProfileRepository


def test_cli_exposes_lemd_and_skips_himawari_outside_coverage(tmp_path) -> None:
    profile = StationProfileRepository().load("LEMD")
    provider = _live_provider(str(tmp_path / "weather.sqlite3"), 18, True, profile)

    assert "LEMD" in STATION_CHOICES
    assert len(provider.base_provider.providers) == 1


def test_regional_himawari_rejects_lemd_before_network_call(tmp_path) -> None:
    with pytest.raises(ValueError, match="not available for station LEMD"):
        asyncio.run(
            _fetch_region(
                "LEMD",
                str(tmp_path / "weather.sqlite3"),
                str(tmp_path / "artifacts"),
                60,
                5,
                1,
                None,
                None,
                False,
                None,
            )
        )
