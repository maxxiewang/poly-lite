"""NWS RIDGE II reflectivity sequences for airport convection screening."""

from __future__ import annotations

import asyncio
import hashlib
import math
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from io import BytesIO
from pathlib import Path
from typing import Callable

import httpx
from PIL import Image, ImageDraw, UnidentifiedImageError

from weather_agent.aviation_weather import RawWeatherStore
from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.profiles import StationProfile
from weather_agent.radar_scene import (
    CommonRadarSceneAnalyzer,
    RadarSceneRequest,
    RadarVisualAsset,
)


NWS_RADAR_BASE_URL = "https://radar.weather.gov"
NWS_STANDARD_PATH = "/ridge/standard"


@dataclass(frozen=True)
class NwsRadarFrame:
    radar_site: str
    slot: int
    observed_at: datetime
    fetched_at: datetime
    png_bytes: bytes
    source_url: str


class NwsRidgeRadarClient:
    def __init__(
        self,
        http_client: httpx.AsyncClient | None = None,
        *,
        base_url: str = NWS_RADAR_BASE_URL,
        timeout_seconds: float = 30.0,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self._http_client = http_client
        self.base_url = base_url
        self.timeout_seconds = timeout_seconds
        self.clock = clock or (lambda: datetime.now(timezone.utc))

    async def fetch_sequence(
        self,
        radar_site: str,
        *,
        as_of: datetime,
        lookback_minutes: int = 30,
        frame_count: int = 10,
    ) -> list[NwsRadarFrame]:
        if as_of.tzinfo is None:
            raise ValueError("radar as_of must be timezone-aware")
        if not 1 <= frame_count <= 10:
            raise ValueError("RIDGE frame count must be between 1 and 10")
        radar_site = radar_site.upper()
        if len(radar_site) != 4:
            raise ValueError("radar site must be a four-character ID")
        start = as_of.astimezone(timezone.utc) - timedelta(minutes=lookback_minutes)
        semaphore = asyncio.Semaphore(5)

        async def collect(client: httpx.AsyncClient) -> list[NwsRadarFrame]:
            results = await asyncio.gather(
                *(
                    self._fetch_frame(client, radar_site, slot, semaphore)
                    for slot in range(frame_count)
                )
            )
            by_digest: dict[str, NwsRadarFrame] = {}
            for frame in results:
                if not start <= frame.observed_at <= as_of:
                    continue
                by_digest.setdefault(hashlib.sha256(frame.png_bytes).hexdigest(), frame)
            return sorted(by_digest.values(), key=lambda frame: frame.observed_at)

        if self._http_client is not None:
            return await collect(self._http_client)
        async with httpx.AsyncClient(
            base_url=self.base_url,
            timeout=self.timeout_seconds,
            follow_redirects=True,
            headers={"User-Agent": "weather-agent/0.1", "Accept": "image/gif"},
            limits=httpx.Limits(max_connections=5),
        ) as client:
            return await collect(client)

    async def _fetch_frame(
        self,
        client: httpx.AsyncClient,
        radar_site: str,
        slot: int,
        semaphore: asyncio.Semaphore,
    ) -> NwsRadarFrame:
        async with semaphore:
            response = await client.get(f"{NWS_STANDARD_PATH}/{radar_site}_{slot}.gif")
        response.raise_for_status()
        if response.headers.get("content-type", "").split(";", 1)[0] != "image/gif":
            raise ValueError(f"NWS RIDGE {radar_site} frame did not return GIF")
        last_modified = response.headers.get("last-modified")
        if not last_modified:
            raise ValueError("NWS RIDGE frame is missing Last-Modified")
        observed_at = parsedate_to_datetime(last_modified).astimezone(timezone.utc)
        fetched_at = self.clock()
        if fetched_at.tzinfo is None:
            raise ValueError("radar client clock must be timezone-aware")
        try:
            image = Image.open(BytesIO(response.content)).convert("RGB")
            output = BytesIO()
            image.save(output, format="PNG")
        except (UnidentifiedImageError, OSError) as error:
            raise ValueError("NWS RIDGE returned an invalid GIF") from error
        return NwsRadarFrame(
            radar_site=radar_site,
            slot=slot,
            observed_at=observed_at,
            fetched_at=fetched_at,
            png_bytes=output.getvalue(),
            source_url=str(response.url),
        )


class RadarArtifactStore:
    def __init__(self, root: str | Path) -> None:
        self.root = Path(root)

    def save(self, station: str, frame: NwsRadarFrame) -> tuple[Path, str]:
        digest = hashlib.sha256(frame.png_bytes).hexdigest()
        directory = self.root / station / frame.observed_at.strftime("%Y%m%d") / "RADAR"
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / f"{frame.observed_at.strftime('%Y%m%dT%H%M%SZ')}_{frame.radar_site}.png"
        _write_if_changed(path, frame.png_bytes, digest)
        return path.resolve(), digest

    def save_annotated(
        self, station: str, frame: NwsRadarFrame, profile: StationProfile
    ) -> tuple[Path, str]:
        image = Image.open(BytesIO(frame.png_bytes)).convert("RGBA")
        draw = ImageDraw.Draw(image)
        x, y = _airport_pixel(image.size, profile)
        color = (255, 45, 45, 255)
        draw.ellipse((x - 8, y - 8, x + 8, y + 8), outline=color, width=3)
        draw.line((x - 13, y, x + 13, y), fill=color, width=2)
        draw.line((x, y - 13, x, y + 13), fill=color, width=2)
        _draw_label(draw, (x + 12, y - 10), profile.station, color)
        _draw_label(
            draw,
            (8, 8),
            f"{frame.radar_site} reflectivity  {frame.observed_at.strftime('%Y-%m-%d %H:%M UTC')}",
            (255, 255, 255, 255),
        )
        output = BytesIO()
        image.save(output, format="PNG")
        data = output.getvalue()
        digest = hashlib.sha256(data).hexdigest()
        raw, _ = self.save(station, frame)
        path = raw.with_name(f"{raw.stem}_annotated.png")
        _write_if_changed(path, data, digest)
        return path.resolve(), digest

    def save_contact_sheet(
        self,
        station: str,
        frames: list[NwsRadarFrame],
        annotated_paths: list[Path],
    ) -> tuple[Path, str]:
        columns = min(3, len(frames))
        thumb_width, thumb_height, label_height = 300, 275, 24
        rows = math.ceil(len(frames) / columns)
        sheet = Image.new(
            "RGB", (columns * thumb_width, rows * (thumb_height + label_height)), (18, 18, 18)
        )
        draw = ImageDraw.Draw(sheet)
        for index, (frame, path) in enumerate(zip(frames, annotated_paths)):
            thumbnail = Image.open(path).convert("RGB")
            thumbnail.thumbnail((thumb_width, thumb_height))
            column, row = index % columns, index // columns
            x = column * thumb_width + (thumb_width - thumbnail.width) // 2
            y = row * (thumb_height + label_height)
            sheet.paste(thumbnail, (x, y))
            draw.text(
                (column * thumb_width + 6, y + thumb_height + 4),
                frame.observed_at.strftime("%Y-%m-%d %H:%M UTC"),
                fill=(255, 255, 255),
            )
        output = BytesIO()
        sheet.save(output, format="PNG")
        data = output.getvalue()
        digest = hashlib.sha256(data).hexdigest()
        directory = self.root / station / frames[-1].observed_at.strftime("%Y%m%d") / "RADAR"
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / (
            f"{frames[0].observed_at.strftime('%Y%m%dT%H%M%SZ')}_"
            f"{frames[-1].observed_at.strftime('%H%M%SZ')}_{frames[-1].radar_site}_contact_sheet.png"
        )
        _write_if_changed(path, data, digest)
        return path.resolve(), digest


class NwsRadarEvidenceProvider:
    def __init__(
        self,
        client: NwsRidgeRadarClient,
        artifact_store: RadarArtifactStore,
        raw_store: RawWeatherStore | None = None,
        *,
        lookback_minutes: int = 30,
        frame_count: int = 10,
        scene_analyzer: CommonRadarSceneAnalyzer | None = None,
    ) -> None:
        self.client = client
        self.artifact_store = artifact_store
        self.raw_store = raw_store
        self.lookback_minutes = lookback_minutes
        self.frame_count = frame_count
        self.scene_analyzer = scene_analyzer or CommonRadarSceneAnalyzer()

    async def collect(
        self, station: str, as_of: datetime, profile: StationProfile
    ) -> EvidencePackage:
        if station != profile.station:
            raise ValueError("station and profile must match")
        if not profile.radar_site:
            raise ValueError(f"station {station} has no registered radar site")
        frames = await self.client.fetch_sequence(
            profile.radar_site,
            as_of=as_of,
            lookback_minutes=self.lookback_minutes,
            frame_count=self.frame_count,
        )
        if not frames:
            raise ValueError("NWS RIDGE returned no radar frames inside the frozen window")
        records = []
        annotated_paths = []
        for frame in frames:
            path, digest = self.artifact_store.save(station, frame)
            annotated, annotated_digest = self.artifact_store.save_annotated(
                station, frame, profile
            )
            annotated_paths.append(annotated)
            record = {
                "radar_site": frame.radar_site,
                "slot": frame.slot,
                "observed_at": frame.observed_at.isoformat(),
                "timestamp_basis": "HTTP Last-Modified publication time",
                "artifact_path": str(path),
                "sha256": digest,
                "annotated_artifact_path": str(annotated),
                "annotated_sha256": annotated_digest,
                "source_url": frame.source_url,
            }
            records.append(record)
            if self.raw_store is not None:
                self.raw_store.archive(
                    source_type="NWS_RADAR_REFLECTIVITY",
                    station=station,
                    record_key=(
                        f"nws-ridge:{frame.radar_site}:{station}:"
                        f"{frame.observed_at.strftime('%Y%m%dT%H%M%SZ')}:{digest[:12]}"
                    ),
                    observed_at=frame.observed_at,
                    source_available_at=frame.observed_at,
                    fetched_at=frame.fetched_at,
                    payload=record,
                )
        sheet_path, sheet_digest = self.artifact_store.save_contact_sheet(
            station, frames, annotated_paths
        )
        assets = (
            RadarVisualAsset(
                asset_id="reflectivity-contact-sheet",
                role="time_sequence_contact_sheet",
                product="BASE_REFLECTIVITY",
                path=sheet_path,
                observed_at=frames[-1].observed_at,
            ),
            RadarVisualAsset(
                asset_id="reflectivity-latest",
                role="latest_annotated_frame",
                product="BASE_REFLECTIVITY",
                path=annotated_paths[-1],
                observed_at=frames[-1].observed_at,
            ),
        )
        scene = await self.scene_analyzer.analyze(
            RadarSceneRequest(
                station=station,
                radar_site=profile.radar_site,
                as_of=as_of,
                frame_times=tuple(frame.observed_at for frame in frames),
                visual_assets=assets,
            )
        )
        latest_at = frames[-1].observed_at
        region_id = f"nws-radar-region:{station}:{latest_at.strftime('%Y%m%dT%H%M%SZ')}"
        scene_id = (
            f"radar-scene:{station}:{latest_at.strftime('%Y%m%dT%H%M%SZ')}:"
            f"{scene.analyzer_version}"
        )
        scene_values = scene.model_dump(mode="json")
        scene_values["input_evidence_id"] = region_id
        scene_values["visual_assets"] = [
            {
                "asset_id": asset.asset_id,
                "role": asset.role,
                "path": str(asset.path),
                "observed_at": asset.observed_at.isoformat(),
            }
            for asset in assets
        ]
        if self.raw_store is not None:
            self.raw_store.archive(
                source_type="RADAR_SCENE_ANALYSIS",
                station=station,
                record_key=scene_id,
                observed_at=latest_at,
                source_available_at=latest_at,
                fetched_at=max(frame.fetched_at for frame in frames),
                payload=scene_values,
            )
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[
                EvidenceItem(
                    evidence_id=region_id,
                    source="NOAA/NWS RIDGE II standard radar",
                    source_group="radar_region",
                    observed_at=latest_at,
                    available_at=latest_at,
                    summary=(
                        f"{station} {profile.radar_site} reflectivity sequence: "
                        f"{len(frames)} archived frames over the recent window."
                    ),
                    values={
                        "station": station,
                        "radar_site": profile.radar_site,
                        "product": "BASE_REFLECTIVITY",
                        "lookback_minutes": self.lookback_minutes,
                        "frame_count": len(frames),
                        "timestamp_basis": "HTTP Last-Modified publication time",
                        "contact_sheet_path": str(sheet_path),
                        "contact_sheet_sha256": sheet_digest,
                        "scene_analysis_evidence_id": scene_id,
                        "frames": records,
                    },
                ),
                EvidenceItem(
                    evidence_id=scene_id,
                    source="Common Radar Scene Analyzer",
                    source_group="radar_scene",
                    observed_at=latest_at,
                    available_at=latest_at,
                    summary=(
                        f"{station} provider-neutral radar scene from {profile.radar_site}; "
                        f"semantic vision status {scene.semantic_status}."
                    ),
                    values=scene_values,
                ),
            ],
        )


def _airport_pixel(size: tuple[int, int], profile: StationProfile) -> tuple[int, int]:
    if (
        profile.radar_latitude is None
        or profile.radar_longitude is None
        or profile.radar_range_km is None
    ):
        raise ValueError("radar geolocation requires site coordinates and range")
    width, height = size
    map_height = min(width, max(1, height - 60))
    radius_pixels = map_height / 2
    center_x, center_y = width / 2, map_height / 2
    mean_latitude = math.radians((profile.latitude + profile.radar_latitude) / 2)
    east_km = (
        (profile.longitude - profile.radar_longitude)
        * 111.32
        * math.cos(mean_latitude)
    )
    north_km = (profile.latitude - profile.radar_latitude) * 110.57
    scale = radius_pixels / profile.radar_range_km
    x = int(round(center_x + east_km * scale))
    y = int(round(center_y - north_km * scale))
    return max(0, min(width - 1, x)), max(0, min(height - 1, y))


def _draw_label(draw, position, label: str, fill) -> None:
    x, y = position
    box = draw.textbbox((x, y), label)
    draw.rectangle(
        (box[0] - 3, box[1] - 2, box[2] + 3, box[3] + 2),
        fill=(0, 0, 0, 190),
    )
    draw.text((x, y), label, fill=fill)


def _write_if_changed(path: Path, data: bytes, digest: str) -> None:
    if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == digest:
        return
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_bytes(data)
    temporary.replace(path)
