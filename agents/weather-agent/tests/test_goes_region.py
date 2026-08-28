import asyncio
import json
from datetime import datetime, timedelta, timezone
from io import BytesIO

import httpx
from PIL import Image

from weather_agent.goes_region import (
    GoesArtifactStore,
    GoesRegionFrame,
    NoaaGoesEvidenceProvider,
    NoaaGoesImageServerClient,
)
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc


def _png() -> bytes:
    output = BytesIO()
    Image.new("RGB", (16, 12), (40, 90, 150)).save(output, format="PNG")
    return output.getvalue()


def test_goes_client_queries_catalog_and_locks_frozen_rasters() -> None:
    requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.path.endswith("/query"):
            return httpx.Response(
                200,
                json={
                    "features": [
                        {
                            "attributes": {
                                "objectid": 42,
                                "start_time": 1787918400000,
                                "end_time": 1787918940000,
                            }
                        }
                    ]
                },
            )
        return httpx.Response(
            200, content=_png(), headers={"Content-Type": "image/png"}
        )

    async def run():
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(handler), base_url="https://goes.test"
        ) as http_client:
            return await NoaaGoesImageServerClient(
                http_client, clock=lambda: datetime(2026, 8, 28, 12, 30, tzinfo=UTC)
            ).fetch_sequence(
                products=("GEO_COLOR",),
                start=datetime(2026, 8, 28, 11, 50, tzinfo=UTC),
                end=datetime(2026, 8, 28, 12, 10, tzinfo=UTC),
                latitude=32.83839,
                longitude=-96.83583,
                width=400,
                height=300,
            )

    frames = asyncio.run(run())

    assert len(frames) == 1
    assert len(requests) == 2
    assert requests[0].url.params["resultRecordCount"] == "24"
    assert requests[1].url.params["bboxSR"] == "4326"
    assert json.loads(requests[1].url.params["mosaicRule"])["lockRasterIds"] == [42]
    assert frames[0].station_pixel_x == 200
    assert frames[0].station_pixel_y == 150


def test_goes_provider_builds_region_and_scene_evidence(tmp_path) -> None:
    class FixedClient:
        async def fetch_sequence(self, *, products, start, end, **kwargs):
            return [
                GoesRegionFrame(
                    product=product,
                    raster_id=index + 1,
                    observed_at=end,
                    source_end_at=end + timedelta(minutes=9),
                    fetched_at=end + timedelta(minutes=12),
                    west=-101.3,
                    south=29.3,
                    east=-92.3,
                    north=36.3,
                    width=16,
                    height=12,
                    station_pixel_x=8,
                    station_pixel_y=6,
                    png_bytes=_png(),
                    source_url="https://goes.test/exportImage",
                )
                for index, product in enumerate(products)
            ]

    as_of = datetime(2026, 8, 28, 13, 0, tzinfo=UTC)
    provider = NoaaGoesEvidenceProvider(
        FixedClient(), GoesArtifactStore(tmp_path), lookback_minutes=20
    )

    package = asyncio.run(
        provider.collect("KDAL", as_of, StationProfileRepository().load("KDAL"))
    )

    assert {item.source_group for item in package.items} == {
        "satellite_region",
        "satellite_scene",
    }
    region = next(item for item in package.items if item.source_group == "satellite_region")
    assert region.values["platform"] == "GOES-East"
    assert region.values["products"] == ["GEO_COLOR", "IR13", "WATER_VAPOR"]
    assert region.values["rendered_images_are_not_scalar_measurements"] is True
    scene = next(item for item in package.items if item.source_group == "satellite_scene")
    assert scene.values["semantic_status"] == "NOT_CONFIGURED"
