"""Point time-series ingestion from JAXA Himawari Monitor P-Tree."""

from __future__ import annotations

import asyncio
import math
import random
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from math import isfinite
from statistics import mean
from typing import Awaitable, Callable
from zoneinfo import ZoneInfo

import httpx

from weather_agent.aviation_weather import RawWeatherStore
from weather_agent.jaxa_resilience import (
    RETRYABLE_HTTP_STATUS,
    RetryBudget,
    gather_cancel_on_error,
    is_retryable_transport_error,
    retry_after_seconds,
)
from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.profiles import StationProfile
from weather_agent.surface_radiation import (
    RadiationEvidenceClass,
    RadiationSpatialMethod,
    SurfaceRadiationSample,
    SurfaceRadiationSeries,
    build_surface_radiation_evidence,
)


JAXA_BASE_URL = "https://www.eorc.jaxa.jp"
JAXA_POINT_PATH = "/cgi-bin/ptree/tilemap/dataread_T10m_v1r2.py"
JAXA_PICK_PATH = "/cgi-bin/ptree/tilemap/pickData_T10m_v2r1.py"


@dataclass(frozen=True)
class HimawariPoint:
    observed_at: datetime
    value: float


@dataclass(frozen=True)
class HimawariSeries:
    product: str
    points: list[HimawariPoint]
    fetched_at: datetime
    retrieval_method: str = "time_series_endpoint"
    retry_count: int = 0


@dataclass(frozen=True)
class _SnapshotOutcome:
    point: HimawariPoint | None
    retry_count: int


class JaxaHimawariClient:
    """Read JAXA's 10-minute point-series backend without browser automation."""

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
        clock: Callable[[], datetime] | None = None,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
        random_source: Callable[[], float] = random.random,
    ) -> None:
        if max_connections < 1:
            raise ValueError("JAXA max_connections must be positive")
        if max_attempts < 1:
            raise ValueError("JAXA max_attempts must be positive")
        self._http_client = http_client
        self.base_url = base_url
        self.timeout_seconds = timeout_seconds
        self.max_connections = max_connections
        self.max_attempts = max_attempts
        self.retry_backoff_seconds = retry_backoff_seconds
        self.max_retry_requests = max_retry_requests
        self.clock = clock or (lambda: datetime.now(timezone.utc))
        self._sleep = sleep
        self._random_source = random_source

    async def fetch_point_series(
        self,
        *,
        product: str,
        start: datetime,
        end: datetime,
        latitude: float,
        longitude: float,
    ) -> HimawariSeries:
        if product not in {"SWR", "CLOT"}:
            raise ValueError(f"unsupported Himawari product: {product}")
        if start.tzinfo is None or end.tzinfo is None:
            raise ValueError("Himawari query times must be timezone-aware")
        if end < start:
            raise ValueError("Himawari query end cannot precede start")
        params = {
            "prod": product,
            "sdate": start.astimezone(timezone.utc).strftime("%Y%m%d%H%M"),
            "edate": end.astimezone(timezone.utc).strftime("%Y%m%d%H%M"),
            "ulat": latitude,
            "dlat": latitude,
            "llon": longitude,
            "rlon": longitude,
        }
        headers = {"Accept": "text/plain", "User-Agent": "weather-agent/0.1"}
        retry_budget = RetryBudget(
            min(self.max_retry_requests, self.max_attempts - 1)
        )
        if self._http_client is not None:
            response, retry_count = await self._request_text_with_retry(
                self._http_client,
                JAXA_POINT_PATH,
                params=params,
                headers=headers,
                retry_budget=retry_budget,
            )
        else:
            async with httpx.AsyncClient(
                base_url=self.base_url,
                timeout=self._timeout(),
                follow_redirects=True,
                limits=self._limits(),
            ) as client:
                response, retry_count = await self._request_text_with_retry(
                    client,
                    JAXA_POINT_PATH,
                    params=params,
                    headers=headers,
                    retry_budget=retry_budget,
                )
        return HimawariSeries(
            product=product,
            points=_parse_point_series(response.text, product),
            fetched_at=self.clock(),
            retry_count=retry_count,
        )

    async def fetch_snapshot_series(
        self,
        *,
        product: str,
        start: datetime,
        end: datetime,
        latitude: float,
        longitude: float,
        concurrency: int | None = None,
    ) -> HimawariSeries:
        """Rebuild a short series from the official map point-pick endpoint."""
        if product not in {"SWR", "CLOT"}:
            raise ValueError(f"unsupported Himawari product: {product}")
        if start.tzinfo is None or end.tzinfo is None:
            raise ValueError("Himawari query times must be timezone-aware")
        if end < start:
            raise ValueError("Himawari query end cannot precede start")
        timestamps = _ten_minute_range(start, end)
        concurrency = concurrency or self.max_connections
        if concurrency < 1:
            raise ValueError("Himawari snapshot concurrency must be positive")
        semaphore = asyncio.Semaphore(concurrency)
        retry_budget = RetryBudget(
            min(
                self.max_retry_requests,
                max(self.max_attempts - 1, math.ceil(len(timestamps) * 0.25)),
            )
        )

        async def fetch_all(client: httpx.AsyncClient):
            return await gather_cancel_on_error(
                *(
                    self._fetch_snapshot(
                        client,
                        semaphore=semaphore,
                        product=product,
                        observed_at=observed_at,
                        latitude=latitude,
                        longitude=longitude,
                        retry_budget=retry_budget,
                    )
                    for observed_at in timestamps
                )
            )

        if self._http_client is not None:
            outcomes = await fetch_all(self._http_client)
        else:
            async with httpx.AsyncClient(
                base_url=self.base_url,
                timeout=self._timeout(),
                follow_redirects=True,
                headers={"Accept": "text/plain", "User-Agent": "weather-agent/0.1"},
                limits=httpx.Limits(
                    max_connections=concurrency,
                    max_keepalive_connections=concurrency,
                ),
            ) as client:
                outcomes = await fetch_all(client)
        return HimawariSeries(
            product=product,
            points=[outcome.point for outcome in outcomes if outcome.point is not None],
            fetched_at=self.clock(),
            retrieval_method="snapshot_point_pick_fallback",
            retry_count=sum(outcome.retry_count for outcome in outcomes),
        )

    async def _fetch_snapshot(
        self,
        client: httpx.AsyncClient,
        *,
        semaphore: asyncio.Semaphore,
        product: str,
        observed_at: datetime,
        latitude: float,
        longitude: float,
        retry_budget: RetryBudget,
    ) -> _SnapshotOutcome:
        params = {
            "lang": "en",
            "prod": product,
            "sdate": observed_at.astimezone(timezone.utc).strftime("%Y%m%d%H%M"),
            "ulat": latitude,
            "dlat": latitude,
            "llon": longitude,
            "rlon": longitude,
        }
        response, retry_count = await self._request_text_with_retry(
            client,
            JAXA_PICK_PATH,
            params=params,
            semaphore=semaphore,
            retry_budget=retry_budget,
        )
        return _SnapshotOutcome(
            _parse_snapshot_value(response.text, product, observed_at), retry_count
        )

    async def _request_text_with_retry(
        self,
        client: httpx.AsyncClient,
        path: str,
        *,
        params: dict[str, str | float],
        retry_budget: RetryBudget,
        headers: dict[str, str] | None = None,
        semaphore: asyncio.Semaphore | None = None,
    ) -> tuple[httpx.Response, int]:
        last_error: Exception | None = None
        for attempt in range(1, self.max_attempts + 1):
            try:
                if semaphore is None:
                    response = await client.get(path, params=params, headers=headers)
                else:
                    async with semaphore:
                        response = await client.get(path, params=params, headers=headers)
                if response.status_code in RETRYABLE_HTTP_STATUS:
                    last_error = httpx.HTTPStatusError(
                        f"retryable JAXA HTTP {response.status_code}",
                        request=response.request,
                        response=response,
                    )
                else:
                    response.raise_for_status()
                    if not _looks_like_html_error(response):
                        return response, attempt - 1
                    last_error = ValueError("JAXA text endpoint returned an HTML error page")
                if not await self._prepare_retry(attempt, retry_budget, response):
                    raise last_error
            except asyncio.CancelledError:
                raise
            except Exception as error:
                if error is last_error:
                    raise
                if not is_retryable_transport_error(error):
                    raise
                last_error = error
                if not await self._prepare_retry(attempt, retry_budget):
                    raise
        assert last_error is not None
        raise last_error

    async def _prepare_retry(
        self,
        attempt: int,
        retry_budget: RetryBudget,
        response: httpx.Response | None = None,
    ) -> bool:
        if attempt >= self.max_attempts or not await retry_budget.claim():
            return False
        retry_after = retry_after_seconds(response) if response is not None else None
        if retry_after is None:
            ceiling = self.retry_backoff_seconds * (2 ** (attempt - 1))
            delay = ceiling * self._random_source()
        else:
            delay = retry_after
        await self._sleep(min(10.0, max(0.0, delay)))
        return True

    def _timeout(self) -> httpx.Timeout:
        return httpx.Timeout(
            self.timeout_seconds,
            connect=min(5.0, self.timeout_seconds),
            write=min(5.0, self.timeout_seconds),
            # Snapshot fallback queues can contain more observations than the
            # bounded connection pool can execute at once. Let queued work use
            # the finite request budget instead of failing after five seconds.
            pool=self.timeout_seconds,
        )

    def _limits(self) -> httpx.Limits:
        return httpx.Limits(
            max_connections=self.max_connections,
            max_keepalive_connections=self.max_connections,
        )


class JaxaHimawariEvidenceProvider:
    """Build observed radiation/cloud evidence with conservative publication lag."""

    def __init__(
        self,
        client: JaxaHimawariClient,
        raw_store: RawWeatherStore | None = None,
        *,
        assumed_publication_lag_minutes: int = 20,
        snapshot_fallback_lookback_minutes: int = 120,
        current_data_age_minutes: int = 40,
        maximum_data_age_minutes: int = 70,
    ) -> None:
        self.client = client
        self.raw_store = raw_store
        self.publication_lag = timedelta(minutes=assumed_publication_lag_minutes)
        self.snapshot_fallback_lookback = timedelta(
            minutes=snapshot_fallback_lookback_minutes
        )
        self.current_data_age = timedelta(minutes=current_data_age_minutes)
        self.maximum_data_age = timedelta(minutes=maximum_data_age_minutes)
        if self.current_data_age > self.maximum_data_age:
            raise ValueError("current data age cannot exceed maximum data age")

    async def collect(
        self, station: str, as_of: datetime, profile: StationProfile
    ) -> EvidencePackage:
        if station != profile.station:
            raise ValueError("station and profile must match")
        local_midnight = datetime.combine(
            as_of.astimezone(ZoneInfo(profile.timezone)).date(),
            datetime.min.time(),
            tzinfo=ZoneInfo(profile.timezone),
        )
        start = local_midnight.astimezone(timezone.utc)
        series = []
        for product in ("SWR", "CLOT"):
            result = await self.client.fetch_point_series(
                product=product,
                start=start,
                end=as_of,
                latitude=profile.latitude,
                longitude=profile.longitude,
            )
            usable_point_series = [
                point
                for point in result.points
                if point.observed_at + self.publication_lag <= as_of
            ]
            point_series_is_fresh = bool(usable_point_series) and (
                as_of - usable_point_series[-1].observed_at <= self.maximum_data_age
            )
            if not point_series_is_fresh:
                fallback_end = _floor_ten_minutes(as_of - self.publication_lag)
                fallback_start = max(start, fallback_end - self.snapshot_fallback_lookback)
                result = await self.client.fetch_snapshot_series(
                    product=product,
                    start=fallback_start,
                    end=fallback_end,
                    latitude=profile.latitude,
                    longitude=profile.longitude,
                )
            series.append(result)

        items: list[EvidenceItem] = []
        for result in series:
            usable = [
                point
                for point in result.points
                if point.observed_at + self.publication_lag <= as_of
            ]
            if not usable:
                continue
            data_age_minutes = int(
                (as_of - usable[-1].observed_at).total_seconds() / 60
            )
            if data_age_minutes > int(self.maximum_data_age.total_seconds() / 60):
                # Historical observations are not current cloud/radiation state.
                # Failing closed here keeps stale products from satisfying the
                # threshold workflow's minimum-evidence gate.
                continue
            if result.product == "SWR":
                item = build_surface_radiation_evidence(
                    station,
                    SurfaceRadiationSeries(
                        source_id="jaxa-swr-point",
                        source_name="JAXA Himawari Monitor P-Tree point retrieval",
                        evidence_class=RadiationEvidenceClass.SATELLITE_RETRIEVAL,
                        spatial_method=RadiationSpatialMethod.DIRECT_POINT,
                        latitude=profile.latitude,
                        longitude=profile.longitude,
                        samples=tuple(
                            SurfaceRadiationSample(
                                observed_at=point.observed_at,
                                value_w_m2=point.value,
                            )
                            for point in usable
                        ),
                        fetched_at=result.fetched_at,
                        nominal_resolution_km=5.0,
                        retrieval_method=result.retrieval_method,
                    ),
                    self.publication_lag,
                )
            else:
                item = _series_evidence(
                    station, result, usable, self.publication_lag
                )
            item.values["supplier_retry_count"] = result.retry_count
            item.values["endpoint_contract"] = (
                "UNDOCUMENTED_P_TREE_CGI_BEST_EFFORT"
            )
            item.values["data_age_minutes"] = data_age_minutes
            freshness = (
                "CURRENT"
                if data_age_minutes
                <= int(self.current_data_age.total_seconds() / 60)
                else "FALLBACK"
            )
            item.values["freshness"] = freshness
            item.values["data_quality_status"] = (
                "CURRENT" if freshness == "CURRENT" else "USABLE_WITH_FALLBACK"
            )
            item.values["current_data_age_minutes"] = int(
                self.current_data_age.total_seconds() / 60
            )
            item.values["maximum_data_age_minutes"] = int(
                self.maximum_data_age.total_seconds() / 60
            )
            items.append(item)
            if self.raw_store is not None:
                self.raw_store.archive(
                    source_type=f"HIMAWARI_{result.product}",
                    station=station,
                    record_key=item.evidence_id,
                    observed_at=item.observed_at,
                    source_available_at=item.available_at,
                    fetched_at=result.fetched_at,
                    payload={
                        "product": result.product,
                        "supplier_retry_count": result.retry_count,
                        "points": [
                            {
                                "observed_at": point.observed_at.isoformat(),
                                "value": point.value,
                            }
                            for point in result.points
                        ],
                    },
                )
        return EvidencePackage(station=station, as_of=as_of, items=items)


def _parse_point_series(text: str, product: str) -> list[HimawariPoint]:
    points: list[HimawariPoint] = []
    for line in text.splitlines():
        columns = [column.strip() for column in line.split(",")]
        if len(columns) < 2:
            continue
        try:
            timestamp_ms = int(columns[0])
            value = float(columns[1])
        except ValueError:
            continue
        if not isfinite(value) or value <= -300:
            continue
        if product == "SWR" and not 0 <= value <= 1600:
            continue
        if product == "CLOT" and value < 0:
            continue
        points.append(
            HimawariPoint(
                observed_at=datetime.fromtimestamp(
                    timestamp_ms / 1000, tz=timezone.utc
                ),
                value=value,
            )
        )
    return points


def _looks_like_html_error(response: httpx.Response) -> bool:
    content_type = response.headers.get("content-type", "").lower()
    prefix = response.text.lstrip()[:32].lower()
    return "text/html" in content_type or prefix.startswith(("<!doctype", "<html"))


def _parse_snapshot_value(
    text: str, product: str, observed_at: datetime
) -> HimawariPoint | None:
    first_value = text.strip().split(",", 1)[0].strip()
    try:
        value = float(first_value)
    except ValueError:
        return None
    if not isfinite(value) or value <= -300:
        return None
    if product == "SWR" and not 0 <= value <= 1600:
        return None
    if product == "CLOT" and value < 0:
        return None
    return HimawariPoint(
        observed_at=observed_at.astimezone(timezone.utc),
        value=value,
    )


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


def _series_evidence(
    station: str,
    result: HimawariSeries,
    points: list[HimawariPoint],
    publication_lag: timedelta,
) -> EvidenceItem:
    latest = points[-1]
    recent = points[-6:]
    product_name = {
        "SWR": "shortwave radiation",
        "CLOT": "cloud optical thickness",
    }[result.product]
    values = [point.value for point in recent]
    return EvidenceItem(
        evidence_id=(
            f"jaxa-himawari:{result.product}:{station}:"
            f"{latest.observed_at.strftime('%Y%m%dT%H%M%SZ')}"
        ),
        source="JAXA Himawari Monitor P-Tree",
        source_group="radiation_cloud",
        observed_at=latest.observed_at,
        available_at=latest.observed_at + publication_lag,
        summary=(
            f"{station} Himawari {product_name}: latest {latest.value:g}, "
            f"recent mean {mean(values):.2f}, valid points {len(points)}."
        ),
        values={
            "station": station,
            "product": result.product,
            "latest_value": latest.value,
            "recent_six_point_mean": round(mean(values), 3),
            "recent_six_point_change": round(values[-1] - values[0], 3),
            "valid_point_count": len(points),
            "assumed_publication_lag_minutes": int(
                publication_lag.total_seconds() / 60
            ),
            "retrieved_at": result.fetched_at.isoformat(),
            "series": [
                {"observed_at": point.observed_at.isoformat(), "value": point.value}
                for point in points
            ],
        },
    )
