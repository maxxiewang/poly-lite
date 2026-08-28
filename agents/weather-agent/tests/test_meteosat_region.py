import asyncio
from datetime import datetime, timezone
from io import BytesIO

import httpx
from PIL import Image

from weather_agent.meteosat_region import (
    EumetviewWmsClient,
    EumetviewMeteosatEvidenceProvider,
    MeteosatArtifactStore,
    MeteosatRegionFrame,
    frame_pixel_position,
)
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc


def _png() -> bytes:
    output = BytesIO()
    Image.new("RGB", (16, 12), (30, 80, 140)).save(output, format="PNG")
    return output.getvalue()


def test_eumetview_client_requests_frozen_crs84_frames() -> None:
    requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200, content=_png(), headers={"Content-Type": "image/png"})

    async def run():
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(handler), base_url="https://view.test"
        ) as http_client:
            return await EumetviewWmsClient(
                http_client, clock=lambda: datetime(2026, 8, 28, 12, tzinfo=UTC)
            ).fetch_sequence(
                products=("GEO_COLOR",),
                start=datetime(2026, 8, 28, 11, 20, tzinfo=UTC),
                end=datetime(2026, 8, 28, 11, 30, tzinfo=UTC),
                latitude=40.46667,
                longitude=-3.55556,
                width=400,
                height=300,
            )

    frames = asyncio.run(run())

    assert len(frames) == 2
    assert len(requests) == 2
    assert requests[0].url.params["layers"] == "mtg_fd:rgb_geocolour"
    assert requests[0].url.params["crs"] == "CRS:84"
    assert requests[0].url.params["time"] == "2026-08-28T11:20:00Z"
    assert frames[0].station_pixel_x == 200
    assert frames[0].station_pixel_y == 150


def test_meteosat_artifacts_mark_airports_and_build_contact_sheet(tmp_path) -> None:
    frame = MeteosatRegionFrame(
        product="GEO_COLOR",
        observed_at=datetime(2026, 8, 28, 11, 30, tzinfo=UTC),
        fetched_at=datetime(2026, 8, 28, 12, 0, tzinfo=UTC),
        west=-7.5,
        south=37.4,
        east=0.5,
        north=43.4,
        width=16,
        height=12,
        station_pixel_x=8,
        station_pixel_y=6,
        png_bytes=_png(),
        source_url="https://view.test/geoserver/wms",
    )
    store = MeteosatArtifactStore(tmp_path)

    annotated, _ = store.save_annotated(
        "LEMD", frame, StationProfileRepository().load("LEMD")
    )
    sheet, _ = store.save_contact_sheet("LEMD", "GEO_COLOR", [frame], [annotated])

    assert annotated.is_file()
    assert sheet.is_file()
    assert frame_pixel_position(40.46667, -3.55556, frame) == (7, 5)


def test_meteosat_provider_builds_region_and_scene_evidence(tmp_path) -> None:
    class FixedClient:
        async def fetch_sequence(self, *, products, start, end, **kwargs):
            return [
                MeteosatRegionFrame(
                    product=product,
                    observed_at=end,
                    fetched_at=end + __import__("datetime").timedelta(minutes=20),
                    west=-7.5,
                    south=37.4,
                    east=0.5,
                    north=43.4,
                    width=16,
                    height=12,
                    station_pixel_x=7,
                    station_pixel_y=5,
                    png_bytes=_png(),
                    source_url="https://view.test/geoserver/wms",
                )
                for product in products
            ]

    as_of = datetime(2026, 8, 28, 12, 0, tzinfo=UTC)
    provider = EumetviewMeteosatEvidenceProvider(
        FixedClient(), MeteosatArtifactStore(tmp_path), lookback_minutes=20
    )

    package = asyncio.run(
        provider.collect("LEMD", as_of, StationProfileRepository().load("LEMD"))
    )

    assert {item.source_group for item in package.items} == {
        "satellite_region",
        "satellite_scene",
    }
    region = next(item for item in package.items if item.source_group == "satellite_region")
    assert region.values["products"] == ["CLOUD_TYPE", "DUST", "GEO_COLOR", "IR105"]
    assert region.values["rendered_images_are_not_scalar_measurements"] is True
    scene = next(item for item in package.items if item.source_group == "satellite_scene")
    assert scene.values["semantic_status"] == "NOT_CONFIGURED"
