import asyncio
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path

import httpx
import pytest
from PIL import Image, ImageDraw, ImageFont

from weather_agent.himawari_region import (
    HimawariRegionFrame,
    JaxaHimawariRegionClient,
    JaxaHimawariRegionEvidenceProvider,
    SatelliteArtifactStore,
    _gather_cancel_on_error,
    _png_placeholder_reason,
    estimate_translation_proxy,
    web_mercator_tile_position,
)
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc


def _png_bytes(*, shift: int = 0, transparent: bool = False) -> bytes:
    image = Image.new("RGBA", (256, 256), (0, 0, 0, 0 if transparent else 255))
    if not transparent:
        draw = ImageDraw.Draw(image)
        draw.rectangle((60 + shift, 70, 120 + shift, 130), fill=(240, 240, 240, 255))
    output = BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def _solid_black_png() -> bytes:
    image = Image.new("RGBA", (256, 256), (0, 0, 0, 255))
    output = BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def _no_data_png() -> bytes:
    image = Image.new("RGBA", (256, 256), (0, 0, 0, 255))
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=24)
    box = draw.textbbox((0, 0), "NO DATA", font=font)
    width = box[2] - box[0]
    height = box[3] - box[1]
    draw.text(
        ((256 - width) // 2, (256 - height) // 2),
        "NO DATA",
        fill=(255, 255, 255, 255),
        font=font,
    )
    output = BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def test_web_mercator_position_places_zbaa_in_expected_tile() -> None:
    assert web_mercator_tile_position(40.082, 116.603, 5) == (26, 12, 93, 26)


def test_region_client_skips_blank_png_frames() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        date = request.url.params["date"]
        content = _png_bytes(transparent=date.endswith("0020"))
        return httpx.Response(
            200,
            headers={"Content-Type": "image/png"},
            content=content,
            request=request,
        )

    http_client = httpx.AsyncClient(
        base_url="https://example.test",
        transport=httpx.MockTransport(handler),
    )
    client = JaxaHimawariRegionClient(
        http_client,
        base_url="https://example.test",
        clock=lambda: datetime(2026, 8, 28, 0, 40, tzinfo=UTC),
    )

    frames = asyncio.run(
        client.fetch_sequence(
            products=("VIS",),
            start=datetime(2026, 8, 28, 0, 10, tzinfo=UTC),
            end=datetime(2026, 8, 28, 0, 20, tzinfo=UTC),
            latitude=40.082,
            longitude=116.603,
            zoom=5,
            tile_radius=0,
        )
    )
    asyncio.run(http_client.aclose())

    assert len(frames) == 1
    assert frames[0].observed_at == datetime(2026, 8, 28, 0, 10, tzinfo=UTC)
    assert frames[0].station_pixel_x == 93
    assert frames[0].station_pixel_y == 26


def test_region_client_adaptive_mosaic_centers_station_with_four_tiles() -> None:
    request_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal request_count
        request_count += 1
        return httpx.Response(
            200,
            headers={"Content-Type": "image/png"},
            content=_png_bytes(),
            request=request,
        )

    http_client = httpx.AsyncClient(
        base_url="https://example.test",
        transport=httpx.MockTransport(handler),
    )
    client = JaxaHimawariRegionClient(http_client, base_url="https://example.test")
    observed_at = datetime(2026, 8, 28, 0, 10, tzinfo=UTC)

    frames = asyncio.run(
        client.fetch_sequence(
            products=("VIS",),
            start=observed_at,
            end=observed_at,
            latitude=40.082,
            longitude=116.603,
            zoom=5,
            tile_radius=1,
            adaptive_mosaic=True,
        )
    )
    asyncio.run(http_client.aclose())

    assert request_count == 4
    assert len(frames) == 1
    assert frames[0].expected_tile_count == 4
    assert frames[0].valid_tile_count == 4
    assert frames[0].mosaic_offset_x_min == -1
    assert frames[0].mosaic_offset_x_max == 0
    assert frames[0].mosaic_offset_y_min == -1
    assert frames[0].mosaic_offset_y_max == 0
    assert frames[0].station_pixel_x == 349
    assert frames[0].station_pixel_y == 282


@pytest.mark.parametrize(
    ("content", "reason"),
    [
        (_solid_black_png(), "SOLID_BLACK"),
        (_no_data_png(), "NO_DATA_BANNER"),
    ],
)
def test_region_client_rejects_http_200_placeholder_images(
    content: bytes, reason: str
) -> None:
    assert _png_placeholder_reason(content) == reason

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            headers={"Content-Type": "image/png"},
            content=content,
            request=request,
        )

    http_client = httpx.AsyncClient(
        base_url="https://example.test",
        transport=httpx.MockTransport(handler),
    )
    client = JaxaHimawariRegionClient(http_client, base_url="https://example.test")
    frames = asyncio.run(
        client.fetch_sequence(
            products=("CLOT",),
            start=datetime(2026, 8, 28, 0, 10, tzinfo=UTC),
            end=datetime(2026, 8, 28, 0, 10, tzinfo=UTC),
            latitude=40.082,
            longitude=116.603,
            zoom=5,
            tile_radius=0,
        )
    )
    asyncio.run(http_client.aclose())

    assert frames == []


def test_region_client_retries_transient_transport_failure() -> None:
    request_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal request_count
        request_count += 1
        if request_count == 1:
            raise httpx.ConnectError("temporary connect failure", request=request)
        return httpx.Response(
            200,
            headers={"Content-Type": "image/png"},
            content=_png_bytes(),
            request=request,
        )

    async def no_sleep(_: float) -> None:
        return None

    http_client = httpx.AsyncClient(
        base_url="https://example.test",
        transport=httpx.MockTransport(handler),
    )
    client = JaxaHimawariRegionClient(
        http_client,
        base_url="https://example.test",
        sleep=no_sleep,
        random_source=lambda: 0.0,
    )
    frames = asyncio.run(
        client.fetch_sequence(
            products=("VIS",),
            start=datetime(2026, 8, 28, 0, 10, tzinfo=UTC),
            end=datetime(2026, 8, 28, 0, 10, tzinfo=UTC),
            latitude=40.082,
            longitude=116.603,
            zoom=5,
            tile_radius=0,
        )
    )
    asyncio.run(http_client.aclose())

    assert request_count == 2
    assert frames[0].retry_count == 1


def test_region_client_retries_known_anyio_connect_aggregation_failure() -> None:
    request_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal request_count
        request_count += 1
        if request_count == 1:
            raise ValueError("second argument (exceptions) must be a non-empty sequence")
        return httpx.Response(
            200,
            headers={"Content-Type": "image/png"},
            content=_png_bytes(),
            request=request,
        )

    async def no_sleep(_: float) -> None:
        return None

    http_client = httpx.AsyncClient(
        base_url="https://example.test", transport=httpx.MockTransport(handler)
    )
    client = JaxaHimawariRegionClient(
        http_client, sleep=no_sleep, random_source=lambda: 0.0
    )
    frames = asyncio.run(
        client.fetch_sequence(
            products=("VIS",),
            start=datetime(2026, 8, 28, 0, 10, tzinfo=UTC),
            end=datetime(2026, 8, 28, 0, 10, tzinfo=UTC),
            latitude=40.082,
            longitude=116.603,
            zoom=5,
            tile_radius=0,
        )
    )
    asyncio.run(http_client.aclose())

    assert request_count == 2
    assert frames[0].retry_count == 1


def test_region_client_retries_retryable_http_status() -> None:
    request_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal request_count
        request_count += 1
        if request_count == 1:
            return httpx.Response(503, headers={"Retry-After": "0"}, request=request)
        return httpx.Response(
            200,
            headers={"Content-Type": "image/png"},
            content=_png_bytes(),
            request=request,
        )

    async def no_sleep(_: float) -> None:
        return None

    http_client = httpx.AsyncClient(
        base_url="https://example.test", transport=httpx.MockTransport(handler)
    )
    client = JaxaHimawariRegionClient(http_client, sleep=no_sleep)
    frames = asyncio.run(
        client.fetch_sequence(
            products=("VIS",),
            start=datetime(2026, 8, 28, 0, 10, tzinfo=UTC),
            end=datetime(2026, 8, 28, 0, 10, tzinfo=UTC),
            latitude=40.082,
            longitude=116.603,
            zoom=5,
            tile_radius=0,
        )
    )
    asyncio.run(http_client.aclose())

    assert request_count == 2
    assert frames[0].retry_count == 1


def test_region_client_does_not_retry_non_retryable_http_status() -> None:
    request_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal request_count
        request_count += 1
        return httpx.Response(403, request=request)

    http_client = httpx.AsyncClient(
        base_url="https://example.test", transport=httpx.MockTransport(handler)
    )
    client = JaxaHimawariRegionClient(http_client)

    with pytest.raises(httpx.HTTPStatusError):
        asyncio.run(
            client.fetch_sequence(
                products=("VIS",),
                start=datetime(2026, 8, 28, 0, 10, tzinfo=UTC),
                end=datetime(2026, 8, 28, 0, 10, tzinfo=UTC),
                latitude=40.082,
                longitude=116.603,
                zoom=5,
                tile_radius=0,
            )
        )
    asyncio.run(http_client.aclose())

    assert request_count == 1


def test_cancel_on_error_drains_sibling_tasks() -> None:
    sibling_cancelled = False

    async def failing() -> None:
        await asyncio.sleep(0)
        raise RuntimeError("boom")

    async def sibling() -> None:
        nonlocal sibling_cancelled
        try:
            await asyncio.sleep(60)
        finally:
            sibling_cancelled = True

    async def run() -> None:
        with pytest.raises(RuntimeError, match="boom"):
            await _gather_cancel_on_error(failing(), sibling())

    asyncio.run(run())
    assert sibling_cancelled is True


def test_region_client_builds_centered_three_by_three_mosaic() -> None:
    requested_tiles = []

    def handler(request: httpx.Request) -> httpx.Response:
        requested_tiles.append(
            (int(request.url.params["x"]), int(request.url.params["y"]))
        )
        return httpx.Response(
            200,
            headers={"Content-Type": "image/png"},
            content=_png_bytes(),
            request=request,
        )

    http_client = httpx.AsyncClient(
        base_url="https://example.test",
        transport=httpx.MockTransport(handler),
    )
    client = JaxaHimawariRegionClient(http_client, base_url="https://example.test")
    frames = asyncio.run(
        client.fetch_sequence(
            products=("VIS",),
            start=datetime(2026, 8, 28, 0, 10, tzinfo=UTC),
            end=datetime(2026, 8, 28, 0, 10, tzinfo=UTC),
            latitude=40.082,
            longitude=116.603,
            zoom=5,
            tile_radius=1,
        )
    )
    asyncio.run(http_client.aclose())

    assert len(frames) == 1
    frame = frames[0]
    assert Image.open(BytesIO(frame.png_bytes)).size == (768, 768)
    assert (frame.station_pixel_x, frame.station_pixel_y) == (349, 282)
    assert frame.valid_tile_count == 9
    assert frame.expected_tile_count == 9
    assert len(frame.source_urls) == 9
    assert set(requested_tiles) == {
        (x, y) for x in (25, 26, 27) for y in (18, 19, 20)
    }


def test_region_client_accepts_audited_partial_mosaic_above_coverage_floor() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        tile = (int(request.url.params["x"]), int(request.url.params["y"]))
        if tile == (25, 18):
            return httpx.Response(503, request=request)
        return httpx.Response(
            200,
            headers={"Content-Type": "image/png"},
            content=_png_bytes(),
            request=request,
        )

    http_client = httpx.AsyncClient(
        base_url="https://example.test", transport=httpx.MockTransport(handler)
    )
    client = JaxaHimawariRegionClient(http_client, max_attempts=1)
    frames = asyncio.run(
        client.fetch_sequence(
            products=("VIS",),
            start=datetime(2026, 8, 28, 0, 10, tzinfo=UTC),
            end=datetime(2026, 8, 28, 0, 10, tzinfo=UTC),
            latitude=40.082,
            longitude=116.603,
            zoom=5,
            tile_radius=1,
        )
    )
    asyncio.run(http_client.aclose())

    assert len(frames) == 1
    assert frames[0].valid_tile_count == 8
    assert frames[0].failed_tile_count == 1
    assert len(frames[0].source_urls) == 8


def test_translation_proxy_detects_eastward_feature_motion() -> None:
    first = Image.open(BytesIO(_png_bytes(shift=0))).convert("RGB")
    latest = Image.open(BytesIO(_png_bytes(shift=16))).convert("RGB")

    result = estimate_translation_proxy(
        first,
        latest,
        latitude=40.082,
        zoom=5,
        elapsed_minutes=20,
    )

    assert result["eastward_translation_km"] > 0
    assert result["direction_deg_from_north"] == 90.0
    assert result["matching_improvement_fraction"] > 0.5
    assert result["usable_for_motion_inference"] is True


class FixedRegionClient:
    async def fetch_sequence(self, **kwargs):
        times = [
            datetime(2026, 8, 28, 0, 20, tzinfo=UTC),
            datetime(2026, 8, 28, 0, 30, tzinfo=UTC),
        ]
        frames = []
        selected_times = times if kwargs["start"] != kwargs["end"] else times[-1:]
        for product in kwargs["products"]:
            for index, observed_at in enumerate(selected_times):
                frames.append(
                    HimawariRegionFrame(
                        product=product,
                        observed_at=observed_at,
                        fetched_at=datetime(2026, 8, 28, 0, 51, tzinfo=UTC),
                        zoom=5,
                        tile_x=26,
                        tile_y=12,
                        tile_radius=0,
                        valid_tile_count=1,
                        expected_tile_count=1,
                        station_pixel_x=93,
                        station_pixel_y=26,
                        png_bytes=_png_bytes(shift=index * 8),
                        source_urls=(
                            f"https://example.test/{product}/{index}.png",
                        ),
                    )
                )
        return frames


class RecordingRawStore:
    def __init__(self) -> None:
        self.records = []

    def archive(self, **kwargs):
        self.records.append(kwargs)


class FallbackRegionClient:
    async def fetch_sequence(self, **kwargs):
        if not kwargs["products"]:
            return []
        observed_at = kwargs["end"] - timedelta(minutes=10)
        return [
            HimawariRegionFrame(
                product=product,
                observed_at=observed_at,
                fetched_at=datetime(2026, 8, 28, 0, 50, tzinfo=UTC),
                zoom=5,
                tile_x=26,
                tile_y=12,
                tile_radius=0,
                valid_tile_count=1,
                expected_tile_count=1,
                station_pixel_x=93,
                station_pixel_y=26,
                png_bytes=_png_bytes(),
                source_urls=(f"https://example.test/{product}.png",),
            )
            for product in kwargs["products"]
        ]


class MissingOptionalCloudRegionClient(FixedRegionClient):
    async def fetch_sequence(self, **kwargs):
        frames = await super().fetch_sequence(**kwargs)
        return [frame for frame in frames if frame.product not in {"CLOT", "CLTP"}]


def test_region_provider_saves_artifacts_and_marks_images_non_scalar(tmp_path) -> None:
    profile = StationProfileRepository().load("ZBAA")
    raw_store = RecordingRawStore()
    provider = JaxaHimawariRegionEvidenceProvider(
        FixedRegionClient(),
        SatelliteArtifactStore(tmp_path / "artifacts"),
        raw_store,
        sequence_products=("VIS",),
        snapshot_products=("SWR",),
        lookback_minutes=20,
        zoom=5,
        tile_radius=1,
    )
    as_of = datetime(2026, 8, 28, 0, 50, tzinfo=UTC)

    package = asyncio.run(provider.collect("ZBAA", as_of, profile))
    evidence = package.items[0]
    scene_evidence = package.items[1]

    assert evidence.source_group == "satellite_region"
    assert evidence.values["products"] == ["SWR", "VIS"]
    assert evidence.values["rendered_images_are_not_scalar_measurements"] is True
    assert evidence.values["frame_count"] == 3
    assert scene_evidence.source_group == "satellite_scene"
    assert scene_evidence.values["analyzer_version"] == "satellite-scene-v1"
    assert scene_evidence.values["semantic_status"] == "NOT_CONFIGURED"
    assert evidence.values["scene_analysis_evidence_id"] == scene_evidence.evidence_id
    assert len(raw_store.records) == 4
    assert all(
        Path(frame["artifact_path"]).is_file()
        for frame in evidence.values["frames"]
    )
    vis_summary = evidence.values["product_summaries"]["VIS"]
    assert vis_summary["translation_proxy"]["eastward_translation_km"] > 0
    assert Path(vis_summary["contact_sheet_path"]).is_file()
    assert all(
        Path(frame["annotated_artifact_path"]).is_file()
        for frame in evidence.values["frames"]
    )


def test_region_provider_reports_snapshot_fallback_and_data_age(tmp_path) -> None:
    profile = StationProfileRepository().load("ZBAA")
    provider = JaxaHimawariRegionEvidenceProvider(
        FallbackRegionClient(),
        SatelliteArtifactStore(tmp_path / "artifacts"),
        sequence_products=(),
        snapshot_products=("SWR",),
        lookback_minutes=20,
        snapshot_fallback_minutes=30,
        zoom=5,
        tile_radius=0,
    )

    package = asyncio.run(
        provider.collect(
            "ZBAA", datetime(2026, 8, 28, 0, 50, tzinfo=UTC), profile
        )
    )
    values = package.items[0].values
    summary = values["product_summaries"]["SWR"]

    assert values["requested_latest_observed_at"] == "2026-08-28T00:30:00+00:00"
    assert values["freshness_by_product"] == {"SWR": "FALLBACK"}
    assert values["data_quality_status"] == "USABLE_WITH_FALLBACK"
    assert values["endpoint_contract"] == (
        "UNDOCUMENTED_RENDERED_TILE_CGI_BEST_EFFORT"
    )
    assert values["unavailable_products"] == []
    assert summary["fallback_steps"] == 1
    assert summary["fallback_minutes"] == 10
    assert summary["data_age_minutes"] == 30


def test_region_quality_does_not_treat_sparse_cloud_products_as_core_frames(
    tmp_path,
) -> None:
    profile = StationProfileRepository().load("ZBAA")
    provider = JaxaHimawariRegionEvidenceProvider(
        MissingOptionalCloudRegionClient(),
        SatelliteArtifactStore(tmp_path / "artifacts"),
        lookback_minutes=20,
        snapshot_fallback_minutes=30,
        zoom=5,
        tile_radius=0,
    )

    package = asyncio.run(
        provider.collect(
            "ZBAA", datetime(2026, 8, 28, 0, 50, tzinfo=UTC), profile
        )
    )
    values = package.items[0].values

    assert values["unavailable_products"] == ["CLOT", "CLTP"]
    assert values["quality_required_products"] == ["SWR", "TIR", "VIS"]
    assert values["unavailable_quality_required_products"] == []
    assert values["data_quality_status"] == "CURRENT"
