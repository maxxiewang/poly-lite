"""Regional GOES-East imagery from NOAA NESDIS ArcGIS ImageServer."""

from __future__ import annotations

import asyncio
import hashlib
import json
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Iterable

import httpx

from weather_agent.aviation_weather import RawWeatherStore
from weather_agent.himawari_region import frame_image_metrics, sequence_image_metrics
from weather_agent.meteosat_region import _save_annotated, _save_contact_sheet
from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.profiles import StationProfile
from weather_agent.satellite_scene import (
    CommonSatelliteSceneAnalyzer,
    SatelliteSceneRequest,
    SceneFrameInput,
    SceneVisualAsset,
)


NOAA_GOES_BASE_URL = "https://satellitemaps.nesdis.noaa.gov"
NOAA_GOES_SERVICES_PATH = "/arcgis/rest/services"


@dataclass(frozen=True)
class GoesProduct:
    service: str


PRODUCTS: dict[str, GoesProduct] = {
    "GEO_COLOR": GoesProduct("ABIGC_Last_24hr"),
    "IR13": GoesProduct("ABI13_Last_24hr"),
    "WATER_VAPOR": GoesProduct("ABI10_Last_24hr"),
}


@dataclass(frozen=True)
class GoesRegionFrame:
    product: str
    raster_id: int
    observed_at: datetime
    source_end_at: datetime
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


class NoaaGoesImageServerClient:
    """Query frozen GOES rasters and export airport-centred PNGs."""

    def __init__(
        self,
        http_client: httpx.AsyncClient | None = None,
        *,
        base_url: str = NOAA_GOES_BASE_URL,
        timeout_seconds: float = 45.0,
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
        longitude_radius_deg: float = 4.5,
        latitude_radius_deg: float = 3.5,
        width: int = 800,
        height: int = 600,
    ) -> list[GoesRegionFrame]:
        if start.tzinfo is None or end.tzinfo is None:
            raise ValueError("GOES region times must be timezone-aware")
        if end < start:
            raise ValueError("GOES region end cannot precede start")
        selected = tuple(dict.fromkeys(product.upper() for product in products))
        unknown = set(selected) - set(PRODUCTS)
        if unknown:
            raise ValueError("unsupported GOES products: " + ", ".join(unknown))
        west, east = longitude - longitude_radius_deg, longitude + longitude_radius_deg
        south, north = latitude - latitude_radius_deg, latitude + latitude_radius_deg

        async def collect(client: httpx.AsyncClient) -> list[GoesRegionFrame]:
            scenes_by_product = await asyncio.gather(
                *(self._list_scenes(client, product, start, end) for product in selected)
            )
            semaphore = asyncio.Semaphore(5)
            frames = await asyncio.gather(
                *(
                    self._fetch_frame(
                        client,
                        product=product,
                        raster_id=raster_id,
                        observed_at=observed_at,
                        source_end_at=source_end_at,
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
                    for product, scenes in zip(selected, scenes_by_product)
                    for raster_id, observed_at, source_end_at in scenes
                )
            )
            return sorted(frames, key=lambda frame: (frame.product, frame.observed_at))

        if self._http_client is not None:
            return await collect(self._http_client)
        async with httpx.AsyncClient(
            base_url=self.base_url,
            timeout=self.timeout_seconds,
            follow_redirects=True,
            headers={"User-Agent": "weather-agent/0.1"},
            limits=httpx.Limits(max_connections=6),
        ) as client:
            return await collect(client)

    async def _list_scenes(
        self,
        client: httpx.AsyncClient,
        product: str,
        start: datetime,
        end: datetime,
    ) -> list[tuple[int, datetime, datetime]]:
        service = PRODUCTS[product].service
        response = await client.get(
            f"{NOAA_GOES_SERVICES_PATH}/{service}/ImageServer/query",
            params={
                "f": "json",
                "where": "1=1",
                "outFields": "OBJECTID,Start_Time,End_Time",
                "returnGeometry": "false",
                "orderByFields": "Start_Time DESC",
                # The public mosaic catalog intermittently returns ArcGIS 500
                # for large page sizes. Twenty-four ten-minute rasters cover
                # the configured maximum three-hour lookback with margin.
                "resultRecordCount": 24,
            },
        )
        response.raise_for_status()
        payload = response.json()
        if payload.get("error"):
            raise ValueError(f"NOAA GOES catalog error for {product}: {payload['error']}")
        scenes = []
        for feature in payload.get("features", []):
            values = {key.lower(): value for key, value in feature["attributes"].items()}
            if values.get("objectid") is None or values.get("start_time") is None:
                continue
            observed_at = _from_epoch_milliseconds(values["start_time"])
            if not start <= observed_at <= end:
                continue
            scenes.append(
                (
                    int(values["objectid"]),
                    observed_at,
                    _from_epoch_milliseconds(
                        values.get("end_time") or values["start_time"]
                    ),
                )
            )
        return sorted(scenes, key=lambda scene: scene[1])

    async def _fetch_frame(
        self,
        client: httpx.AsyncClient,
        *,
        product: str,
        raster_id: int,
        observed_at: datetime,
        source_end_at: datetime,
        latitude: float,
        longitude: float,
        west: float,
        south: float,
        east: float,
        north: float,
        width: int,
        height: int,
        semaphore: asyncio.Semaphore,
    ) -> GoesRegionFrame:
        service = PRODUCTS[product].service
        params = {
            "f": "image",
            "bbox": f"{west},{south},{east},{north}",
            "bboxSR": "4326",
            "imageSR": "4326",
            "size": f"{width},{height}",
            "format": "png32",
            "mosaicRule": json.dumps(
                {
                    "mosaicMethod": "esriMosaicLockRaster",
                    "lockRasterIds": [raster_id],
                },
                separators=(",", ":"),
            ),
        }
        async with semaphore:
            response = await client.get(
                f"{NOAA_GOES_SERVICES_PATH}/{service}/ImageServer/exportImage",
                params=params,
            )
        response.raise_for_status()
        if response.headers.get("content-type", "").split(";", 1)[0] != "image/png":
            raise ValueError(f"NOAA GOES {product} did not return PNG")
        fetched_at = self.clock()
        if fetched_at.tzinfo is None:
            raise ValueError("GOES client clock must be timezone-aware")
        return GoesRegionFrame(
            product=product,
            raster_id=raster_id,
            observed_at=observed_at,
            source_end_at=source_end_at,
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


class GoesArtifactStore:
    def __init__(self, root: str | Path) -> None:
        self.root = Path(root)

    def save(self, station: str, frame: GoesRegionFrame) -> tuple[Path, str]:
        digest = hashlib.sha256(frame.png_bytes).hexdigest()
        directory = self.root / station / frame.observed_at.strftime("%Y%m%d") / frame.product
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / f"{frame.observed_at.strftime('%Y%m%dT%H%M%SZ')}_arcgis.png"
        _write_if_changed(path, frame.png_bytes, digest)
        return path.resolve(), digest

    def save_annotated(
        self, station: str, frame: GoesRegionFrame, profile: StationProfile
    ) -> tuple[Path, str]:
        return _save_annotated(self, station, frame, profile)

    def save_contact_sheet(
        self,
        station: str,
        product: str,
        frames: list[GoesRegionFrame],
        annotated_paths: list[Path],
    ) -> tuple[Path, str]:
        return _save_contact_sheet(self, station, product, frames, annotated_paths)


class NoaaGoesEvidenceProvider:
    """Build auditable GOES regional imagery and provider-neutral scene evidence."""

    def __init__(
        self,
        client: NoaaGoesImageServerClient,
        artifact_store: GoesArtifactStore,
        raw_store: RawWeatherStore | None = None,
        *,
        sequence_products: tuple[str, ...] = ("GEO_COLOR", "IR13"),
        snapshot_products: tuple[str, ...] = ("WATER_VAPOR",),
        lookback_minutes: int = 60,
        width: int = 800,
        height: int = 600,
        longitude_radius_deg: float = 4.5,
        latitude_radius_deg: float = 3.5,
        assumed_publication_lag_minutes: int = 12,
        scene_analyzer: CommonSatelliteSceneAnalyzer | None = None,
    ) -> None:
        if lookback_minutes < 20:
            raise ValueError("GOES lookback must be at least 20 minutes")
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
        if profile.satellite_provider != "goes":
            raise ValueError(f"station {station} is not configured for GOES")
        end = as_of.astimezone(timezone.utc) - self.publication_lag
        start = end - self.lookback
        sequence_frames, snapshot_frames = await asyncio.gather(
            self._fetch(self.sequence_products, start, end, profile),
            self._fetch(self.snapshot_products, end - timedelta(minutes=20), end, profile),
        )
        latest_snapshots = {
            product: max(
                (frame for frame in snapshot_frames if frame.product == product),
                key=lambda frame: frame.observed_at,
                default=None,
            )
            for product in self.snapshot_products
        }
        frames = sequence_frames + [frame for frame in latest_snapshots.values() if frame]
        if not frames:
            raise ValueError("NOAA ImageServer returned no usable GOES frames")

        grouped: dict[str, list[GoesRegionFrame]] = {}
        annotated: dict[str, list[tuple[GoesRegionFrame, Path]]] = {}
        records = []
        for frame in frames:
            grouped.setdefault(frame.product, []).append(frame)
            path, digest = self.artifact_store.save(station, frame)
            annotated_path, annotated_digest = self.artifact_store.save_annotated(
                station, frame, profile
            )
            annotated.setdefault(frame.product, []).append((frame, annotated_path))
            available_at = max(frame.source_end_at, frame.observed_at + self.publication_lag)
            record = {
                "product": frame.product,
                "raster_id": frame.raster_id,
                "observed_at": frame.observed_at.isoformat(),
                "source_end_at": frame.source_end_at.isoformat(),
                "available_at": available_at.isoformat(),
                "artifact_path": str(path),
                "sha256": digest,
                "annotated_artifact_path": str(annotated_path),
                "annotated_sha256": annotated_digest,
                "source_url": frame.source_url,
                "bbox_epsg4326": [frame.west, frame.south, frame.east, frame.north],
                **frame_image_metrics(frame),
            }
            records.append(record)
            if self.raw_store is not None:
                self.raw_store.archive(
                    source_type=f"GOES_REGION_{frame.product}",
                    station=station,
                    record_key=f"noaa-goes:{frame.product}:{station}:{frame.raster_id}",
                    observed_at=frame.observed_at,
                    source_available_at=available_at,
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
                    path
                    for _, path in sorted(
                        annotated[product], key=lambda pair: pair[0].observed_at
                    )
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
        available_at = max(
            max(frame.source_end_at, frame.observed_at + self.publication_lag)
            for frame in frames
        )
        products = sorted(grouped)
        region_id = f"noaa-goes-region:{station}:{latest_at.strftime('%Y%m%dT%H%M%SZ')}"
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
                    source="NOAA NESDIS GOES-East ArcGIS ImageServer",
                    source_group="satellite_region",
                    observed_at=latest_at,
                    available_at=available_at,
                    summary=(
                        f"{station} GOES-East regional sequence: {','.join(products)}, "
                        f"{len(frames)} rendered frames; imagery is not a scalar radiation measurement."
                    ),
                    values={
                        "station": station,
                        "platform": "GOES-East",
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
                        f"{station} provider-neutral GOES scene facts for "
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
    ) -> list[GoesRegionFrame]:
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


def _from_epoch_milliseconds(value: int | float) -> datetime:
    return datetime.fromtimestamp(float(value) / 1000, tz=timezone.utc)


def _write_if_changed(path: Path, data: bytes, digest: str) -> None:
    if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == digest:
        return
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_bytes(data)
    temporary.replace(path)
