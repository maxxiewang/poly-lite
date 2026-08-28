"""Regional Meteosat imagery from the official EUMETView WMS service."""

from __future__ import annotations

import asyncio
import hashlib
import math
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path
from typing import Callable, Iterable

import httpx
from PIL import Image, ImageDraw, UnidentifiedImageError

from weather_agent.aviation_weather import RawWeatherStore
from weather_agent.himawari_region import frame_image_metrics, sequence_image_metrics
from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.profiles import StationProfile
from weather_agent.satellite_scene import (
    CommonSatelliteSceneAnalyzer,
    SatelliteSceneRequest,
    SceneFrameInput,
    SceneVisualAsset,
)


EUMETVIEW_BASE_URL = "https://view.eumetsat.int"
EUMETVIEW_WMS_PATH = "/geoserver/wms"


@dataclass(frozen=True)
class MeteosatProduct:
    layer: str
    style: str = "raster"


PRODUCTS: dict[str, MeteosatProduct] = {
    "GEO_COLOR": MeteosatProduct("mtg_fd:rgb_geocolour"),
    "IR105": MeteosatProduct(
        "mtg_fd:ir105_hrfi", "mtg_fd:mtg_fd_ir105_hrfi_grayscale"
    ),
    "CLOUD_TYPE": MeteosatProduct("mtg_fd:rgb_cloudtype"),
    "DUST": MeteosatProduct("mtg_fd:rgb_dust"),
}


@dataclass(frozen=True)
class MeteosatRegionFrame:
    product: str
    observed_at: datetime
    fetched_at: datetime
    west: float
    south: float
    east: float
    north: float
    width: int
    height: int
    station_pixel_x: int
    station_pixel_y: int
    png_bytes: bytes
    source_url: str


class EumetviewWmsClient:
    """Download frozen, rendered MTG FCI regional frames via OGC WMS."""

    def __init__(
        self,
        http_client: httpx.AsyncClient | None = None,
        *,
        base_url: str = EUMETVIEW_BASE_URL,
        timeout_seconds: float = 30.0,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self._http_client = http_client
        self.base_url = base_url
        self.timeout_seconds = timeout_seconds
        self.clock = clock or (lambda: datetime.now(timezone.utc))

    async def fetch_sequence(
        self,
        *,
        products: Iterable[str],
        start: datetime,
        end: datetime,
        latitude: float,
        longitude: float,
        longitude_radius_deg: float = 4.0,
        latitude_radius_deg: float = 3.0,
        width: int = 800,
        height: int = 600,
    ) -> list[MeteosatRegionFrame]:
        if start.tzinfo is None or end.tzinfo is None:
            raise ValueError("Meteosat region times must be timezone-aware")
        if end < start:
            raise ValueError("Meteosat region end cannot precede start")
        selected = tuple(dict.fromkeys(product.upper() for product in products))
        unknown = set(selected) - set(PRODUCTS)
        if unknown:
            raise ValueError("unsupported Meteosat products: " + ", ".join(unknown))
        west = longitude - longitude_radius_deg
        east = longitude + longitude_radius_deg
        south = latitude - latitude_radius_deg
        north = latitude + latitude_radius_deg
        timestamps = _ten_minute_range(start, end)
        semaphore = asyncio.Semaphore(6)

        async def collect(client: httpx.AsyncClient):
            results = await asyncio.gather(
                *(
                    self._fetch_frame(
                        client,
                        product=product,
                        observed_at=observed_at,
                        latitude=latitude,
                        longitude=longitude,
                        west=west,
                        south=south,
                        east=east,
                        north=north,
                        width=width,
                        height=height,
                        semaphore=semaphore,
                    )
                    for product in selected
                    for observed_at in timestamps
                )
            )
            return [frame for frame in results if frame is not None]

        if self._http_client is not None:
            frames = await collect(self._http_client)
        else:
            async with httpx.AsyncClient(
                base_url=self.base_url,
                timeout=self.timeout_seconds,
                follow_redirects=True,
                headers={"Accept": "image/png", "User-Agent": "weather-agent/0.1"},
                limits=httpx.Limits(max_connections=6),
            ) as client:
                frames = await collect(client)
        return sorted(frames, key=lambda frame: (frame.product, frame.observed_at))

    async def _fetch_frame(
        self,
        client: httpx.AsyncClient,
        *,
        product: str,
        observed_at: datetime,
        latitude: float,
        longitude: float,
        west: float,
        south: float,
        east: float,
        north: float,
        width: int,
        height: int,
        semaphore: asyncio.Semaphore,
    ) -> MeteosatRegionFrame | None:
        config = PRODUCTS[product]
        params = {
            "service": "WMS",
            "version": "1.3.0",
            "request": "GetMap",
            "layers": config.layer,
            "styles": config.style,
            "crs": "CRS:84",
            "bbox": f"{west},{south},{east},{north}",
            "width": width,
            "height": height,
            "format": "image/png",
            "transparent": "false",
            "time": observed_at.astimezone(timezone.utc).strftime(
                "%Y-%m-%dT%H:%M:%SZ"
            ),
        }
        async with semaphore:
            response = await client.get(EUMETVIEW_WMS_PATH, params=params)
        response.raise_for_status()
        content_type = response.headers.get("content-type", "").split(";", 1)[0]
        if content_type != "image/png":
            raise ValueError(f"EUMETView {product} did not return PNG")
        if _is_transparent_png(response.content):
            return None
        fetched_at = self.clock()
        if fetched_at.tzinfo is None:
            raise ValueError("EUMETView clock must be timezone-aware")
        return MeteosatRegionFrame(
            product=product,
            observed_at=observed_at.astimezone(timezone.utc),
            fetched_at=fetched_at,
            west=west,
            south=south,
            east=east,
            north=north,
            width=width,
            height=height,
            station_pixel_x=int(round((longitude - west) / (east - west) * (width - 1))),
            station_pixel_y=int(round((north - latitude) / (north - south) * (height - 1))),
            png_bytes=response.content,
            source_url=str(response.url),
        )


class MeteosatArtifactStore:
    def __init__(self, root: str | Path) -> None:
        self.root = Path(root)

    def save(self, station: str, frame: MeteosatRegionFrame) -> tuple[Path, str]:
        digest = hashlib.sha256(frame.png_bytes).hexdigest()
        directory = self.root / station / frame.observed_at.strftime("%Y%m%d") / frame.product
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / f"{frame.observed_at.strftime('%Y%m%dT%H%M%SZ')}_wms.png"
        _write_if_changed(path, frame.png_bytes, digest)
        return path.resolve(), digest

    def save_annotated(
        self, station: str, frame: MeteosatRegionFrame, profile: StationProfile
    ) -> tuple[Path, str]:
        return _save_annotated(self, station, frame, profile)

    def save_contact_sheet(
        self,
        station: str,
        product: str,
        frames: list[MeteosatRegionFrame],
        annotated_paths: list[Path],
    ) -> tuple[Path, str]:
        return _save_contact_sheet(self, station, product, frames, annotated_paths)


class EumetviewMeteosatEvidenceProvider:
    """Build auditable regional and provider-neutral scene evidence for Europe."""

    def __init__(
        self,
        client: EumetviewWmsClient,
        artifact_store: MeteosatArtifactStore,
        raw_store: RawWeatherStore | None = None,
        *,
        sequence_products: tuple[str, ...] = ("GEO_COLOR", "IR105"),
        snapshot_products: tuple[str, ...] = ("CLOUD_TYPE", "DUST"),
        lookback_minutes: int = 60,
        width: int = 800,
        height: int = 600,
        longitude_radius_deg: float = 4.0,
        latitude_radius_deg: float = 3.0,
        assumed_publication_lag_minutes: int = 20,
        scene_analyzer: CommonSatelliteSceneAnalyzer | None = None,
    ) -> None:
        if lookback_minutes < 20:
            raise ValueError("Meteosat lookback must be at least 20 minutes")
        self.client = client
        self.artifact_store = artifact_store
        self.raw_store = raw_store
        self.sequence_products = sequence_products
        self.snapshot_products = snapshot_products
        self.lookback = timedelta(minutes=lookback_minutes)
        self.width = width
        self.height = height
        self.longitude_radius_deg = longitude_radius_deg
        self.latitude_radius_deg = latitude_radius_deg
        self.publication_lag = timedelta(minutes=assumed_publication_lag_minutes)
        self.scene_analyzer = scene_analyzer or CommonSatelliteSceneAnalyzer()

    async def collect(
        self, station: str, as_of: datetime, profile: StationProfile
    ) -> EvidencePackage:
        if station != profile.station:
            raise ValueError("station and profile must match")
        if profile.satellite_provider != "meteosat":
            raise ValueError(f"station {station} is not configured for Meteosat")
        end = _floor_ten_minutes(as_of - self.publication_lag)
        start = end - self.lookback
        sequence_frames, snapshot_frames = await asyncio.gather(
            self._fetch(
                self.sequence_products, start, end, profile
            ),
            self._fetch(
                self.snapshot_products, end - timedelta(minutes=20), end, profile
            ),
        )
        latest_snapshots = {
            product: max(
                (frame for frame in snapshot_frames if frame.product == product),
                key=lambda frame: frame.observed_at,
                default=None,
            )
            for product in self.snapshot_products
        }
        frames = sequence_frames + [
            frame for frame in latest_snapshots.values() if frame is not None
        ]
        if not frames:
            raise ValueError("EUMETView returned no usable Meteosat frames")

        grouped: dict[str, list[MeteosatRegionFrame]] = {}
        annotated: dict[str, list[tuple[MeteosatRegionFrame, Path]]] = {}
        records = []
        for frame in frames:
            grouped.setdefault(frame.product, []).append(frame)
            path, digest = self.artifact_store.save(station, frame)
            annotated_path, annotated_digest = self.artifact_store.save_annotated(
                station, frame, profile
            )
            annotated.setdefault(frame.product, []).append((frame, annotated_path))
            record = {
                "product": frame.product,
                "observed_at": frame.observed_at.isoformat(),
                "available_at": (frame.observed_at + self.publication_lag).isoformat(),
                "artifact_path": str(path),
                "sha256": digest,
                "annotated_artifact_path": str(annotated_path),
                "annotated_sha256": annotated_digest,
                "source_url": frame.source_url,
                "bbox_crs84": [frame.west, frame.south, frame.east, frame.north],
                **frame_image_metrics(frame),
            }
            records.append(record)
            if self.raw_store is not None:
                self.raw_store.archive(
                    source_type=f"METEOSAT_REGION_{frame.product}",
                    station=station,
                    record_key=(
                        f"eumetview:{frame.product}:{station}:"
                        f"{frame.observed_at.strftime('%Y%m%dT%H%M%SZ')}"
                    ),
                    observed_at=frame.observed_at,
                    source_available_at=frame.observed_at + self.publication_lag,
                    fetched_at=frame.fetched_at,
                    payload=record,
                )

        product_summaries = {}
        visual_assets: list[SceneVisualAsset] = []
        for product, product_frames in grouped.items():
            ordered = sorted(product_frames, key=lambda frame: frame.observed_at)
            summary = sequence_image_metrics(ordered, profile.latitude)
            if product in self.sequence_products:
                ordered_paths = [
                    path for _, path in sorted(annotated[product], key=lambda pair: pair[0].observed_at)
                ]
                sheet_path, sheet_digest = self.artifact_store.save_contact_sheet(
                    station, product, ordered, ordered_paths
                )
                summary["contact_sheet_path"] = str(sheet_path)
                summary["contact_sheet_sha256"] = sheet_digest
                visual_assets.append(
                    SceneVisualAsset(
                        asset_id=f"{product.lower()}-contact-sheet",
                        role="time_sequence_contact_sheet",
                        product=product,
                        path=sheet_path,
                        observed_at=ordered[-1].observed_at,
                    )
                )
            else:
                latest_frame, latest_path = max(
                    annotated[product], key=lambda pair: pair[0].observed_at
                )
                visual_assets.append(
                    SceneVisualAsset(
                        asset_id=f"{product.lower()}-latest-snapshot",
                        role="latest_annotated_snapshot",
                        product=product,
                        path=latest_path,
                        observed_at=latest_frame.observed_at,
                    )
                )
            product_summaries[product] = summary

        scene = await self.scene_analyzer.analyze(
            SatelliteSceneRequest(
                station=station,
                as_of=as_of,
                frames=tuple(
                    SceneFrameInput(
                        product=frame.product,
                        observed_at=frame.observed_at,
                        png_bytes=frame.png_bytes,
                        focus_pixel_x=frame.station_pixel_x,
                        focus_pixel_y=frame.station_pixel_y,
                    )
                    for frame in frames
                ),
                visual_assets=tuple(visual_assets),
            )
        )
        latest_at = max(frame.observed_at for frame in frames)
        available_at = latest_at + self.publication_lag
        products = sorted(grouped)
        region_id = f"eumetview-meteosat-region:{station}:{latest_at.strftime('%Y%m%dT%H%M%SZ')}"
        scene_id = (
            f"satellite-scene:{station}:{latest_at.strftime('%Y%m%dT%H%M%SZ')}:"
            f"{scene.analyzer_version}"
        )
        scene_values = scene.model_dump(mode="json")
        scene_values["input_evidence_id"] = region_id
        scene_values["visual_assets"] = [
            {
                "asset_id": asset.asset_id,
                "role": asset.role,
                "product": asset.product,
                "path": str(asset.path),
                "observed_at": asset.observed_at.isoformat(),
            }
            for asset in visual_assets
        ]
        if self.raw_store is not None:
            self.raw_store.archive(
                source_type="SATELLITE_SCENE_ANALYSIS",
                station=station,
                record_key=scene_id,
                observed_at=latest_at,
                source_available_at=available_at,
                fetched_at=max(frame.fetched_at for frame in frames),
                payload=scene_values,
            )
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[
                EvidenceItem(
                    evidence_id=region_id,
                    source="EUMETSAT EUMETView WMS / Meteosat MTG FCI",
                    source_group="satellite_region",
                    observed_at=latest_at,
                    available_at=available_at,
                    summary=(
                        f"{station} Meteosat regional sequence: {','.join(products)}, "
                        f"{len(frames)} rendered frames; imagery is not a scalar radiation measurement."
                    ),
                    values={
                        "station": station,
                        "products": products,
                        "lookback_minutes": int(self.lookback.total_seconds() / 60),
                        "sequence_products": list(self.sequence_products),
                        "snapshot_products": list(self.snapshot_products),
                        "assumed_publication_lag_minutes": int(
                            self.publication_lag.total_seconds() / 60
                        ),
                        "rendered_images_are_not_scalar_measurements": True,
                        "frame_count": len(frames),
                        "product_summaries": product_summaries,
                        "scene_analysis_evidence_id": scene_id,
                        "frames": records,
                    },
                ),
                EvidenceItem(
                    evidence_id=scene_id,
                    source="Common Satellite Scene Analyzer",
                    source_group="satellite_scene",
                    observed_at=latest_at,
                    available_at=available_at,
                    summary=(
                        f"{station} provider-neutral Meteosat scene facts for "
                        f"{','.join(products)}; semantic vision status {scene.semantic_status}."
                    ),
                    values=scene_values,
                ),
            ],
        )

    async def _fetch(
        self,
        products: tuple[str, ...],
        start: datetime,
        end: datetime,
        profile: StationProfile,
    ) -> list[MeteosatRegionFrame]:
        return await self.client.fetch_sequence(
            products=products,
            start=start,
            end=end,
            latitude=profile.latitude,
            longitude=profile.longitude,
            longitude_radius_deg=self.longitude_radius_deg,
            latitude_radius_deg=self.latitude_radius_deg,
            width=self.width,
            height=self.height,
        )

def _save_annotated(
        store: MeteosatArtifactStore,
        station: str,
        frame: MeteosatRegionFrame,
        profile: StationProfile,
    ) -> tuple[Path, str]:
        image = Image.open(BytesIO(frame.png_bytes)).convert("RGBA")
        draw = ImageDraw.Draw(image)
        _draw_label(
            draw,
            (8, 8),
            f"{frame.product}  {frame.observed_at.strftime('%Y-%m-%d %H:%M UTC')}",
            fill=(255, 255, 255, 255),
        )
        airports = [(profile.station, profile.latitude, profile.longitude, True)] + [
            (airport.station, airport.latitude, airport.longitude, False)
            for airport in profile.neighbor_airports
        ]
        for code, latitude, longitude, primary in airports:
            point = frame_pixel_position(latitude, longitude, frame)
            if point is None:
                continue
            x, y = point
            color = (255, 60, 60, 255) if primary else (0, 235, 255, 255)
            radius = 7 if primary else 5
            draw.ellipse(
                (x - radius, y - radius, x + radius, y + radius),
                outline=color,
                width=3,
            )
            draw.line((x - radius - 3, y, x + radius + 3, y), fill=color, width=2)
            draw.line((x, y - radius - 3, x, y + radius + 3), fill=color, width=2)
            _draw_label(draw, (x + radius + 4, y - 7), code, fill=color)
        output = BytesIO()
        image.save(output, format="PNG")
        data = output.getvalue()
        digest = hashlib.sha256(data).hexdigest()
        raw_path, _ = store.save(station, frame)
        path = raw_path.with_name(f"{raw_path.stem}_annotated.png")
        _write_if_changed(path, data, digest)
        return path.resolve(), digest

def _save_contact_sheet(
        store: MeteosatArtifactStore,
        station: str,
        product: str,
        frames: list[MeteosatRegionFrame],
        annotated_paths: list[Path],
    ) -> tuple[Path, str]:
        columns = min(3, len(frames))
        thumb_width, thumb_height, label_height = 320, 240, 24
        rows = math.ceil(len(frames) / columns)
        sheet = Image.new(
            "RGB",
            (columns * thumb_width, rows * (thumb_height + label_height)),
            (18, 18, 18),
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
        directory = store.root / station / frames[-1].observed_at.strftime("%Y%m%d") / product
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / (
            f"{frames[0].observed_at.strftime('%Y%m%dT%H%M%SZ')}_"
            f"{frames[-1].observed_at.strftime('%H%M%SZ')}_contact_sheet.png"
        )
        _write_if_changed(path, data, digest)
        return path.resolve(), digest


def frame_pixel_position(
    latitude: float, longitude: float, frame: MeteosatRegionFrame
) -> tuple[int, int] | None:
    if not (frame.west <= longitude <= frame.east and frame.south <= latitude <= frame.north):
        return None
    x = int(round((longitude - frame.west) / (frame.east - frame.west) * (frame.width - 1)))
    y = int(round((frame.north - latitude) / (frame.north - frame.south) * (frame.height - 1)))
    return x, y


def _is_transparent_png(data: bytes) -> bool:
    try:
        image = Image.open(BytesIO(data)).convert("RGBA")
        image.load()
    except (UnidentifiedImageError, OSError) as error:
        raise ValueError("EUMETView returned an invalid PNG") from error
    return image.getchannel("A").getbbox() is None


def _draw_label(draw, position, label: str, *, fill) -> None:
    x, y = position
    box = draw.textbbox((x, y), label)
    draw.rectangle(
        (box[0] - 3, box[1] - 2, box[2] + 3, box[3] + 2),
        fill=(0, 0, 0, 180),
    )
    draw.text((x, y), label, fill=fill)


def _write_if_changed(path: Path, data: bytes, digest: str) -> None:
    if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == digest:
        return
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_bytes(data)
    temporary.replace(path)


def _floor_ten_minutes(value: datetime) -> datetime:
    value = value.astimezone(timezone.utc)
    return value.replace(minute=(value.minute // 10) * 10, second=0, microsecond=0)


def _ten_minute_range(start: datetime, end: datetime) -> list[datetime]:
    cursor = _floor_ten_minutes(start)
    last = _floor_ten_minutes(end)
    result = []
    while cursor <= last:
        result.append(cursor)
        cursor += timedelta(minutes=10)
    return result
