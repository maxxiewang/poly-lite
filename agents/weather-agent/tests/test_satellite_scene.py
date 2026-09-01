import asyncio
from datetime import datetime, timezone
from io import BytesIO

from agents import ModelSettings
from agents.agent_output import AgentOutputSchemaBase
from PIL import Image, ImageDraw

from weather_agent.satellite_scene import (
    CommonSatelliteSceneAnalyzer,
    FileSatelliteSemanticCache,
    OpenAIAgentsSatelliteVisionBackend,
    SatelliteSceneRequest,
    SatelliteSemanticInterpretation,
    SceneFrameInput,
    SceneVisualAsset,
)


UTC = timezone.utc


def test_deepseek_satellite_backend_preserves_settings_and_schema() -> None:
    backend = OpenAIAgentsSatelliteVisionBackend(
        "fake-model",
        model_name="deepseek-v4-flash-vision-exp",
        base_url="https://api.deepseek.com",
        model_settings=ModelSettings(max_tokens=1024),
    )

    agent = backend.build_agent()

    assert agent.model_settings.max_tokens == 1024
    assert isinstance(agent.output_type, AgentOutputSchemaBase)


def _scene_png(*, focus_value: int, east_value: int = 40) -> bytes:
    image = Image.new("RGBA", (256, 256), (40, 40, 40, 255))
    draw = ImageDraw.Draw(image)
    draw.rectangle((114, 114, 142, 142), fill=(focus_value,) * 3 + (255,))
    draw.polygon(
        [(152, 104), (240, 128), (152, 152)],
        fill=(east_value,) * 3 + (255,),
    )
    output = BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def test_common_scene_analyzer_emits_station_independent_spatial_facts() -> None:
    request = SatelliteSceneRequest(
        station="TEST",
        as_of=datetime(2026, 8, 28, 1, 0, tzinfo=UTC),
        frames=(
            SceneFrameInput(
                product="VIS",
                observed_at=datetime(2026, 8, 28, 0, 40, tzinfo=UTC),
                png_bytes=_scene_png(focus_value=80, east_value=220),
                focus_pixel_x=128,
                focus_pixel_y=128,
            ),
            SceneFrameInput(
                product="VIS",
                observed_at=datetime(2026, 8, 28, 0, 50, tzinfo=UTC),
                png_bytes=_scene_png(focus_value=160, east_value=240),
                focus_pixel_x=128,
                focus_pixel_y=128,
            ),
        ),
    )

    result = asyncio.run(CommonSatelliteSceneAnalyzer().analyze(request))
    facts = result.products["VIS"]

    assert result.station == "TEST"
    assert result.semantic_status == "NOT_CONFIGURED"
    assert facts.frame_count == 2
    assert facts.focus_luminance_change > 0
    assert facts.brightest_rendered_sector == "E"
    assert {sector.direction for sector in facts.sectors} == {
        "N",
        "NE",
        "E",
        "SE",
        "S",
        "SW",
        "W",
        "NW",
    }


class FixedVisionBackend:
    name = "fixed-vision"

    async def analyze(self, request, deterministic_facts):
        return SatelliteSemanticInterpretation(
            focus_obstruction="EXTENSIVE",
            field_morphology=["broad cloud shield"],
            temporal_evolution="PERSISTENT",
            directional_observations=["bright field east of focus"],
            confidence="HIGH",
            supporting_asset_ids=[request.visual_assets[0].asset_id],
            uncertainties=[],
        )


def test_common_scene_analyzer_accepts_replaceable_semantic_backend(tmp_path) -> None:
    image_path = tmp_path / "vis.png"
    image_path.write_bytes(_scene_png(focus_value=180, east_value=220))
    observed_at = datetime(2026, 8, 28, 0, 50, tzinfo=UTC)
    request = SatelliteSceneRequest(
        station="ANY",
        as_of=datetime(2026, 8, 28, 1, 0, tzinfo=UTC),
        frames=(
            SceneFrameInput(
                product="VIS",
                observed_at=observed_at,
                png_bytes=image_path.read_bytes(),
                focus_pixel_x=128,
                focus_pixel_y=128,
            ),
        ),
        visual_assets=(
            SceneVisualAsset(
                asset_id="vis-sequence",
                role="time_sequence_contact_sheet",
                product="VIS",
                path=image_path,
                observed_at=observed_at,
            ),
        ),
    )

    result = asyncio.run(
        CommonSatelliteSceneAnalyzer(FixedVisionBackend()).analyze(request)
    )

    assert result.semantic_status == "SUCCEEDED"
    assert result.semantic_backend == "fixed-vision"
    assert result.semantic_interpretation.focus_obstruction == "EXTENSIVE"


class FailingVisionBackend:
    name = "failing-vision"

    async def analyze(self, request, deterministic_facts):
        raise TimeoutError("simulated provider timeout")


def test_semantic_failure_does_not_discard_deterministic_facts() -> None:
    observed_at = datetime(2026, 8, 28, 0, 50, tzinfo=UTC)
    request = SatelliteSceneRequest(
        station="ANY",
        as_of=datetime(2026, 8, 28, 1, 0, tzinfo=UTC),
        frames=(
            SceneFrameInput(
                product="VIS",
                observed_at=observed_at,
                png_bytes=_scene_png(focus_value=180),
                focus_pixel_x=128,
                focus_pixel_y=128,
            ),
        ),
    )

    result = asyncio.run(
        CommonSatelliteSceneAnalyzer(FailingVisionBackend()).analyze(request)
    )

    assert result.semantic_status == "FAILED"
    assert result.semantic_error_type == "TimeoutError"
    assert result.semantic_failure_category == "TIMEOUT"
    assert result.products["VIS"].latest_focus_mean_luminance is not None


class ContradictoryVisionBackend:
    name = "contradictory-vision"

    async def analyze(self, request, deterministic_facts):
        return SatelliteSemanticInterpretation(
            focus_obstruction="CLEAR",
            field_morphology=["substantial cloud coverage at the focus"],
            temporal_evolution="APPROACHING",
            directional_observations=[],
            confidence="HIGH",
            supporting_asset_ids=[request.visual_assets[0].asset_id],
            uncertainties=["The frames support persistent low cloud obstruction."],
        )


def test_semantic_validation_flags_obvious_internal_conflicts(tmp_path) -> None:
    image_path = tmp_path / "one.png"
    image_path.write_bytes(_scene_png(focus_value=180))
    observed_at = datetime(2026, 8, 28, 0, 50, tzinfo=UTC)
    request = SatelliteSceneRequest(
        station="ANY",
        as_of=observed_at,
        frames=(
            SceneFrameInput(
                product="VIS",
                observed_at=observed_at,
                png_bytes=image_path.read_bytes(),
                focus_pixel_x=128,
                focus_pixel_y=128,
            ),
        ),
        visual_assets=(
            SceneVisualAsset(
                asset_id="one",
                role="snapshot",
                product="VIS",
                path=image_path,
                observed_at=observed_at,
            ),
        ),
    )

    result = asyncio.run(
        CommonSatelliteSceneAnalyzer(ContradictoryVisionBackend()).analyze(request)
    )

    assert len(result.semantic_validation_warnings) == 2


class CountingVisionBackend(FixedVisionBackend):
    name = "counting-vision"

    def __init__(self):
        self.calls = 0

    async def analyze(self, request, deterministic_facts):
        self.calls += 1
        return await super().analyze(request, deterministic_facts)


def test_semantic_result_is_cached_by_image_content_and_backend(tmp_path) -> None:
    image_path = tmp_path / "cached.png"
    image_path.write_bytes(_scene_png(focus_value=180))
    observed_at = datetime(2026, 8, 28, 0, 50, tzinfo=UTC)
    request = SatelliteSceneRequest(
        station="ANY",
        as_of=observed_at,
        frames=(
            SceneFrameInput(
                product="VIS",
                observed_at=observed_at,
                png_bytes=image_path.read_bytes(),
                focus_pixel_x=128,
                focus_pixel_y=128,
            ),
        ),
        visual_assets=(
            SceneVisualAsset(
                asset_id="cached",
                role="snapshot",
                product="VIS",
                path=image_path,
                observed_at=observed_at,
            ),
        ),
    )
    backend = CountingVisionBackend()
    analyzer = CommonSatelliteSceneAnalyzer(
        backend,
        FileSatelliteSemanticCache(tmp_path / "cache"),
    )

    first = asyncio.run(analyzer.analyze(request))
    second = asyncio.run(analyzer.analyze(request))

    assert first.semantic_cache_hit is False
    assert second.semantic_cache_hit is True
    assert first.semantic_cache_key == second.semantic_cache_key
    assert backend.calls == 1
