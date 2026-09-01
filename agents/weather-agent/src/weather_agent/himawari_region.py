"""Regional JAXA Himawari tile sequences and auditable image artifacts."""

from __future__ import annotations

import asyncio
import hashlib
import math
import random
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path
from statistics import mean
from typing import Awaitable, Callable, Iterable

import httpx
from PIL import Image, ImageChops, ImageDraw, ImageStat, UnidentifiedImageError

from weather_agent.aviation_weather import RawWeatherStore
from weather_agent.jaxa_resilience import (
    RETRYABLE_HTTP_STATUS as _RETRYABLE_HTTP_STATUS,
    RetryBudget as _RetryBudget,
    gather_cancel_on_error as _gather_cancel_on_error,
    is_retryable_transport_error as _is_retryable_transport_error,
    retry_after_seconds as _retry_after_seconds,
)
from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.profiles import StationProfile
from weather_agent.satellite_scene import (
    CommonSatelliteSceneAnalyzer,
    SatelliteSceneRequest,
    SceneFrameInput,
    SceneVisualAsset,
)


JAXA_BASE_URL = "https://www.eorc.jaxa.jp"
JAXA_TILE_BASE_PATH = "/cgi-bin/ptree/tilemap"
_KNOWN_PLACEHOLDER_SHA256 = {
    "54e11226d37944f410956e9a2918ad4bb090485f1c9f5d2150172e06b291ff5c": (
        "SOLID_BLACK"
    ),
    "a3e1427a2db30793999e0b50353cc119154deb63eb5ba62202493551a28add60": (
        "NO_DATA_BANNER"
    ),
    "70a213096a8a3aa52d8b05ee5ff5f8d14305a01d51f9305d2555880a4a2b458c": (
        "TRANSPARENT"
    ),
}


@dataclass(frozen=True)
class TileProduct:
    path: str
    params: dict[str, str | int]


PRODUCTS: dict[str, TileProduct] = {
    "VIS": TileProduct(
        "tilemap_vis_v2r2.py",
        {"prd": "VIS", "flag": 0, "term": "T10m", "ver": "000"},
    ),
    "TIR": TileProduct(
        "tilemap_tir_v2r2.py",
        {"prd": "TIR", "flag": 0, "term": "T10m", "ver": "000"},
    ),
    "CLOT": TileProduct(
        "tilemap_cloud_v2r1.py",
        {"prd": "CLOT", "term": "T10m", "ver": "010", "min": 0, "max": 150},
    ),
    "CLTP": TileProduct(
        "tilemap_cloud_v2r1.py",
        {
            "prd": "CLTP",
            "term": "T10m",
            "ver": "010",
            "min": -999,
            "max": -999,
        },
    ),
    "SWR": TileProduct(
        "tilemap_ocean_v3r1.py",
        {"prd": "SWR", "term": "T10m", "ver": "021", "min": 0, "max": 1300},
    ),
}


@dataclass(frozen=True)
class HimawariRegionFrame:
    product: str
    observed_at: datetime
    fetched_at: datetime
    zoom: int
    tile_x: int
    tile_y: int
    tile_radius: int
    valid_tile_count: int
    expected_tile_count: int
    station_pixel_x: int
    station_pixel_y: int
    png_bytes: bytes
    source_urls: tuple[str, ...]
    retry_count: int = 0
    placeholder_tile_count: int = 0
    failed_tile_count: int = 0
    mosaic_offset_x_min: int = 0
    mosaic_offset_x_max: int = 0
    mosaic_offset_y_min: int = 0
    mosaic_offset_y_max: int = 0

    @property
    def source_url(self) -> str:
        """Retain the original single-URL convenience for callers."""
        return self.source_urls[0]


@dataclass(frozen=True)
class _TileFetchOutcome:
    offset_x: int
    offset_y: int
    png_bytes: bytes | None
    source_url: str | None
    status: str
    attempts: int = 0
    detail: str | None = None


class JaxaHimawariRegionClient:
    """Download rendered regional tiles directly, without browser automation."""

    def __init__(
        self,
        http_client: httpx.AsyncClient | None = None,
        *,
        base_url: str = JAXA_BASE_URL,
        timeout_seconds: float = 30.0,
        max_connections: int = 4,
        max_attempts: int = 3,
        retry_backoff_seconds: float = 0.5,
        max_retry_requests: int = 24,
        minimum_tile_coverage: float = 0.75,
        clock: Callable[[], datetime] | None = None,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
        random_source: Callable[[], float] = random.random,
    ) -> None:
        if max_connections < 1:
            raise ValueError("JAXA max_connections must be positive")
        if max_attempts < 1:
            raise ValueError("JAXA max_attempts must be positive")
        if not 0 < minimum_tile_coverage <= 1:
            raise ValueError("minimum_tile_coverage must be in (0, 1]")
        self._http_client = http_client
        self.base_url = base_url
        self.timeout_seconds = timeout_seconds
        self.max_connections = max_connections
        self.max_attempts = max_attempts
        self.retry_backoff_seconds = retry_backoff_seconds
        self.max_retry_requests = max_retry_requests
        self.minimum_tile_coverage = minimum_tile_coverage
        self.clock = clock or (lambda: datetime.now(timezone.utc))
        self._sleep = sleep
        self._random_source = random_source

    async def fetch_sequence(
        self,
        *,
        products: Iterable[str],
        start: datetime,
        end: datetime,
        latitude: float,
        longitude: float,
        zoom: int,
        tile_radius: int = 1,
        adaptive_mosaic: bool = False,
    ) -> list[HimawariRegionFrame]:
        if start.tzinfo is None or end.tzinfo is None:
            raise ValueError("Himawari region times must be timezone-aware")
        if end < start:
            raise ValueError("Himawari region end cannot precede start")
        selected = tuple(dict.fromkeys(product.upper() for product in products))
        unknown = set(selected) - set(PRODUCTS)
        if unknown:
            raise ValueError("unsupported Himawari region products: " + ", ".join(unknown))
        if not 0 <= zoom <= 12:
            raise ValueError("unsupported Himawari tile zoom")
        if not 0 <= tile_radius <= 2:
            raise ValueError("Himawari tile radius must be between 0 and 2")
        timestamps = _ten_minute_range(start, end)
        semaphore = asyncio.Semaphore(self.max_connections)
        tiles_per_frame = 4 if adaptive_mosaic and tile_radius > 0 else (
            2 * tile_radius + 1
        ) ** 2
        initial_request_count = len(selected) * len(timestamps) * tiles_per_frame
        retry_budget = _RetryBudget(
            min(
                self.max_retry_requests,
                max(self.max_attempts - 1, math.ceil(initial_request_count * 0.25)),
            )
        )
        def frame_requests(client: httpx.AsyncClient):
            return tuple(
                self._fetch_frame(
                    client,
                    product=product,
                    observed_at=observed_at,
                    latitude=latitude,
                    longitude=longitude,
                    zoom=zoom,
                    tile_radius=tile_radius,
                    adaptive_mosaic=adaptive_mosaic,
                    semaphore=semaphore,
                    retry_budget=retry_budget,
                )
                for product in selected
                for observed_at in timestamps
            )

        if self._http_client is not None:
            frames = await _gather_cancel_on_error(*frame_requests(self._http_client))
        else:
            async with httpx.AsyncClient(
                base_url=self.base_url,
                timeout=httpx.Timeout(
                    self.timeout_seconds,
                    connect=min(5.0, self.timeout_seconds),
                    write=min(5.0, self.timeout_seconds),
                    # A frame sequence may contain more requests than the
                    # bounded pool. Pool waiting remains bounded by the same
                    # request deadline rather than an unrelated five seconds.
                    pool=self.timeout_seconds,
                ),
                follow_redirects=True,
                headers={"Accept": "image/png", "User-Agent": "weather-agent/0.1"},
                limits=httpx.Limits(
                    max_connections=self.max_connections,
                    max_keepalive_connections=self.max_connections,
                ),
            ) as client:
                frames = await _gather_cancel_on_error(*frame_requests(client))
        return sorted(
            [frame for frame in frames if frame is not None],
            key=lambda frame: (frame.product, frame.observed_at),
        )

    async def _fetch_frame(
        self,
        client: httpx.AsyncClient,
        *,
        product: str,
        observed_at: datetime,
        latitude: float,
        longitude: float,
        zoom: int,
        tile_radius: int,
        adaptive_mosaic: bool,
        semaphore: asyncio.Semaphore,
        retry_budget: _RetryBudget,
    ) -> HimawariRegionFrame | None:
        config = PRODUCTS[product]
        tile_x, tile_y, pixel_x, pixel_y = web_mercator_tile_position(
            latitude, longitude, zoom
        )
        path = f"{JAXA_TILE_BASE_PATH}/{config.path}"
        if adaptive_mosaic and tile_radius > 0:
            offset_xs = (-1, 0) if pixel_x < 128 else (0, 1)
            offset_ys = (-1, 0) if pixel_y < 128 else (0, 1)
        else:
            offset_xs = tuple(range(-tile_radius, tile_radius + 1))
            offset_ys = tuple(range(-tile_radius, tile_radius + 1))
        tile_count_x = len(offset_xs)
        tile_count_y = len(offset_ys)
        tiles = 2**zoom

        async def fetch_tile(offset_x: int, offset_y: int) -> _TileFetchOutcome:
            request_x = (tile_x + offset_x) % tiles
            standard_y = tile_y + offset_y
            if not 0 <= standard_y < tiles:
                return _TileFetchOutcome(offset_x, offset_y, None, None, "OUT_OF_RANGE")
            # JAXA's OpenLayers template uses {-y}: TMS y increases northward,
            # unlike the southward XYZ/Web-Mercator y used for station lookup.
            request_y = tiles - standard_y - 1
            params: dict[str, str | int] = {
                "z": zoom,
                "x": request_x,
                "y": request_y,
                "date": observed_at.astimezone(timezone.utc).strftime("%Y%m%d%H%M"),
                **config.params,
            }
            return await self._fetch_tile_with_retry(
                client,
                path=path,
                params=params,
                product=product,
                offset_x=offset_x,
                offset_y=offset_y,
                semaphore=semaphore,
                retry_budget=retry_budget,
            )

        components = await _gather_cancel_on_error(
            *(
                fetch_tile(offset_x, offset_y)
                for offset_y in offset_ys
                for offset_x in offset_xs
            )
        )
        valid = [component for component in components if component.status == "VALID"]
        center = next(
            component
            for component in components
            if component.offset_x == 0 and component.offset_y == 0
        )
        required_tiles = math.ceil(
            tile_count_x * tile_count_y * self.minimum_tile_coverage
        )
        if center.status != "VALID" or len(valid) < required_tiles:
            return None
        mosaic = Image.new(
            "RGBA", (tile_count_x * 256, tile_count_y * 256), (0, 0, 0, 0)
        )
        minimum_x = min(offset_xs)
        minimum_y = min(offset_ys)
        for component in valid:
            assert component.png_bytes is not None
            tile = Image.open(BytesIO(component.png_bytes)).convert("RGBA")
            if tile.size != (256, 256):
                raise ValueError(f"JAXA {product} tile has unexpected dimensions")
            mosaic.alpha_composite(
                tile,
                (
                    (component.offset_x - minimum_x) * 256,
                    (component.offset_y - minimum_y) * 256,
                ),
            )
        output = BytesIO()
        mosaic.save(output, format="PNG")
        fetched_at = self.clock()
        if fetched_at.tzinfo is None:
            raise ValueError("client clock must return a timezone-aware datetime")
        return HimawariRegionFrame(
            product=product,
            observed_at=observed_at.astimezone(timezone.utc),
            fetched_at=fetched_at,
            zoom=zoom,
            tile_x=tile_x,
            tile_y=tile_y,
            tile_radius=tile_radius,
            valid_tile_count=len(valid),
            expected_tile_count=tile_count_x * tile_count_y,
            station_pixel_x=(-minimum_x) * 256 + pixel_x,
            station_pixel_y=(-minimum_y) * 256 + pixel_y,
            png_bytes=output.getvalue(),
            source_urls=tuple(
                component.source_url
                for component in valid
                if component.source_url is not None
            ),
            retry_count=sum(max(0, component.attempts - 1) for component in components),
            placeholder_tile_count=sum(
                component.status == "PLACEHOLDER" for component in components
            ),
            failed_tile_count=sum(component.status == "FAILED" for component in components),
            mosaic_offset_x_min=minimum_x,
            mosaic_offset_x_max=max(offset_xs),
            mosaic_offset_y_min=minimum_y,
            mosaic_offset_y_max=max(offset_ys),
        )

    async def _fetch_tile_with_retry(
        self,
        client: httpx.AsyncClient,
        *,
        path: str,
        params: dict[str, str | int],
        product: str,
        offset_x: int,
        offset_y: int,
        semaphore: asyncio.Semaphore,
        retry_budget: _RetryBudget,
    ) -> _TileFetchOutcome:
        last_url: str | None = None
        for attempt in range(1, self.max_attempts + 1):
            try:
                async with semaphore:
                    response = await client.get(path, params=params)
                last_url = str(response.url)
                if response.status_code in _RETRYABLE_HTTP_STATUS:
                    if await self._prepare_retry(attempt, retry_budget, response):
                        continue
                    return _TileFetchOutcome(
                        offset_x,
                        offset_y,
                        None,
                        last_url,
                        "FAILED",
                        attempt,
                        f"HTTP_{response.status_code}",
                    )
                response.raise_for_status()
                content_type = response.headers.get("content-type", "").split(";", 1)[0]
                if content_type != "image/png":
                    return _TileFetchOutcome(
                        offset_x,
                        offset_y,
                        None,
                        last_url,
                        "FAILED",
                        attempt,
                        "NON_PNG_RESPONSE",
                    )
                placeholder = _png_placeholder_reason(response.content)
                if placeholder is not None:
                    return _TileFetchOutcome(
                        offset_x,
                        offset_y,
                        None,
                        last_url,
                        "PLACEHOLDER",
                        attempt,
                        placeholder,
                    )
                return _TileFetchOutcome(
                    offset_x,
                    offset_y,
                    response.content,
                    last_url,
                    "VALID",
                    attempt,
                )
            except asyncio.CancelledError:
                raise
            except Exception as error:
                if not _is_retryable_transport_error(error):
                    raise
                if await self._prepare_retry(attempt, retry_budget):
                    continue
                return _TileFetchOutcome(
                    offset_x,
                    offset_y,
                    None,
                    last_url,
                    "FAILED",
                    attempt,
                    type(error).__name__,
                )
        raise AssertionError("unreachable retry loop")

    async def _prepare_retry(
        self,
        attempt: int,
        retry_budget: _RetryBudget,
        response: httpx.Response | None = None,
    ) -> bool:
        if attempt >= self.max_attempts or not await retry_budget.claim():
            return False
        retry_after = _retry_after_seconds(response) if response is not None else None
        if retry_after is None:
            ceiling = self.retry_backoff_seconds * (2 ** (attempt - 1))
            delay = ceiling * self._random_source()
        else:
            delay = retry_after
        await self._sleep(min(10.0, max(0.0, delay)))
        return True


class SatelliteArtifactStore:
    def __init__(self, root: str | Path) -> None:
        self.root = Path(root)

    def save(self, station: str, frame: HimawariRegionFrame) -> tuple[Path, str]:
        digest = hashlib.sha256(frame.png_bytes).hexdigest()
        directory = (
            self.root
            / station
            / frame.observed_at.strftime("%Y%m%d")
            / frame.product
        )
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / (
            f"{frame.observed_at.strftime('%Y%m%dT%H%M%SZ')}_"
            f"z{frame.zoom}_x{frame.tile_x}_y{frame.tile_y}_r{frame.tile_radius}.png"
        )
        if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            temporary = path.with_suffix(".png.tmp")
            temporary.write_bytes(frame.png_bytes)
            temporary.replace(path)
        return path.resolve(), digest

    def save_annotated(
        self,
        station: str,
        frame: HimawariRegionFrame,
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
            point = mosaic_pixel_position(latitude, longitude, frame)
            if point is None:
                continue
            x, y = point
            color = (255, 60, 60, 255) if primary else (0, 235, 255, 255)
            radius = 7 if primary else 5
            draw.ellipse((x - radius, y - radius, x + radius, y + radius), outline=color, width=3)
            draw.line((x - radius - 3, y, x + radius + 3, y), fill=color, width=2)
            draw.line((x, y - radius - 3, x, y + radius + 3), fill=color, width=2)
            _draw_label(draw, (x + radius + 4, y - 7), code, fill=color)
        output = BytesIO()
        image.save(output, format="PNG")
        data = output.getvalue()
        digest = hashlib.sha256(data).hexdigest()
        raw_path, _ = self.save(station, frame)
        path = raw_path.with_name(f"{raw_path.stem}_annotated.png")
        _write_if_changed(path, data, digest)
        return path.resolve(), digest

    def save_contact_sheet(
        self,
        station: str,
        product: str,
        frames: list[HimawariRegionFrame],
        annotated_paths: list[Path],
    ) -> tuple[Path, str]:
        columns = min(3, len(frames))
        thumb_width = 320
        thumb_height = 320
        label_height = 24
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
            column = index % columns
            row = index // columns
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
        directory = (
            self.root / station / frames[-1].observed_at.strftime("%Y%m%d") / product
        )
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / (
            f"{frames[0].observed_at.strftime('%Y%m%dT%H%M%SZ')}_"
            f"{frames[-1].observed_at.strftime('%H%M%SZ')}_contact_sheet.png"
        )
        _write_if_changed(path, data, digest)
        return path.resolve(), digest


class JaxaHimawariRegionEvidenceProvider:
    """Collect image sequences while keeping rendered imagery distinct from scalar SWR."""

    def __init__(
        self,
        client: JaxaHimawariRegionClient,
        artifact_store: SatelliteArtifactStore,
        raw_store: RawWeatherStore | None = None,
        *,
        sequence_products: tuple[str, ...] = ("VIS", "TIR"),
        snapshot_products: tuple[str, ...] = ("CLOT", "CLTP", "SWR"),
        lookback_minutes: int = 60,
        zoom: int = 5,
        tile_radius: int = 1,
        adaptive_mosaic: bool = False,
        assumed_publication_lag_minutes: int = 20,
        snapshot_fallback_minutes: int = 30,
        scene_analyzer: CommonSatelliteSceneAnalyzer | None = None,
    ) -> None:
        if lookback_minutes < 20:
            raise ValueError("region lookback must be at least 20 minutes")
        if snapshot_fallback_minutes < 0 or snapshot_fallback_minutes % 10:
            raise ValueError("snapshot fallback must be a non-negative multiple of 10")
        self.client = client
        self.artifact_store = artifact_store
        self.raw_store = raw_store
        self.sequence_products = sequence_products
        self.snapshot_products = snapshot_products
        self.lookback = timedelta(minutes=lookback_minutes)
        self.zoom = zoom
        self.tile_radius = tile_radius
        self.adaptive_mosaic = adaptive_mosaic
        self.publication_lag = timedelta(minutes=assumed_publication_lag_minutes)
        self.snapshot_fallback = timedelta(minutes=snapshot_fallback_minutes)
        self.scene_analyzer = scene_analyzer or CommonSatelliteSceneAnalyzer()

    async def collect(
        self, station: str, as_of: datetime, profile: StationProfile
    ) -> EvidencePackage:
        if station != profile.station:
            raise ValueError("station and profile must match")
        end = _floor_ten_minutes(as_of - self.publication_lag)
        start = end - self.lookback
        sequence_frames, snapshot_frames = await _gather_cancel_on_error(
            self.client.fetch_sequence(
                products=self.sequence_products,
                start=start,
                end=end,
                latitude=profile.latitude,
                longitude=profile.longitude,
                zoom=self.zoom,
                tile_radius=self.tile_radius,
                adaptive_mosaic=self.adaptive_mosaic,
            ),
            self.client.fetch_sequence(
                products=self.snapshot_products,
                start=end - self.snapshot_fallback,
                end=end,
                latitude=profile.latitude,
                longitude=profile.longitude,
                zoom=self.zoom,
                tile_radius=self.tile_radius,
                adaptive_mosaic=self.adaptive_mosaic,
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
            raise ValueError("JAXA returned no usable regional image frames")
        records = []
        grouped: dict[str, list[HimawariRegionFrame]] = {}
        annotated_by_product: dict[str, list[Path]] = {}
        for frame in frames:
            grouped.setdefault(frame.product, []).append(frame)
            path, digest = self.artifact_store.save(station, frame)
            annotated_path, annotated_digest = self.artifact_store.save_annotated(
                station, frame, profile
            )
            annotated_by_product.setdefault(frame.product, []).append(annotated_path)
            metrics = frame_image_metrics(frame)
            record = {
                "product": frame.product,
                "observed_at": frame.observed_at.isoformat(),
                "available_at": (frame.observed_at + self.publication_lag).isoformat(),
                "artifact_path": str(path),
                "sha256": digest,
                "annotated_artifact_path": str(annotated_path),
                "annotated_sha256": annotated_digest,
                "source_urls": list(frame.source_urls),
                "zoom": frame.zoom,
                "tile_x": frame.tile_x,
                "tile_y": frame.tile_y,
                "tile_radius": frame.tile_radius,
                "mosaic_offset_x_min": frame.mosaic_offset_x_min,
                "mosaic_offset_x_max": frame.mosaic_offset_x_max,
                "mosaic_offset_y_min": frame.mosaic_offset_y_min,
                "mosaic_offset_y_max": frame.mosaic_offset_y_max,
                "valid_tile_count": frame.valid_tile_count,
                "expected_tile_count": frame.expected_tile_count,
                "tile_coverage_fraction": round(
                    frame.valid_tile_count / frame.expected_tile_count, 4
                ),
                "retry_count": frame.retry_count,
                "placeholder_tile_count": frame.placeholder_tile_count,
                "failed_tile_count": frame.failed_tile_count,
                **metrics,
            }
            records.append(record)
            if self.raw_store is not None:
                self.raw_store.archive(
                    source_type=f"HIMAWARI_REGION_{frame.product}",
                    station=station,
                    record_key=(
                        f"jaxa-region:{frame.product}:{station}:"
                        f"{frame.observed_at.strftime('%Y%m%dT%H%M%SZ')}:"
                        f"z{frame.zoom}:x{frame.tile_x}:y{frame.tile_y}"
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
            latest_for_product = ordered[-1]
            fallback_minutes = max(
                0,
                int((end - latest_for_product.observed_at).total_seconds() / 60),
            )
            data_age_minutes = max(
                0,
                int((as_of - latest_for_product.observed_at).total_seconds() / 60),
            )
            if fallback_minutes == 0:
                freshness = "CURRENT"
            elif fallback_minutes <= int(self.snapshot_fallback.total_seconds() / 60):
                freshness = "FALLBACK"
            else:
                freshness = "STALE"
            summary.update(
                {
                    "requested_latest_observed_at": end.isoformat(),
                    "selected_latest_observed_at": latest_for_product.observed_at.isoformat(),
                    "fallback_minutes": fallback_minutes,
                    "fallback_steps": fallback_minutes // 10,
                    "data_age_minutes": data_age_minutes,
                    "freshness": freshness,
                    "retry_count": sum(frame.retry_count for frame in ordered),
                    "placeholder_tile_count": sum(
                        frame.placeholder_tile_count for frame in ordered
                    ),
                    "failed_tile_count": sum(frame.failed_tile_count for frame in ordered),
                }
            )
            if product in self.sequence_products:
                ordered_paths = [
                    path
                    for _, path in sorted(
                        zip(product_frames, annotated_by_product[product]),
                        key=lambda pair: pair[0].observed_at,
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
                latest_index = max(
                    range(len(product_frames)),
                    key=lambda index: product_frames[index].observed_at,
                )
                visual_assets.append(
                    SceneVisualAsset(
                        asset_id=f"{product.lower()}-latest-snapshot",
                        role="latest_annotated_snapshot",
                        product=product,
                        path=annotated_by_product[product][latest_index],
                        observed_at=product_frames[latest_index].observed_at,
                    )
                )
            product_summaries[product] = summary
        scene_analysis = await self.scene_analyzer.analyze(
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
        latest_observed_at = max(frame.observed_at for frame in frames)
        available_at = latest_observed_at + self.publication_lag
        available_products = sorted(grouped)
        requested_products = sorted(set(self.sequence_products + self.snapshot_products))
        unavailable_products = sorted(set(requested_products) - set(available_products))
        quality_required_products = sorted(
            set(self.sequence_products)
            | ({"SWR"} if "SWR" in self.snapshot_products else set())
        )
        unavailable_quality_required_products = sorted(
            set(quality_required_products) - set(available_products)
        )
        freshness_by_product = {
            product: summary["freshness"]
            for product, summary in product_summaries.items()
        }
        required_freshness = {
            product: freshness_by_product[product]
            for product in quality_required_products
            if product in freshness_by_product
        }
        if (
            unavailable_quality_required_products
            or "STALE" in required_freshness.values()
        ):
            data_quality_status = "DEGRADED"
        elif "FALLBACK" in required_freshness.values():
            data_quality_status = "USABLE_WITH_FALLBACK"
        else:
            data_quality_status = "CURRENT"
        region_evidence_id = (
            f"jaxa-himawari-region:{station}:"
            f"{latest_observed_at.strftime('%Y%m%dT%H%M%SZ')}"
        )
        scene_evidence_id = (
            f"satellite-scene:{station}:"
            f"{latest_observed_at.strftime('%Y%m%dT%H%M%SZ')}:"
            f"{scene_analysis.analyzer_version}"
        )
        scene_values = scene_analysis.model_dump(mode="json")
        scene_values["input_evidence_id"] = region_evidence_id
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
                record_key=scene_evidence_id,
                observed_at=latest_observed_at,
                source_available_at=available_at,
                fetched_at=max(frame.fetched_at for frame in frames),
                payload=scene_values,
            )
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=[
                EvidenceItem(
                    evidence_id=region_evidence_id,
                    source="JAXA Himawari Monitor P-Tree rendered regional tiles",
                    source_group="satellite_region",
                    observed_at=latest_observed_at,
                    available_at=available_at,
                    summary=(
                        f"{station} regional Himawari sequence: products "
                        f"{','.join(available_products)}, {len(frames)} valid PNG frames; "
                        "rendered imagery is spatial evidence, not calibrated scalar SWR."
                    ),
                    values={
                        "station": station,
                        "products": available_products,
                        "lookback_minutes": int(self.lookback.total_seconds() / 60),
                        "sequence_products": list(self.sequence_products),
                        "snapshot_products": list(self.snapshot_products),
                        "requested_products": requested_products,
                        "unavailable_products": unavailable_products,
                        "quality_required_products": quality_required_products,
                        "unavailable_quality_required_products": (
                            unavailable_quality_required_products
                        ),
                        "requested_latest_observed_at": end.isoformat(),
                        "snapshot_fallback_minutes": int(
                            self.snapshot_fallback.total_seconds() / 60
                        ),
                        "freshness_by_product": freshness_by_product,
                        "data_quality_status": data_quality_status,
                        "endpoint_contract": "UNDOCUMENTED_RENDERED_TILE_CGI_BEST_EFFORT",
                        "tile_radius": self.tile_radius,
                        "adaptive_mosaic": self.adaptive_mosaic,
                        "assumed_publication_lag_minutes": int(
                            self.publication_lag.total_seconds() / 60
                        ),
                        "rendered_images_are_not_scalar_measurements": True,
                        "frame_count": len(frames),
                        "product_summaries": product_summaries,
                        "scene_analysis_evidence_id": scene_evidence_id,
                        "frames": records,
                    },
                ),
                EvidenceItem(
                    evidence_id=scene_evidence_id,
                    source="Common Satellite Scene Analyzer",
                    source_group="satellite_scene",
                    observed_at=latest_observed_at,
                    available_at=available_at,
                    summary=(
                        f"{station} provider-neutral satellite scene facts for "
                        f"{','.join(available_products)}; semantic vision status "
                        f"{scene_analysis.semantic_status}."
                    ),
                    values=scene_values,
                ),
            ],
        )


def web_mercator_tile_position(
    latitude: float, longitude: float, zoom: int
) -> tuple[int, int, int, int]:
    global_x, global_y = _web_mercator_global_pixel(latitude, longitude, zoom)
    tile_x = int(global_x // 256)
    tile_y = int(global_y // 256)
    return tile_x, tile_y, int(global_x % 256), int(global_y % 256)


def _web_mercator_global_pixel(
    latitude: float, longitude: float, zoom: int
) -> tuple[float, float]:
    clipped_latitude = max(-85.05112878, min(85.05112878, latitude))
    tiles = 2**zoom
    global_x = (longitude + 180) / 360 * tiles * 256
    global_y = (
        1
        - math.asinh(math.tan(math.radians(clipped_latitude))) / math.pi
    ) / 2 * tiles * 256
    return global_x, global_y


def mosaic_pixel_position(
    latitude: float,
    longitude: float,
    frame: HimawariRegionFrame,
) -> tuple[int, int] | None:
    global_x, global_y = _web_mercator_global_pixel(latitude, longitude, frame.zoom)
    origin_x = (frame.tile_x - frame.tile_radius) * 256
    origin_y = (frame.tile_y - frame.tile_radius) * 256
    x = int(round(global_x - origin_x))
    y = int(round(global_y - origin_y))
    width = (2 * frame.tile_radius + 1) * 256
    if not (0 <= x < width and 0 <= y < width):
        return None
    return x, y


def frame_image_metrics(frame: HimawariRegionFrame) -> dict[str, object]:
    image = Image.open(BytesIO(frame.png_bytes)).convert("RGBA")
    alpha = image.getchannel("A")
    gray = image.convert("RGB").convert("L")
    histogram = gray.histogram(mask=alpha)
    valid_pixels = sum(histogram)
    station_rgba = image.getpixel((frame.station_pixel_x, frame.station_pixel_y))
    center_box = (
        max(0, frame.station_pixel_x - 4),
        max(0, frame.station_pixel_y - 4),
        min(image.width, frame.station_pixel_x + 5),
        min(image.height, frame.station_pixel_y + 5),
    )
    center_gray = gray.crop(center_box)
    center_alpha = alpha.crop(center_box)
    return {
        "width": image.width,
        "height": image.height,
        "valid_pixel_fraction": round(valid_pixels / (image.width * image.height), 4),
        "mean_luminance": round(ImageStat.Stat(gray, mask=alpha).mean[0], 3),
        "bright_pixel_fraction_proxy": round(
            sum(histogram[180:]) / valid_pixels if valid_pixels else 0.0, 4
        ),
        "station_rgba": list(station_rgba),
        "station_area_mean_luminance": round(
            ImageStat.Stat(center_gray, mask=center_alpha).mean[0], 3
        ),
    }


def sequence_image_metrics(
    frames: list[HimawariRegionFrame], latitude: float
) -> dict[str, object]:
    ordered = sorted(frames, key=lambda frame: frame.observed_at)
    result: dict[str, object] = {
        "frame_count": len(ordered),
        "first_observed_at": ordered[0].observed_at.isoformat(),
        "latest_observed_at": ordered[-1].observed_at.isoformat(),
    }
    if len(ordered) < 2:
        return result
    first = Image.open(BytesIO(ordered[0].png_bytes)).convert("RGB")
    latest = Image.open(BytesIO(ordered[-1].png_bytes)).convert("RGB")
    difference = ImageChops.difference(first, latest).convert("L")
    result["first_to_latest_mean_absolute_image_change"] = round(
        ImageStat.Stat(difference).mean[0], 3
    )
    if ordered[0].product in {"VIS", "TIR"}:
        result["translation_proxy"] = estimate_translation_proxy(
            first,
            latest,
            latitude=latitude,
            zoom=ordered[0].zoom,
            elapsed_minutes=(
                ordered[-1].observed_at - ordered[0].observed_at
            ).total_seconds()
            / 60,
        )
    return result


def estimate_translation_proxy(
    first: Image.Image,
    latest: Image.Image,
    *,
    latitude: float,
    zoom: int,
    elapsed_minutes: float,
    search_pixels: int = 6,
) -> dict[str, float | bool]:
    """Estimate rendered-feature translation; this is not a calibrated wind vector."""
    size = 64
    left = first.convert("L").resize((size, size))
    right = latest.convert("L").resize((size, size))
    zero_error = _translation_error(left, right, 0, 0)
    candidates = [
        (_translation_error(left, right, dx, dy), dx, dy)
        for dx in range(-search_pixels, search_pixels + 1)
        for dy in range(-search_pixels, search_pixels + 1)
    ]
    best_error, dx, dy = min(candidates)
    source_scale = first.width / size
    resolution_km = (
        math.cos(math.radians(latitude))
        * 2
        * math.pi
        * 6378.137
        / (256 * 2**zoom)
    )
    east_km = dx * source_scale * resolution_km
    north_km = -dy * source_scale * resolution_km
    distance_km = math.hypot(east_km, north_km)
    direction = (math.degrees(math.atan2(east_km, north_km)) + 360) % 360
    confidence = max(0.0, (zero_error - best_error) / max(zero_error, 1e-6))
    usable = confidence >= 0.08 and distance_km > 0
    return {
        "eastward_translation_km": round(east_km, 2),
        "northward_translation_km": round(north_km, 2),
        "direction_deg_from_north": round(direction, 1),
        "distance_km": round(distance_km, 2),
        "speed_kmh": round(
            distance_km / (elapsed_minutes / 60)
            if elapsed_minutes > 0
            else 0.0,
            2,
        ),
        "matching_improvement_fraction": round(confidence, 4),
        "usable_for_motion_inference": usable,
    }


def _translation_error(
    first: Image.Image, latest: Image.Image, dx: int, dy: int
) -> float:
    width, height = first.size
    first_box = (
        max(0, -dx),
        max(0, -dy),
        min(width, width - dx),
        min(height, height - dy),
    )
    latest_box = (
        max(0, dx),
        max(0, dy),
        min(width, width + dx),
        min(height, height + dy),
    )
    left = first.crop(first_box)
    right = latest.crop(latest_box)
    return mean(ImageStat.Stat(ImageChops.difference(left, right)).mean)


def _png_placeholder_reason(data: bytes) -> str | None:
    """Recognize JAXA's successful-HTTP missing-data PNG variants."""

    known_reason = _KNOWN_PLACEHOLDER_SHA256.get(hashlib.sha256(data).hexdigest())
    if known_reason is not None:
        return known_reason
    try:
        image = Image.open(BytesIO(data)).convert("RGBA")
        image.load()
    except (UnidentifiedImageError, OSError) as error:
        raise ValueError("JAXA tile returned an invalid PNG") from error
    if image.size != (256, 256):
        raise ValueError("JAXA tile has unexpected PNG dimensions")
    alpha = image.getchannel("A")
    if alpha.getbbox() is None:
        return "TRANSPARENT"

    colors = image.getcolors(maxcolors=33)
    if colors is not None and len(colors) == 1:
        red, green, blue, _ = colors[0][1]
        if max(red, green, blue) <= 3:
            return "SOLID_BLACK"

    # Cloud endpoints also return a small, low-color black tile with centered
    # white "NO DATA" lettering. Detect its visual structure rather than only
    # a brittle file hash, since PNG encoding metadata may change.
    if len(data) <= 4096:
        luminance = image.convert("RGB").convert("L")
        bright = luminance.point(lambda value: 255 if value >= 220 else 0)
        bright_bbox = bright.getbbox()
        if bright_bbox is not None:
            left, top, right, bottom = bright_bbox
            bright_count = bright.histogram()[255]
            width = right - left
            height = bottom - top
            centered = (
                abs((left + right) / 2 - 128) <= 24
                and abs((top + bottom) / 2 - 128) <= 24
            )
            dark_fraction = luminance.histogram()[:16]
            dark_fraction = sum(dark_fraction) / (256 * 256)
            if (
                centered
                and dark_fraction >= 0.9
                and 72 <= width <= 220
                and 8 <= height <= 60
                and 80 <= bright_count <= 5000
            ):
                return "NO_DATA_BANNER"
    return None


def _is_blank_png(data: bytes) -> bool:
    """Backward-compatible wrapper for all known missing-data tile images."""

    return _png_placeholder_reason(data) is not None


def _draw_label(
    draw: ImageDraw.ImageDraw,
    position: tuple[int, int],
    label: str,
    *,
    fill: tuple[int, int, int, int],
) -> None:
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
    final = _floor_ten_minutes(end)
    result = []
    while cursor <= final:
        result.append(cursor)
        cursor += timedelta(minutes=10)
    return result
