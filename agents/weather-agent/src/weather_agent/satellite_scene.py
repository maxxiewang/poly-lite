"""Provider-neutral satellite scene analysis shared by every station policy."""

from __future__ import annotations

import base64
import hashlib
import json
from dataclasses import dataclass
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Any, Literal, Protocol

from agents import Agent, ModelSettings, Runner
from PIL import Image, ImageChops, ImageDraw, ImageStat
from pydantic import BaseModel, ConfigDict, Field
from weather_agent.llm_resilience import run_with_transient_model_retry
from weather_agent.structured_output import compatible_agent_output_type


SCENE_ANALYZER_VERSION = "satellite-scene-v1"
CARDINAL_SECTORS = ("N", "NE", "E", "SE", "S", "SW", "W", "NW")


@dataclass(frozen=True)
class SceneFrameInput:
    """One geolocated rendered frame; independent of any satellite provider."""

    product: str
    observed_at: datetime
    png_bytes: bytes
    focus_pixel_x: int
    focus_pixel_y: int


@dataclass(frozen=True)
class SceneVisualAsset:
    """An auditable image that may be submitted to an optional vision backend."""

    asset_id: str
    role: str
    product: str
    path: Path
    observed_at: datetime


@dataclass(frozen=True)
class SatelliteSceneRequest:
    station: str
    as_of: datetime
    frames: tuple[SceneFrameInput, ...]
    visual_assets: tuple[SceneVisualAsset, ...] = ()


class SectorBrightness(BaseModel):
    model_config = ConfigDict(extra="forbid")

    direction: str
    valid_pixel_fraction: float
    mean_luminance: float | None
    bright_pixel_fraction_proxy: float | None


class ProductSceneFacts(BaseModel):
    model_config = ConfigDict(extra="forbid")

    product: str
    frame_count: int
    first_observed_at: datetime
    latest_observed_at: datetime
    latest_valid_pixel_fraction: float
    latest_focus_valid_pixel_fraction: float
    latest_focus_mean_luminance: float | None
    latest_focus_bright_pixel_fraction_proxy: float | None
    focus_luminance_change: float | None = None
    whole_scene_mean_absolute_change: float | None = None
    brightest_rendered_sector: str | None = None
    darkest_rendered_sector: str | None = None
    sectors: list[SectorBrightness] = Field(default_factory=list)


class SatelliteSemanticInterpretation(BaseModel):
    """Visual statements only; no city heating-chain conclusion belongs here."""

    model_config = ConfigDict(extra="forbid")

    focus_obstruction: Literal["CLEAR", "PARTIAL", "EXTENSIVE", "UNRESOLVED"]
    field_morphology: list[str] = Field(default_factory=list)
    temporal_evolution: Literal[
        "APPROACHING",
        "DEPARTING",
        "PERSISTENT",
        "DEVELOPING",
        "DISSIPATING",
        "UNRESOLVED",
    ]
    directional_observations: list[str] = Field(default_factory=list)
    confidence: Literal["LOW", "MEDIUM", "HIGH"]
    supporting_asset_ids: list[str] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)


class SatelliteSceneAnalysis(BaseModel):
    model_config = ConfigDict(extra="forbid")

    analyzer_version: str
    station: str
    as_of: datetime
    products: dict[str, ProductSceneFacts]
    semantic_status: str
    semantic_backend: str | None = None
    semantic_error_type: str | None = None
    semantic_failure_category: str | None = None
    semantic_interpretation: SatelliteSemanticInterpretation | None = None
    semantic_validation_warnings: list[str] = Field(default_factory=list)
    semantic_cache_hit: bool = False
    semantic_cache_key: str | None = None
    limitations: list[str] = Field(default_factory=list)


class SatelliteVisionBackend(Protocol):
    name: str

    async def analyze(
        self,
        request: SatelliteSceneRequest,
        deterministic_facts: dict[str, ProductSceneFacts],
    ) -> SatelliteSemanticInterpretation: ...


class CommonSatelliteSceneAnalyzer:
    """Measure reproducible spatial facts, then optionally request image semantics."""

    def __init__(
        self,
        semantic_backend: SatelliteVisionBackend | None = None,
        semantic_cache: FileSatelliteSemanticCache | None = None,
    ) -> None:
        self.semantic_backend = semantic_backend
        self.semantic_cache = semantic_cache

    async def analyze(self, request: SatelliteSceneRequest) -> SatelliteSceneAnalysis:
        if request.as_of.tzinfo is None:
            raise ValueError("satellite scene as_of must be timezone-aware")
        if not request.frames:
            raise ValueError("satellite scene requires at least one frame")
        grouped: dict[str, list[SceneFrameInput]] = {}
        for frame in request.frames:
            if frame.observed_at.tzinfo is None:
                raise ValueError("satellite frame time must be timezone-aware")
            if frame.observed_at > request.as_of:
                raise ValueError("satellite scene cannot contain future frames")
            grouped.setdefault(frame.product, []).append(frame)
        facts = {
            product: _analyze_product(frames)
            for product, frames in sorted(grouped.items())
        }
        limitations = [
            "Rendered brightness is a display-space proxy, not a calibrated physical retrieval.",
            "Directional sectors describe the image around the focus point; wind determines which sector is meteorologically upstream.",
            "Rendered SWR colors must never be converted to scalar W/m^2 by this analyzer.",
        ]
        if self.semantic_backend is None:
            return SatelliteSceneAnalysis(
                analyzer_version=SCENE_ANALYZER_VERSION,
                station=request.station,
                as_of=request.as_of,
                products=facts,
                semantic_status="NOT_CONFIGURED",
                limitations=limitations,
            )
        cache_key = None
        if self.semantic_cache is not None:
            cache_key = self.semantic_cache.key(request, self.semantic_backend.name)
            cached = self.semantic_cache.load(cache_key)
            if cached is not None:
                return SatelliteSceneAnalysis(
                    analyzer_version=SCENE_ANALYZER_VERSION,
                    station=request.station,
                    as_of=request.as_of,
                    products=facts,
                    semantic_status="SUCCEEDED",
                    semantic_backend=self.semantic_backend.name,
                    semantic_interpretation=cached,
                    semantic_validation_warnings=_semantic_validation_warnings(
                        cached, facts
                    ),
                    semantic_cache_hit=True,
                    semantic_cache_key=cache_key,
                    limitations=limitations,
                )
        try:
            interpretation = await self.semantic_backend.analyze(request, facts)
            known_assets = {asset.asset_id for asset in request.visual_assets}
            unknown_assets = set(interpretation.supporting_asset_ids) - known_assets
            if unknown_assets:
                raise ValueError(
                    "vision backend cited unknown assets: "
                    + ", ".join(sorted(unknown_assets))
                )
        except Exception as error:
            return SatelliteSceneAnalysis(
                analyzer_version=SCENE_ANALYZER_VERSION,
                station=request.station,
                as_of=request.as_of,
                products=facts,
                semantic_status="FAILED",
                semantic_backend=self.semantic_backend.name,
                semantic_error_type=type(error).__name__,
                semantic_failure_category=classify_vision_failure(error),
                semantic_cache_key=cache_key,
                limitations=limitations
                + ["Semantic vision failed; deterministic scene facts remain usable."],
            )
        if self.semantic_cache is not None and cache_key is not None:
            self.semantic_cache.save(cache_key, interpretation)
        return SatelliteSceneAnalysis(
            analyzer_version=SCENE_ANALYZER_VERSION,
            station=request.station,
            as_of=request.as_of,
            products=facts,
            semantic_status="SUCCEEDED",
            semantic_backend=self.semantic_backend.name,
            semantic_interpretation=interpretation,
            semantic_validation_warnings=_semantic_validation_warnings(
                interpretation, facts
            ),
            semantic_cache_key=cache_key,
            limitations=limitations,
        )


class FileSatelliteSemanticCache:
    """Content-addressed semantic cache shared across provider runs."""

    def __init__(self, root: str | Path) -> None:
        self.root = Path(root)

    def key(self, request: SatelliteSceneRequest, backend_name: str) -> str:
        assets = []
        for asset in request.visual_assets:
            assets.append(
                {
                    "asset_id": asset.asset_id,
                    "role": asset.role,
                    "product": asset.product,
                    "sha256": hashlib.sha256(asset.path.read_bytes()).hexdigest(),
                }
            )
        canonical = json.dumps(
            {
                "analyzer_version": SCENE_ANALYZER_VERSION,
                "backend": backend_name,
                "assets": assets,
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
        return hashlib.sha256(canonical).hexdigest()

    def load(self, key: str) -> SatelliteSemanticInterpretation | None:
        path = self.root / f"{key}.json"
        if not path.is_file():
            return None
        try:
            return SatelliteSemanticInterpretation.model_validate_json(
                path.read_text(encoding="utf-8")
            )
        except (OSError, ValueError):
            return None

    def save(self, key: str, value: SatelliteSemanticInterpretation) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        path = self.root / f"{key}.json"
        data = value.model_dump_json(indent=2).encode("utf-8")
        temporary = path.with_suffix(".json.tmp")
        temporary.write_bytes(data)
        temporary.replace(path)


class OpenAIAgentsSatelliteVisionBackend:
    """Optional OpenAI Agents SDK adapter; provider capability is configured externally."""

    def __init__(
        self,
        model: str | Any,
        *,
        model_name: str,
        max_assets: int = 5,
        image_detail: Literal["low", "high", "auto"] = "high",
        max_attempts: int = 2,
        retry_backoff_seconds: float = 1.0,
        base_url: str | None = None,
        model_settings: ModelSettings | None = None,
    ) -> None:
        self.model = model
        self.model_name = model_name
        self.name = f"openai-agents:{model_name}"
        self.max_assets = max_assets
        self.image_detail = image_detail
        self.max_attempts = max_attempts
        self.retry_backoff_seconds = retry_backoff_seconds
        self.base_url = base_url
        self.model_settings = model_settings or ModelSettings()

    def build_agent(self) -> Agent:
        return Agent(
            name="Common Satellite Scene Interpreter",
            instructions=_vision_instructions(),
            model=self.model,
            model_settings=self.model_settings,
            output_type=compatible_agent_output_type(
                SatelliteSemanticInterpretation, base_url=self.base_url
            ),
        )

    async def analyze(
        self,
        request: SatelliteSceneRequest,
        deterministic_facts: dict[str, ProductSceneFacts],
    ) -> SatelliteSemanticInterpretation:
        selected_assets = request.visual_assets[: self.max_assets]
        if not selected_assets:
            raise ValueError("vision backend requires visual assets")
        agent = self.build_agent()
        manifest = [
            {
                "asset_id": asset.asset_id,
                "role": asset.role,
                "product": asset.product,
                "observed_at": asset.observed_at.isoformat(),
            }
            for asset in selected_assets
        ]
        content: list[dict[str, Any]] = [
            {
                "type": "input_text",
                "text": json.dumps(
                    {
                        "station": request.station,
                        "as_of": request.as_of.isoformat(),
                        "assets": manifest,
                        "deterministic_rendered_metrics": {
                            key: value.model_dump(mode="json")
                            for key, value in deterministic_facts.items()
                        },
                    },
                    ensure_ascii=False,
                    separators=(",", ":"),
                ),
            }
        ]
        for asset in selected_assets:
            content.append(
                {
                    "type": "input_text",
                    "text": f"asset_id={asset.asset_id}",
                }
            )
            content.append(
                {
                    "type": "input_image",
                    "image_url": _png_data_url(asset.path),
                    "detail": self.image_detail,
                }
            )
        result = await run_with_transient_model_retry(
            lambda: Runner.run(
                agent,
                input=[{"role": "user", "content": content}],
                max_turns=2,
            ),
            max_attempts=self.max_attempts,
            backoff_seconds=self.retry_backoff_seconds,
        )
        output = result.final_output
        if not isinstance(output, SatelliteSemanticInterpretation):
            raise TypeError("vision backend returned an unexpected output type")
        return output


def _analyze_product(frames: list[SceneFrameInput]) -> ProductSceneFacts:
    ordered = sorted(frames, key=lambda frame: frame.observed_at)
    latest = ordered[-1]
    latest_image = Image.open(BytesIO(latest.png_bytes)).convert("RGBA")
    latest_metrics = _region_metrics(
        latest_image,
        latest.focus_pixel_x,
        latest.focus_pixel_y,
        radius=14,
    )
    sectors = _sector_metrics(
        latest_image,
        latest.focus_pixel_x,
        latest.focus_pixel_y,
    )
    valid_sectors = [sector for sector in sectors if sector.mean_luminance is not None]
    result = ProductSceneFacts(
        product=latest.product,
        frame_count=len(ordered),
        first_observed_at=ordered[0].observed_at,
        latest_observed_at=latest.observed_at,
        latest_valid_pixel_fraction=_valid_fraction(latest_image),
        latest_focus_valid_pixel_fraction=latest_metrics["valid_pixel_fraction"],
        latest_focus_mean_luminance=latest_metrics["mean_luminance"],
        latest_focus_bright_pixel_fraction_proxy=latest_metrics[
            "bright_pixel_fraction_proxy"
        ],
        brightest_rendered_sector=(
            max(valid_sectors, key=lambda sector: sector.mean_luminance or -1).direction
            if valid_sectors
            else None
        ),
        darkest_rendered_sector=(
            min(valid_sectors, key=lambda sector: sector.mean_luminance or 256).direction
            if valid_sectors
            else None
        ),
        sectors=sectors,
    )
    if len(ordered) < 2:
        return result
    first = ordered[0]
    first_image = Image.open(BytesIO(first.png_bytes)).convert("RGBA")
    first_metrics = _region_metrics(
        first_image,
        first.focus_pixel_x,
        first.focus_pixel_y,
        radius=14,
    )
    if (
        first_metrics["mean_luminance"] is not None
        and latest_metrics["mean_luminance"] is not None
    ):
        result.focus_luminance_change = round(
            latest_metrics["mean_luminance"] - first_metrics["mean_luminance"], 3
        )
    if first_image.size == latest_image.size:
        difference = ImageChops.difference(
            first_image.convert("RGB"), latest_image.convert("RGB")
        ).convert("L")
        result.whole_scene_mean_absolute_change = round(
            ImageStat.Stat(difference).mean[0], 3
        )
    return result


def _sector_metrics(
    image: Image.Image,
    focus_x: int,
    focus_y: int,
    *,
    inner_radius: int = 24,
    outer_radius: int = 112,
) -> list[SectorBrightness]:
    alpha = image.getchannel("A")
    gray = image.convert("RGB").convert("L")
    result = []
    # PIL angles start at east and increase clockwise in image coordinates.
    sector_center_angles = {
        "N": 270,
        "NE": 315,
        "E": 0,
        "SE": 45,
        "S": 90,
        "SW": 135,
        "W": 180,
        "NW": 225,
    }
    for direction in CARDINAL_SECTORS:
        mask = Image.new("L", image.size, 0)
        draw = ImageDraw.Draw(mask)
        center = sector_center_angles[direction]
        box = (
            focus_x - outer_radius,
            focus_y - outer_radius,
            focus_x + outer_radius,
            focus_y + outer_radius,
        )
        draw.pieslice(box, center - 22.5, center + 22.5, fill=255)
        draw.ellipse(
            (
                focus_x - inner_radius,
                focus_y - inner_radius,
                focus_x + inner_radius,
                focus_y + inner_radius,
            ),
            fill=0,
        )
        valid_mask = ImageChops.multiply(mask, alpha)
        histogram = gray.histogram(mask=valid_mask)
        valid_pixels = sum(histogram)
        geometric_pixels = sum(mask.histogram()[1:])
        result.append(
            SectorBrightness(
                direction=direction,
                valid_pixel_fraction=round(
                    valid_pixels / geometric_pixels if geometric_pixels else 0.0, 4
                ),
                mean_luminance=(
                    round(ImageStat.Stat(gray, mask=valid_mask).mean[0], 3)
                    if valid_pixels
                    else None
                ),
                bright_pixel_fraction_proxy=(
                    round(sum(histogram[180:]) / valid_pixels, 4)
                    if valid_pixels
                    else None
                ),
            )
        )
    return result


def _region_metrics(
    image: Image.Image,
    focus_x: int,
    focus_y: int,
    *,
    radius: int,
) -> dict[str, float | None]:
    left = max(0, focus_x - radius)
    top = max(0, focus_y - radius)
    right = min(image.width, focus_x + radius + 1)
    bottom = min(image.height, focus_y + radius + 1)
    if left >= right or top >= bottom:
        return {
            "valid_pixel_fraction": 0.0,
            "mean_luminance": None,
            "bright_pixel_fraction_proxy": None,
        }
    crop = image.crop((left, top, right, bottom))
    alpha = crop.getchannel("A")
    gray = crop.convert("RGB").convert("L")
    histogram = gray.histogram(mask=alpha)
    valid_pixels = sum(histogram)
    total_pixels = crop.width * crop.height
    return {
        "valid_pixel_fraction": round(valid_pixels / total_pixels, 4),
        "mean_luminance": (
            round(ImageStat.Stat(gray, mask=alpha).mean[0], 3)
            if valid_pixels
            else None
        ),
        "bright_pixel_fraction_proxy": (
            round(sum(histogram[180:]) / valid_pixels, 4)
            if valid_pixels
            else None
        ),
    }


def _valid_fraction(image: Image.Image) -> float:
    alpha = image.getchannel("A")
    return round(sum(alpha.histogram()[1:]) / (image.width * image.height), 4)


def _png_data_url(path: Path) -> str:
    if path.suffix.lower() != ".png":
        raise ValueError("satellite vision assets must be PNG")
    return "data:image/png;base64," + base64.b64encode(path.read_bytes()).decode("ascii")


def _vision_instructions() -> str:
    return """You analyze geostationary satellite images for reusable spatial facts.
Do not forecast temperature and do not apply station-specific climate rules.
The focus airport is marked in red and neighboring airports in cyan. Compare
timestamps and products explicitly. Describe cloud coverage at the focus,
field morphology, directional differences, and visible evolution. Do not infer
motion unless multiple frames visibly support it. Never decode rendered SWR
colors into scalar W/m^2. Cite only supplied asset_ids. Treat deterministic
brightness values as display-space proxies, not calibrated cloud retrievals.
Return only SatelliteSemanticInterpretation."""


def classify_vision_failure(error: Exception) -> str:
    """Stable operational categories without persisting provider error text."""
    name = type(error).__name__.lower()
    message = str(error).lower()
    combined = f"{name} {message}"
    if "timeout" in combined or "timed out" in combined:
        return "TIMEOUT"
    if any(token in combined for token in ("authentication", "unauthorized", "api key", "401")):
        return "AUTHENTICATION"
    if "rate limit" in combined or "429" in combined:
        return "RATE_LIMIT"
    if "image" in combined and any(
        token in combined for token in ("unsupported", "not support", "invalid content")
    ):
        return "UNSUPPORTED_IMAGE_INPUT"
    if any(token in combined for token in ("json_schema", "response_format", "structured output")):
        return "UNSUPPORTED_STRUCTURED_OUTPUT"
    if any(token in combined for token in ("badrequest", "api status", "server error", "502", "503")):
        return "UPSTREAM_API_ERROR"
    if "modelbehavior" in combined or "validation" in combined:
        return "INVALID_MODEL_OUTPUT"
    return "UNKNOWN"


def _semantic_validation_warnings(
    interpretation: SatelliteSemanticInterpretation,
    facts: dict[str, ProductSceneFacts],
) -> list[str]:
    """Catch obvious internal contradictions without inventing meteorology."""
    warnings = []
    description = " ".join(
        interpretation.field_morphology
        + interpretation.directional_observations
        + interpretation.uncertainties
    ).lower()
    strong_cloud_phrases = (
        "extensive cloud",
        "substantial cloud",
        "substantial visible cloud",
        "broad cloud shield",
        "overcast at the focus",
        "persistent low cloud obstruction",
    )
    clear_phrases = (
        "cloud-free at the focus",
        "clear at the focus",
        "focus is clear",
    )
    if interpretation.focus_obstruction == "CLEAR" and any(
        phrase in description for phrase in strong_cloud_phrases
    ):
        warnings.append(
            "focus_obstruction=CLEAR conflicts with the semantic description of strong cloud coverage."
        )
    if interpretation.focus_obstruction == "EXTENSIVE" and any(
        phrase in description for phrase in clear_phrases
    ):
        warnings.append(
            "focus_obstruction=EXTENSIVE conflicts with a semantic description of a clear focus."
        )
    if (
        interpretation.temporal_evolution != "UNRESOLVED"
        and not any(product.frame_count >= 2 for product in facts.values())
    ):
        warnings.append(
            "Temporal evolution was asserted although no product has multiple frames."
        )
    if not interpretation.supporting_asset_ids:
        warnings.append("Semantic interpretation cites no supporting visual asset.")
    return warnings
