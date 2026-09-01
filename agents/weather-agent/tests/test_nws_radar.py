import asyncio
from datetime import datetime, timedelta, timezone
from io import BytesIO

import httpx
from agents import ModelSettings
from agents.agent_output import AgentOutputSchemaBase
from PIL import Image

from weather_agent.nws_radar import (
    NwsRadarEvidenceProvider,
    NwsRadarFrame,
    NwsRidgeRadarClient,
    RadarArtifactStore,
    _airport_pixel,
)
from weather_agent.profiles import StationProfileRepository
from weather_agent.radar_scene import OpenAIAgentsRadarVisionBackend


UTC = timezone.utc


def test_deepseek_radar_backend_preserves_settings_and_schema() -> None:
    backend = OpenAIAgentsRadarVisionBackend(
        "fake-model",
        model_name="deepseek-v4-flash-vision-exp",
        base_url="https://api.deepseek.com",
        model_settings=ModelSettings(max_tokens=1024),
    )

    agent = backend.build_agent()

    assert agent.model_settings.max_tokens == 1024
    assert isinstance(agent.output_type, AgentOutputSchemaBase)


def _gif() -> bytes:
    output = BytesIO()
    Image.new("RGB", (600, 550), (245, 245, 245)).save(output, format="GIF")
    return output.getvalue()


def _png() -> bytes:
    output = BytesIO()
    Image.new("RGB", (600, 550), (245, 245, 245)).save(output, format="PNG")
    return output.getvalue()


def test_ridge_client_uses_last_modified_and_converts_gif_to_png() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        slot = int(request.url.path.rsplit("_", 1)[1].split(".", 1)[0])
        minute = 30 - slot * 2
        return httpx.Response(
            200,
            content=_gif(),
            headers={
                "Content-Type": "image/gif",
                "Last-Modified": f"Fri, 28 Aug 2026 13:{minute:02d}:00 GMT",
            },
        )

    async def run():
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(handler), base_url="https://radar.test"
        ) as client:
            return await NwsRidgeRadarClient(
                client, clock=lambda: datetime(2026, 8, 28, 13, 35, tzinfo=UTC)
            ).fetch_sequence(
                "KFWS",
                as_of=datetime(2026, 8, 28, 13, 35, tzinfo=UTC),
                lookback_minutes=20,
                frame_count=3,
            )

    frames = asyncio.run(run())

    # Identical rendered frames are content-deduplicated.
    assert len(frames) == 1
    assert frames[0].observed_at == datetime(2026, 8, 28, 13, 30, tzinfo=UTC)
    assert frames[0].png_bytes.startswith(b"\x89PNG")


def test_radar_provider_archives_region_and_scene(tmp_path) -> None:
    class FixedClient:
        async def fetch_sequence(self, radar_site, *, as_of, **kwargs):
            return [
                NwsRadarFrame(
                    radar_site=radar_site,
                    slot=index,
                    observed_at=as_of - timedelta(minutes=4 - index * 2),
                    fetched_at=as_of,
                    png_bytes=_png() + bytes([index]),
                    source_url=f"https://radar.test/{radar_site}_{index}.gif",
                )
                for index in range(3)
            ]

    profile = StationProfileRepository().load("KDAL")
    as_of = datetime(2026, 8, 28, 13, 35, tzinfo=UTC)
    provider = NwsRadarEvidenceProvider(
        FixedClient(), RadarArtifactStore(tmp_path), lookback_minutes=20
    )

    package = asyncio.run(provider.collect("KDAL", as_of, profile))

    assert {item.source_group for item in package.items} == {
        "radar_region",
        "radar_scene",
    }
    region = next(item for item in package.items if item.source_group == "radar_region")
    assert region.values["radar_site"] == "KFWS"
    assert region.values["frame_count"] == 3
    scene = next(item for item in package.items if item.source_group == "radar_scene")
    assert scene.values["frame_count"] == 3
    assert scene.values["semantic_status"] == "NOT_CONFIGURED"
    assert 330 < _airport_pixel((600, 550), profile)[0] < 370
