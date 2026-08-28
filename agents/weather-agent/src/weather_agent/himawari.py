"""Point time-series ingestion from JAXA Himawari Monitor P-Tree."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from math import isfinite
from statistics import mean
from typing import Callable
from zoneinfo import ZoneInfo

import httpx

from weather_agent.aviation_weather import RawWeatherStore
from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.profiles import StationProfile


JAXA_BASE_URL = "https://www.eorc.jaxa.jp"
JAXA_POINT_PATH = "/cgi-bin/ptree/tilemap/dataread_T10m_v1r2.py"


@dataclass(frozen=True)
class HimawariPoint:
    observed_at: datetime
    value: float


@dataclass(frozen=True)
class HimawariSeries:
    product: str
    points: list[HimawariPoint]
    fetched_at: datetime


class JaxaHimawariClient:
    """Read JAXA's 10-minute point-series backend without browser automation."""

    def __init__(
        self,
        http_client: httpx.AsyncClient | None = None,
        *,
        base_url: str = JAXA_BASE_URL,
        timeout_seconds: float = 30.0,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self._http_client = http_client
        self.base_url = base_url
        self.timeout_seconds = timeout_seconds
        self.clock = clock or (lambda: datetime.now(timezone.utc))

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
        if self._http_client is not None:
            response = await self._http_client.get(
                JAXA_POINT_PATH, params=params, headers=headers
            )
        else:
            async with httpx.AsyncClient(
                base_url=self.base_url,
                timeout=self.timeout_seconds,
                follow_redirects=True,
            ) as client:
                response = await client.get(
                    JAXA_POINT_PATH, params=params, headers=headers
                )
        response.raise_for_status()
        return HimawariSeries(
            product=product,
            points=_parse_point_series(response.text, product),
            fetched_at=self.clock(),
        )


class JaxaHimawariEvidenceProvider:
    """Build observed radiation/cloud evidence with conservative publication lag."""

    def __init__(
        self,
        client: JaxaHimawariClient,
        raw_store: RawWeatherStore | None = None,
        *,
        assumed_publication_lag_minutes: int = 20,
    ) -> None:
        self.client = client
        self.raw_store = raw_store
        self.publication_lag = timedelta(minutes=assumed_publication_lag_minutes)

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
            series.append(
                await self.client.fetch_point_series(
                    product=product,
                    start=start,
                    end=as_of,
                    latitude=profile.latitude,
                    longitude=profile.longitude,
                )
            )

        items: list[EvidenceItem] = []
        for result in series:
            usable = [
                point
                for point in result.points
                if point.observed_at + self.publication_lag <= as_of
            ]
            if not usable:
                continue
            item = _series_evidence(
                station, result, usable, self.publication_lag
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
