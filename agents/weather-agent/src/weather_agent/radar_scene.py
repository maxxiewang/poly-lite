"""Provider-neutral semantic interpretation of archived weather-radar images."""

from __future__ import annotations

import base64
import hashlib
import json
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Literal, Protocol

from agents import Agent, ModelSettings, Runner
from pydantic import BaseModel, ConfigDict, Field
from weather_agent.llm_resilience import run_with_transient_model_retry
from weather_agent.structured_output import compatible_agent_output_type

from weather_agent.satellite_scene import classify_vision_failure


RADAR_ANALYZER_VERSION = "radar-scene-v2"


@dataclass(frozen=True)
class RadarVisualAsset:
    asset_id: str
    role: str
    product: str
    path: Path
    observed_at: datetime


@dataclass(frozen=True)
class RadarSceneRequest:
    station: str
    radar_site: str
    as_of: datetime
    frame_times: tuple[datetime, ...]
    visual_assets: tuple[RadarVisualAsset, ...]


class RadarSemanticInterpretation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    focus_precipitation: Literal[
        "NONE", "LIGHT", "MODERATE", "HEAVY", "UNRESOLVED"
    ]
    convective_echoes: Literal[
        "NONE", "ISOLATED", "SCATTERED", "ORGANIZED", "UNRESOLVED"
    ]
    temporal_evolution: Literal[
        "APPROACHING",
        "DEPARTING",
        "DEVELOPING",
        "WEAKENING",
        "PERSISTENT",
        "UNRESOLVED",
    ]
    outflow_boundary_signal: Literal["NONE", "POSSIBLE", "LIKELY", "UNRESOLVED"]
    threat_to_focus: Literal["LOW", "MEDIUM", "HIGH", "UNRESOLVED"]
    spatial_observations: list[str] = Field(default_factory=list)
    confidence: Literal["LOW", "MEDIUM", "HIGH"]
    supporting_asset_ids: list[str] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)


class RadarSceneAnalysis(BaseModel):
    model_config = ConfigDict(extra="forbid")

    analyzer_version: str
    station: str
    radar_site: str
    as_of: datetime
    frame_count: int
    first_observed_at: datetime
    latest_observed_at: datetime
    semantic_status: str
    semantic_backend: str | None = None
    semantic_error_type: str | None = None
    semantic_failure_category: str | None = None
    semantic_interpretation: RadarSemanticInterpretation | None = None
    semantic_cache_hit: bool = False
    semantic_cache_key: str | None = None
    limitations: list[str] = Field(default_factory=list)


class RadarVisionBackend(Protocol):
    name: str

    async def analyze(self, request: RadarSceneRequest) -> RadarSemanticInterpretation: ...


class CommonRadarSceneAnalyzer:
    def __init__(
        self,
        semantic_backend: RadarVisionBackend | None = None,
        semantic_cache: FileRadarSemanticCache | None = None,
    ) -> None:
        self.semantic_backend = semantic_backend
        self.semantic_cache = semantic_cache

    async def analyze(self, request: RadarSceneRequest) -> RadarSceneAnalysis:
        if request.as_of.tzinfo is None:
            raise ValueError("radar scene as_of must be timezone-aware")
        if not request.visual_assets or not request.frame_times:
            raise ValueError("radar scene requires at least one visual asset")
        for observed_at in request.frame_times:
            if observed_at.tzinfo is None or observed_at > request.as_of:
                raise ValueError("radar scene contains an invalid frame time")
        for asset in request.visual_assets:
            if asset.observed_at.tzinfo is None:
                raise ValueError("radar frame time must be timezone-aware")
            if asset.observed_at > request.as_of:
                raise ValueError("radar scene cannot contain future frames")
        ordered_times = sorted(request.frame_times)
        limitations = [
            "RIDGE display colours are rendered reflectivity classes, not decoded dBZ values.",
            "Frame time uses the NWS HTTP Last-Modified publication time as a conservative proxy.",
            "The red KDAL marker is derived from an approximate local-radar map projection.",
            "A reflectivity-only image cannot by itself prove an outflow boundary or surface temperature change.",
        ]
        common = {
            "analyzer_version": RADAR_ANALYZER_VERSION,
            "station": request.station,
            "radar_site": request.radar_site,
            "as_of": request.as_of,
            "frame_count": len(ordered_times),
            "first_observed_at": ordered_times[0],
            "latest_observed_at": ordered_times[-1],
            "limitations": limitations,
        }
        if self.semantic_backend is None:
            return RadarSceneAnalysis(**common, semantic_status="NOT_CONFIGURED")
        cache_key = None
        if self.semantic_cache is not None:
            cache_key = self.semantic_cache.key(request, self.semantic_backend.name)
            cached = self.semantic_cache.load(cache_key)
            if cached is not None:
                return RadarSceneAnalysis(
                    **common,
                    semantic_status="SUCCEEDED",
                    semantic_backend=self.semantic_backend.name,
                    semantic_interpretation=cached,
                    semantic_cache_hit=True,
                    semantic_cache_key=cache_key,
                )
        try:
            interpretation = await self.semantic_backend.analyze(request)
            known_assets = {asset.asset_id for asset in request.visual_assets}
            unknown = set(interpretation.supporting_asset_ids) - known_assets
            if unknown:
                raise ValueError(
                    "radar vision backend cited unknown assets: "
                    + ", ".join(sorted(unknown))
                )
        except Exception as error:
            return RadarSceneAnalysis(
                **common,
                semantic_status="FAILED",
                semantic_backend=self.semantic_backend.name,
                semantic_error_type=type(error).__name__,
                semantic_failure_category=classify_vision_failure(error),
                semantic_cache_key=cache_key,
            )
        if self.semantic_cache is not None and cache_key is not None:
            self.semantic_cache.save(cache_key, interpretation)
        return RadarSceneAnalysis(
            **common,
            semantic_status="SUCCEEDED",
            semantic_backend=self.semantic_backend.name,
            semantic_interpretation=interpretation,
            semantic_cache_key=cache_key,
        )


class FileRadarSemanticCache:
    def __init__(self, root: str | Path) -> None:
        self.root = Path(root)

    def key(self, request: RadarSceneRequest, backend_name: str) -> str:
        canonical = json.dumps(
            {
                "analyzer_version": RADAR_ANALYZER_VERSION,
                "backend": backend_name,
                "station": request.station,
                "radar_site": request.radar_site,
                "frame_times": [value.isoformat() for value in request.frame_times],
                "assets": [
                    {
                        "asset_id": asset.asset_id,
                        "sha256": hashlib.sha256(asset.path.read_bytes()).hexdigest(),
                    }
                    for asset in request.visual_assets
                ],
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
        return hashlib.sha256(canonical).hexdigest()

    def load(self, key: str) -> RadarSemanticInterpretation | None:
        path = self.root / f"{key}.json"
        if not path.is_file():
            return None
        try:
            return RadarSemanticInterpretation.model_validate_json(
                path.read_text(encoding="utf-8")
            )
        except (OSError, ValueError):
            return None

    def save(self, key: str, value: RadarSemanticInterpretation) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        path = self.root / f"{key}.json"
        temporary = path.with_suffix(".json.tmp")
        temporary.write_text(value.model_dump_json(indent=2), encoding="utf-8")
        temporary.replace(path)


class OpenAIAgentsRadarVisionBackend:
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
            name="Common Weather Radar Scene Interpreter",
            instructions=_vision_instructions(),
            model=self.model,
            model_settings=self.model_settings,
            output_type=compatible_agent_output_type(
                RadarSemanticInterpretation, base_url=self.base_url
            ),
        )

    async def analyze(self, request: RadarSceneRequest) -> RadarSemanticInterpretation:
        selected = request.visual_assets[-self.max_assets :]
        agent = self.build_agent()
        content: list[dict[str, Any]] = [
            {
                "type": "input_text",
                "text": json.dumps(
                    {
                        "station": request.station,
                        "radar_site": request.radar_site,
                        "as_of": request.as_of.isoformat(),
                        "assets": [
                            {
                                "asset_id": asset.asset_id,
                                "observed_at": asset.observed_at.isoformat(),
                            }
                            for asset in selected
                        ],
                    },
                    separators=(",", ":"),
                ),
            }
        ]
        for asset in selected:
            content.extend(
                [
                    {"type": "input_text", "text": f"asset_id={asset.asset_id}"},
                    {
                        "type": "input_image",
                        "image_url": _png_data_url(asset.path),
                        "detail": self.image_detail,
                    },
                ]
            )
        result = await run_with_transient_model_retry(
            lambda: Runner.run(
                agent, input=[{"role": "user", "content": content}], max_turns=2
            ),
            max_attempts=self.max_attempts,
            backoff_seconds=self.retry_backoff_seconds,
        )
        if not isinstance(result.final_output, RadarSemanticInterpretation):
            raise TypeError("radar vision backend returned an unexpected output type")
        return result.final_output


def _png_data_url(path: Path) -> str:
    return "data:image/png;base64," + base64.b64encode(path.read_bytes()).decode("ascii")


def _vision_instructions() -> str:
    return """Interpret an NWS RIDGE base-reflectivity image sequence.
The target airport is marked with a red cross and label. Compare timestamps in
chronological order. Report precipitation at the focus, nearby convective echo
morphology and visible evolution. Treat thin arcs as an outflow-boundary signal
only when visibly supported; reflectivity alone cannot prove surface cooling.
Red highways, black boundaries, city labels and the bottom colour legend are
static map overlays, not precipitation echoes.
Do not decode display colours into numeric dBZ and do not forecast temperature.
Cite only supplied asset_ids and return only RadarSemanticInterpretation."""
