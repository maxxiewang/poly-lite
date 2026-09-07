import importlib.util
from pathlib import Path
import sys


SCRIPT = Path(__file__).parents[1] / "scripts" / "ecmwf_open_data_open_meteo_adapter.py"
SPEC = importlib.util.spec_from_file_location("open_data_adapter", SCRIPT)
assert SPEC and SPEC.loader
adapter = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = adapter
SPEC.loader.exec_module(adapter)


def raw_values(**overrides):
    values = {field: None for field in adapter.RAW_FIELDS}
    values.update(overrides)
    return values


def test_hourly_interpolation_keeps_open_meteo_shape_and_converts_accumulations():
    start = raw_values(
        temperature_2m=293.15,
        dew_point_2m=283.15,
        wind_u_10m=0.0,
        wind_v_10m=-10.0,
        precipitation_total=0.0,
        showers_total=0.0,
        shortwave_energy=0.0,
        direct_energy=0.0,
    )
    end = raw_values(
        temperature_2m=296.15,
        dew_point_2m=286.15,
        wind_u_10m=0.0,
        wind_v_10m=-10.0,
        precipitation_total=0.003,
        showers_total=0.0015,
        shortwave_energy=10800.0,
        direct_energy=7200.0,
    )
    hour_one = adapter.interpolate_raw_values(start, end, 1 / 3)
    assert hour_one["temperature_2m"] == 294.15
    assert hour_one["precipitation_total"] == 0.001

    hourly = {field: [] for field in adapter.OUTPUT_UNITS}
    adapter.append_hourly(hourly, start, None, adapter.datetime(2026, 9, 7, tzinfo=adapter.timezone.utc))
    adapter.append_hourly(hourly, hour_one, start, adapter.datetime(2026, 9, 7, 1, tzinfo=adapter.timezone.utc))

    assert set(hourly) == set(adapter.OUTPUT_UNITS)
    assert hourly["temperature_2m"] == [20.0, 21.0]
    assert hourly["precipitation"] == [None, 1.0]
    assert hourly["showers"] == [None, 0.5]
    assert hourly["shortwave_radiation"] == [None, 1.0]
    assert hourly["direct_radiation"] == [None, round(2 / 3, 1)]
    assert hourly["diffuse_radiation"] == [None, 0.3]
    assert hourly["wind_speed_10m"] == [36.0, 36.0]
    assert hourly["wind_direction_10m"] == [0, 0]


def test_incompatible_open_meteo_fields_stay_null():
    values = raw_values()
    hourly = {field: [] for field in adapter.OUTPUT_UNITS}
    adapter.append_hourly(hourly, values, None, adapter.datetime(2026, 9, 7, tzinfo=adapter.timezone.utc))
    assert hourly["rain"] == [None]
    assert hourly["snowfall"] == [None]
    assert hourly["weather_code"] == [None]
    assert hourly["soil_moisture_0_to_1cm"] == [None]
