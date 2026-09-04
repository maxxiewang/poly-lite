import asyncio

import pytest

from weather_agent.cli import (
    STATION_CHOICES,
    _fetch_radar,
    _fetch_region,
    _dynamic_investigation_registry,
    _live_provider,
)
from weather_agent.config import WeatherRuntimeConfig
from weather_agent.himawari_region import JaxaHimawariRegionEvidenceProvider
from weather_agent.models import EvidencePackage
from weather_agent.profiles import StationProfileRepository


def test_cli_exposes_lemd_and_skips_himawari_outside_coverage(tmp_path) -> None:
    profile = StationProfileRepository().load("LEMD")
    provider = _live_provider(str(tmp_path / "weather.sqlite3"), 18, True, profile)

    assert "LEMD" in STATION_CHOICES
    assert len(provider.base_provider.providers) == 1


def test_live_pipeline_does_not_collect_other_airports(tmp_path) -> None:
    profile = StationProfileRepository().load("ZBAA")
    provider = _live_provider(
        str(tmp_path / "weather.sqlite3"), 18, False, profile
    )

    assert len(provider.base_provider.providers) == 1


def test_zbaa_live_pipeline_automatically_includes_regional_himawari(
    tmp_path,
) -> None:
    profile = StationProfileRepository().load("ZBAA")
    runtime = WeatherRuntimeConfig(
        artifact_directory=str(tmp_path / "artifacts"),
        himawari_region=True,
    )
    provider = _live_provider(
        str(tmp_path / "weather.sqlite3"),
        18,
        True,
        profile,
        runtime,
    )

    optional_providers = [
        item.provider
        for item in provider.base_provider.providers
        if hasattr(item, "provider")
    ]
    assert any(
        isinstance(item, JaxaHimawariRegionEvidenceProvider)
        for item in optional_providers
    )


def test_zbaa_dynamic_registry_exposes_configured_sources_as_agent_tools(
    tmp_path,
) -> None:
    profile = StationProfileRepository().load("ZBAA")
    runtime = WeatherRuntimeConfig(
        artifact_directory=str(tmp_path / "artifacts"),
        himawari_region=True,
    )

    registry = _dynamic_investigation_registry(
        str(tmp_path / "weather.sqlite3"),
        18,
        True,
        profile,
        runtime,
    )

    names = {item["name"] for item in registry.catalog()}
    assert names == {
        "recent_station_metar_analogs",
        "himawari_point_series",
        "himawari_region_sequence",
    }
    assert registry.get("himawari_point_series").produces_source_groups == frozenset(
        {"surface_radiation"}
    )


def test_zhhh_dynamic_registry_uses_wuhan_himawari_and_neighbor_plan(
    tmp_path,
) -> None:
    profile = StationProfileRepository().load("ZHHH")
    runtime = WeatherRuntimeConfig(
        artifact_directory=str(tmp_path / "artifacts"),
        himawari_region=True,
    )

    registry = _dynamic_investigation_registry(
        str(tmp_path / "weather.sqlite3"),
        18,
        True,
        profile,
        runtime,
    )

    assert {item["name"] for item in registry.catalog()} == {
        "recent_station_metar_analogs",
        "himawari_point_series",
        "himawari_region_sequence",
    }
    assert registry.get("himawari_point_series").produces_source_groups == frozenset(
        {"radiation_cloud", "surface_radiation"}
    )


def test_lemd_dynamic_registry_uses_meteosat_and_neighbor_plan(tmp_path) -> None:
    profile = StationProfileRepository().load("LEMD")
    runtime = WeatherRuntimeConfig(
        artifact_directory=str(tmp_path / "artifacts"),
        meteosat=True,
    )

    registry = _dynamic_investigation_registry(
        str(tmp_path / "weather.sqlite3"),
        18,
        True,
        profile,
        runtime,
    )

    assert {item["name"] for item in registry.catalog()} == {
        "recent_station_metar_analogs",
        "meteosat_region_sequence",
    }


def test_zuuu_dynamic_registry_uses_chengdu_himawari_and_neighbor_plan(
    tmp_path,
) -> None:
    profile = StationProfileRepository().load("ZUUU")
    runtime = WeatherRuntimeConfig(
        artifact_directory=str(tmp_path / "artifacts"),
        himawari_region=True,
    )

    registry = _dynamic_investigation_registry(
        str(tmp_path / "weather.sqlite3"),
        18,
        True,
        profile,
        runtime,
    )

    assert "ZUUU" in STATION_CHOICES
    assert {item["name"] for item in registry.catalog()} == {
        "recent_station_metar_analogs",
        "himawari_point_series",
        "himawari_region_sequence",
    }


def test_zuck_dynamic_registry_uses_chongqing_himawari_and_neighbor_plan(
    tmp_path,
) -> None:
    profile = StationProfileRepository().load("ZUCK")
    runtime = WeatherRuntimeConfig(
        artifact_directory=str(tmp_path / "artifacts"),
        himawari_region=True,
    )

    registry = _dynamic_investigation_registry(
        str(tmp_path / "weather.sqlite3"),
        18,
        True,
        profile,
        runtime,
    )

    assert "ZUCK" in STATION_CHOICES
    assert {item["name"] for item in registry.catalog()} == {
        "recent_station_metar_analogs",
        "himawari_point_series",
        "himawari_region_sequence",
    }


def test_zspd_dynamic_registry_uses_shanghai_himawari_and_neighbor_plan(
    tmp_path,
) -> None:
    profile = StationProfileRepository().load("ZSPD")
    runtime = WeatherRuntimeConfig(
        artifact_directory=str(tmp_path / "artifacts"),
        himawari_region=True,
    )

    registry = _dynamic_investigation_registry(
        str(tmp_path / "weather.sqlite3"),
        18,
        True,
        profile,
        runtime,
    )

    assert "ZSPD" in STATION_CHOICES
    assert {item["name"] for item in registry.catalog()} == {
        "recent_station_metar_analogs",
        "himawari_point_series",
        "himawari_region_sequence",
    }
    assert registry.get("himawari_point_series").produces_source_groups == frozenset(
        {"surface_radiation"}
    )


def test_zsqd_dynamic_registry_uses_qingdao_himawari_and_neighbor_plan(
    tmp_path,
) -> None:
    profile = StationProfileRepository().load("ZSQD")
    runtime = WeatherRuntimeConfig(
        artifact_directory=str(tmp_path / "artifacts"),
        himawari_region=True,
    )

    registry = _dynamic_investigation_registry(
        str(tmp_path / "weather.sqlite3"),
        18,
        True,
        profile,
        runtime,
    )

    assert "ZSQD" in STATION_CHOICES
    assert {item["name"] for item in registry.catalog()} == {
        "recent_station_metar_analogs",
        "himawari_point_series",
        "himawari_region_sequence",
    }
    assert registry.get("himawari_point_series").produces_source_groups == frozenset(
        {"radiation_cloud", "surface_radiation"}
    )


def test_rksi_dynamic_registry_uses_incheon_himawari_and_neighbor_plan(
    tmp_path,
) -> None:
    profile = StationProfileRepository().load("RKSI")
    runtime = WeatherRuntimeConfig(
        artifact_directory=str(tmp_path / "artifacts"),
        himawari_region=True,
    )

    registry = _dynamic_investigation_registry(
        str(tmp_path / "weather.sqlite3"),
        18,
        True,
        profile,
        runtime,
    )

    assert "RKSI" in STATION_CHOICES
    assert {item["name"] for item in registry.catalog()} == {
        "recent_station_metar_analogs",
        "himawari_point_series",
        "himawari_region_sequence",
    }
    assert registry.get("himawari_point_series").produces_source_groups == frozenset(
        {"radiation_cloud", "surface_radiation"}
    )


def test_rkpk_dynamic_registry_uses_gimhae_himawari_plan(tmp_path) -> None:
    profile = StationProfileRepository().load("RKPK")
    runtime = WeatherRuntimeConfig(
        artifact_directory=str(tmp_path / "artifacts"),
        himawari_region=True,
    )

    registry = _dynamic_investigation_registry(
        str(tmp_path / "weather.sqlite3"),
        18,
        True,
        profile,
        runtime,
    )

    assert "RKPK" in STATION_CHOICES
    assert {item["name"] for item in registry.catalog()} == {
        "recent_station_metar_analogs",
        "himawari_point_series",
        "himawari_region_sequence",
    }
    assert registry.get("himawari_point_series").produces_source_groups == frozenset(
        {"radiation_cloud", "surface_radiation"}
    )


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


@pytest.mark.parametrize("station", ["UUWW", "LLBG", "FACT"])
def test_meteosat_station_dynamic_registry_uses_no_himawari(
    tmp_path, station
) -> None:
    profile = StationProfileRepository().load(station)
    runtime = WeatherRuntimeConfig(
        artifact_directory=str(tmp_path / "artifacts"),
        meteosat=True,
    )

    registry = _dynamic_investigation_registry(
        str(tmp_path / "weather.sqlite3"),
        18,
        True,
        profile,
        runtime,
    )

    assert station in STATION_CHOICES
    assert {item["name"] for item in registry.catalog()} == {
        "recent_station_metar_analogs",
        "meteosat_region_sequence",
    }


@pytest.mark.parametrize("station", ["UUWW", "LLBG", "FACT"])
def test_regional_satellite_fetch_routes_meteosat_stations(
    tmp_path, monkeypatch, station
) -> None:
    class FixedProvider:
        async def collect(self, station, as_of, profile):
            assert profile.satellite_provider == "meteosat"
            return EvidencePackage(station=station, as_of=as_of)

    monkeypatch.setattr(
        "weather_agent.cli._meteosat_provider",
        lambda *args, **kwargs: FixedProvider(),
    )
    package = asyncio.run(
        _fetch_region(
            station,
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

    assert package.station == station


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


@pytest.mark.parametrize("station", ["SBGR", "SAEZ"])
def test_regional_satellite_fetch_routes_non_us_stations_to_goes(
    tmp_path, monkeypatch, station
) -> None:
    class FixedProvider:
        async def collect(self, station, as_of, profile):
            assert profile.satellite_provider == "goes"
            return EvidencePackage(station=station, as_of=as_of)

    monkeypatch.setattr(
        "weather_agent.cli._goes_provider",
        lambda *args, **kwargs: FixedProvider(),
    )
    package = asyncio.run(
        _fetch_region(
            station,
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

    assert station in STATION_CHOICES
    assert package.station == station


@pytest.mark.parametrize("station", ["SBGR", "SAEZ"])
def test_non_us_goes_station_dynamic_registry_has_no_nws_radar(
    tmp_path, station
) -> None:
    profile = StationProfileRepository().load(station)
    runtime = WeatherRuntimeConfig(
        artifact_directory=str(tmp_path / "artifacts"),
    )

    registry = _dynamic_investigation_registry(
        str(tmp_path / "weather.sqlite3"),
        18,
        True,
        profile,
        runtime,
    )

    assert {item["name"] for item in registry.catalog()} == {
        "recent_station_metar_analogs",
        "goes_region_sequence",
    }


def test_kdal_dynamic_registry_uses_goes_and_kfws_radar(tmp_path) -> None:
    profile = StationProfileRepository().load("KDAL")
    runtime = WeatherRuntimeConfig(
        artifact_directory=str(tmp_path / "artifacts"),
    )

    registry = _dynamic_investigation_registry(
        str(tmp_path / "weather.sqlite3"),
        18,
        True,
        profile,
        runtime,
    )

    assert {item["name"] for item in registry.catalog()} == {
        "recent_station_metar_analogs",
        "goes_region_sequence",
        "radar_reflectivity_sequence",
    }
    assert registry.get("goes_region_sequence").produces_source_groups == frozenset(
        {"satellite_region", "satellite_scene"}
    )
    assert registry.get(
        "radar_reflectivity_sequence"
    ).produces_source_groups == frozenset({"radar_region", "radar_scene"})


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
