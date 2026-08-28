import asyncio

from weather_agent.cli import (
    STATION_CHOICES,
    _fetch_radar,
    _fetch_region,
    _live_provider,
)
from weather_agent.config import WeatherRuntimeConfig
from weather_agent.models import EvidencePackage
from weather_agent.profiles import StationProfileRepository


def test_cli_exposes_lemd_and_skips_himawari_outside_coverage(tmp_path) -> None:
    profile = StationProfileRepository().load("LEMD")
    provider = _live_provider(str(tmp_path / "weather.sqlite3"), 18, True, profile)

    assert "LEMD" in STATION_CHOICES
    assert len(provider.base_provider.providers) == 1


def test_regional_satellite_fetch_routes_lemd_to_meteosat(
    tmp_path, monkeypatch
) -> None:
    class FixedProvider:
        async def collect(self, station, as_of, profile):
            return EvidencePackage(station=station, as_of=as_of)

    monkeypatch.setattr(
        "weather_agent.cli._meteosat_provider",
        lambda *args, **kwargs: FixedProvider(),
    )
    package = asyncio.run(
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
            WeatherRuntimeConfig(),
        )
    )

    assert package.station == "LEMD"


def test_regional_satellite_fetch_routes_kdal_to_goes(tmp_path, monkeypatch) -> None:
    class FixedProvider:
        async def collect(self, station, as_of, profile):
            return EvidencePackage(station=station, as_of=as_of)

    monkeypatch.setattr(
        "weather_agent.cli._goes_provider",
        lambda *args, **kwargs: FixedProvider(),
    )
    package = asyncio.run(
        _fetch_region(
            "KDAL",
            str(tmp_path / "weather.sqlite3"),
            str(tmp_path / "artifacts"),
            60,
            5,
            1,
            None,
            None,
            False,
            None,
            WeatherRuntimeConfig(),
        )
    )

    assert "KDAL" in STATION_CHOICES
    assert package.station == "KDAL"


def test_radar_fetch_routes_kdal_to_registered_provider(tmp_path, monkeypatch) -> None:
    class FixedProvider:
        async def collect(self, station, as_of, profile):
            assert profile.radar_site == "KFWS"
            return EvidencePackage(station=station, as_of=as_of)

    monkeypatch.setattr(
        "weather_agent.cli._radar_provider",
        lambda *args, **kwargs: FixedProvider(),
    )
    package = asyncio.run(
        _fetch_radar(
            "KDAL",
            str(tmp_path / "weather.sqlite3"),
            WeatherRuntimeConfig(artifact_directory=str(tmp_path / "artifacts")),
            None,
            None,
            False,
            None,
        )
    )

    assert package.station == "KDAL"
