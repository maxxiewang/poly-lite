import asyncio
import json
from datetime import datetime, timezone
from email.utils import format_datetime

import httpx
import pytest

from weather_agent.nwp_background import EcmwfBackgroundProvider, FIELDS, decode_point
from weather_agent.profiles import StationProfileRepository


AS_OF = datetime(2026, 9, 6, 11, 45, tzinfo=timezone.utc)
PROFILE = StationProfileRepository().load("LEMD")
PUBLISHED = datetime(2026, 9, 6, 8, tzinfo=timezone.utc)


def provider(tmp_path, *, published=PUBLISHED, range_status=206, max_bytes=1024, missing_header=False):
    calls = []
    entries = [{"param": key[0], "levtype": key[1], "levelist": key[2] or None,
                "_offset": i * 4, "_length": 4} for i, key in enumerate(FIELDS)]
    def handler(request):
        calls.append(request)
        headers = {} if missing_header else {"Last-Modified": format_datetime(published, usegmt=True)}
        if request.url.path.endswith(".index"):
            return httpx.Response(200, headers=headers, text="\n".join(json.dumps(row) for row in entries))
        selected = request.headers["range"].removeprefix("bytes=")
        return httpx.Response(range_status, headers={**headers, "Content-Range": f"bytes {selected}/32"}, content=b"GRIB")
    def decoder(data, profile, run, step, param):
        assert data == b"GRIB"
        assert profile.station == "LEMD"
        assert run.hour == 0
        assert step == 9
        return {"value": 20.0, "grid_latitude": 40.5, "grid_longitude": 356.5, "distance_km": 6.0}
    return EcmwfBackgroundProvider(tmp_path, max_steps=1, max_bytes=max_bytes,
        transport=httpx.MockTransport(handler), decoder=decoder), calls


def test_background_is_forecast_guidance_with_verified_publication_and_cache(tmp_path):
    source, calls = provider(tmp_path)
    package = asyncio.run(source.collect("LEMD", AS_OF, PROFILE))
    assert package.items[0].source_group == "nwp_background"
    assert package.items[0].available_at == PUBLISHED
    fields = package.items[0].values["point_series"][0]["fields"]
    assert "temperature_850hpa_c" in fields
    assert "solar_energy_since_run_j_m2" in fields
    assert len(calls) == 1 + len(FIELDS)
    cached = asyncio.run(source.collect("LEMD", AS_OF, PROFILE))
    assert cached == package
    assert len(calls) == 1 + len(FIELDS)
    assert list((tmp_path / "grib").glob("*.grib2"))


@pytest.mark.parametrize("options", [
    {"published": datetime(2026, 9, 6, 12, tzinfo=timezone.utc)},
    {"missing_header": True}, {"range_status": 200}, {"max_bytes": 1},
])
def test_unknown_future_publication_or_unbounded_download_is_rejected(tmp_path, options):
    source, _ = provider(tmp_path, **options)
    with pytest.raises(ValueError):
        asyncio.run(source.collect("LEMD", AS_OF, PROFILE))
    assert not list(tmp_path.glob("*.json"))


def test_background_checks_station_identity_before_any_io(tmp_path):
    source, calls = provider(tmp_path)
    with pytest.raises(ValueError):
        asyncio.run(source.collect("FACT", AS_OF, PROFILE))
    assert calls == []


def test_real_grib_decoder_preserves_units_and_rejects_wrong_run():
    eccodes = pytest.importorskip("eccodes")
    handle = eccodes.codes_grib_new_from_samples("regular_ll_sfc_grib2")
    try:
        for key, value in {"dataDate": 20260906, "dataTime": 0, "step": 9, "shortName": "2t",
                "longitudeOfFirstGridPointInDegrees": 350.0, "longitudeOfLastGridPointInDegrees": 20.0}.items():
            eccodes.codes_set(handle, key, value)
        eccodes.codes_set_values(handle, [300.15] * eccodes.codes_get_size(handle, "values"))
        data = eccodes.codes_get_message(handle)
    finally:
        eccodes.codes_release(handle)
    run = datetime(2026, 9, 6, tzinfo=timezone.utc)
    point = decode_point(data, PROFILE, run, 9, "2t")
    assert point["value"] == pytest.approx(27.0, abs=0.001)
    assert point["grib_units"] == "K"
    with pytest.raises(ValueError, match="run"):
        decode_point(data, PROFILE, run.replace(hour=12), 9, "2t")


def test_partial_background_preserves_missing_dimensions(tmp_path):
    def handler(request):
        headers = {"Last-Modified": format_datetime(PUBLISHED, usegmt=True)}
        if request.url.path.endswith(".index"):
            return httpx.Response(200, headers=headers, json={"param": "2t", "levtype": "sfc", "_offset": 0, "_length": 4})
        return httpx.Response(206, headers={**headers, "Content-Range": "bytes 0-3/4"}, content=b"GRIB")
    source = EcmwfBackgroundProvider(tmp_path, max_steps=1, transport=httpx.MockTransport(handler), decoder=lambda *args: {"value": 27})
    result = asyncio.run(source.collect("LEMD", AS_OF, PROFILE))
    assert result.items[0].values["data_quality_status"] == "PARTIAL"
    assert len(result.items[0].values["missing_fields"]) == len(FIELDS) - 1
