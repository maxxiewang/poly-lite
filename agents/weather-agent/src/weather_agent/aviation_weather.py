"""Direct HTTP ingestion for Aviation Weather Center METAR and TAF data."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable, Protocol

import httpx

from weather_agent.models import EvidenceItem, EvidencePackage, SUPPORTED_STATIONS
from weather_agent.profiles import StationProfile


AWC_BASE_URL = "https://aviationweather.gov"


@dataclass(frozen=True)
class FetchedRecords:
    records: list[dict[str, Any]]
    fetched_at: datetime


class RawWeatherStore(Protocol):
    def archive(
        self,
        *,
        source_type: str,
        station: str,
        record_key: str,
        observed_at: datetime,
        source_available_at: datetime,
        fetched_at: datetime,
        payload: dict[str, Any],
    ) -> None: ...


class AviationWeatherClient:
    """Small async client around the official AWC data endpoints."""

    def __init__(
        self,
        http_client: httpx.AsyncClient | None = None,
        *,
        base_url: str = AWC_BASE_URL,
        timeout_seconds: float = 15.0,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self._http_client = http_client
        self.base_url = base_url
        self.timeout_seconds = timeout_seconds
        self.clock = clock or (lambda: datetime.now(timezone.utc))

    async def _get(self, path: str, params: dict[str, str | int]) -> FetchedRecords:
        headers = {"Accept": "application/json", "User-Agent": "weather-agent/0.1"}
        if self._http_client is not None:
            response = await self._http_client.get(path, params=params, headers=headers)
        else:
            async with httpx.AsyncClient(
                base_url=self.base_url,
                timeout=self.timeout_seconds,
                follow_redirects=True,
            ) as client:
                response = await client.get(path, params=params, headers=headers)
        response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, list) or not all(
            isinstance(record, dict) for record in payload
        ):
            raise ValueError("AWC response must be a JSON array of objects")
        fetched_at = self.clock()
        if fetched_at.tzinfo is None:
            raise ValueError("client clock must return a timezone-aware datetime")
        return FetchedRecords(records=payload, fetched_at=fetched_at)

    async def fetch_metars(self, station: str, hours: int = 6) -> FetchedRecords:
        _validate_station(station)
        if not 1 <= hours <= 48:
            raise ValueError("METAR history must be between 1 and 48 hours")
        return await self._get(
            "/api/data/metar",
            {"ids": station, "format": "json", "hours": hours},
        )

    async def fetch_tafs(self, station: str) -> FetchedRecords:
        _validate_station(station)
        return await self._get(
            "/api/data/taf",
            {"ids": station, "format": "json", "metar": "false"},
        )


class AviationWeatherEvidenceProvider:
    """Convert direct API records into a frozen, traceable evidence package."""

    def __init__(
        self,
        client: AviationWeatherClient,
        raw_store: RawWeatherStore | None = None,
        *,
        metar_hours: int = 18,
    ) -> None:
        self.client = client
        self.raw_store = raw_store
        self.metar_hours = metar_hours

    async def collect(
        self, station: str, as_of: datetime, profile: StationProfile
    ) -> EvidencePackage:
        if station != profile.station:
            raise ValueError("station and profile must match")
        if as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")

        metars, tafs = await asyncio.gather(
            self.client.fetch_metars(station, self.metar_hours),
            self.client.fetch_tafs(station),
        )
        items: list[EvidenceItem] = []
        for record in metars.records:
            item = normalize_metar(record, metars.fetched_at)
            self._archive("METAR", item, metars.fetched_at, record)
            if item.available_at <= as_of:
                items.append(item)
        for record in tafs.records:
            item = normalize_taf(record, tafs.fetched_at)
            self._archive("TAF", item, tafs.fetched_at, record)
            if item.available_at <= as_of:
                items.append(item)

        items.sort(key=lambda item: (item.available_at, item.observed_at))
        return EvidencePackage(station=station, as_of=as_of, items=items)

    def _archive(
        self,
        source_type: str,
        item: EvidenceItem,
        fetched_at: datetime,
        payload: dict[str, Any],
    ) -> None:
        if self.raw_store is None:
            return
        self.raw_store.archive(
            source_type=source_type,
            station=item.values["station"],
            record_key=item.evidence_id,
            observed_at=item.observed_at,
            source_available_at=item.available_at,
            fetched_at=fetched_at,
            payload=payload,
        )


def normalize_metar(record: dict[str, Any], fetched_at: datetime) -> EvidenceItem:
    station = _record_station(record)
    # AWC reportTime may be rounded to the nominal top of hour while obsTime
    # preserves the actual METAR minute (for example KDAL HH:53). Prefer the
    # latter so receiptTime cannot appear to precede the observation.
    observed_at = _record_time(record, "obsTime", "reportTime")
    available_at = _record_time(record, "receiptTime", fallback=fetched_at)
    raw_report = str(record.get("rawOb") or "").strip()
    if not raw_report:
        raise ValueError("METAR record is missing rawOb")
    temperature = record.get("temp")
    summary = f"{station} METAR temperature={temperature!s} C; {raw_report}"
    return EvidenceItem(
        evidence_id=f"awc-metar:{station}:{_compact_time(observed_at)}",
        source="aviationweather.gov",
        source_group="surface_observation",
        observed_at=observed_at,
        available_at=available_at,
        summary=summary,
        values={
            "station": station,
            "temperature_c": temperature,
            "dewpoint_c": record.get("dewp"),
            "wind_direction": record.get("wdir"),
            "wind_speed": record.get("wspd"),
            "visibility": record.get("visib"),
            "altimeter_hpa": record.get("altim"),
            "weather": record.get("wxString"),
            "clouds": record.get("clouds") or [],
            "raw_report": raw_report,
            "source_receipt_at": available_at.isoformat(),
            "retrieved_at": fetched_at.isoformat(),
        },
    )


def normalize_taf(record: dict[str, Any], fetched_at: datetime) -> EvidenceItem:
    station = _record_station(record)
    issue_at = _record_time(record, "issueTime", "bulletinTime")
    available_at = _record_time(record, "dbPopTime", fallback=fetched_at)
    raw_report = str(record.get("rawTAF") or "").strip()
    if not raw_report:
        raise ValueError("TAF record is missing rawTAF")
    return EvidenceItem(
        evidence_id=f"awc-taf:{station}:{_compact_time(issue_at)}",
        source="aviationweather.gov",
        source_group="forecast_context",
        observed_at=issue_at,
        available_at=available_at,
        summary=f"{station} TAF issued at {issue_at.isoformat()}; {raw_report}",
        values={
            "station": station,
            "raw_report": raw_report,
            "valid_from": _optional_epoch_iso(record.get("validTimeFrom")),
            "valid_to": _optional_epoch_iso(record.get("validTimeTo")),
            "forecast_periods": record.get("fcsts") or [],
            "source_receipt_at": available_at.isoformat(),
            "retrieved_at": fetched_at.isoformat(),
        },
    )


def _validate_station(station: str) -> None:
    if station not in SUPPORTED_STATIONS:
        raise ValueError(f"unsupported station: {station}")


def _record_station(record: dict[str, Any]) -> str:
    station = str(record.get("icaoId") or "").upper()
    _validate_station(station)
    return station


def _record_time(
    record: dict[str, Any],
    primary: str,
    secondary: str | None = None,
    *,
    fallback: datetime | None = None,
) -> datetime:
    for key in (primary, secondary):
        if key and record.get(key) is not None:
            return _parse_timestamp(record[key])
    if fallback is None:
        raise ValueError(f"record is missing timestamp: {primary}")
    return fallback


def _parse_timestamp(value: Any) -> datetime:
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(value, tz=timezone.utc)
    if isinstance(value, str):
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            raise ValueError("source timestamp must be timezone-aware")
        return parsed
    raise ValueError(f"unsupported timestamp value: {value!r}")


def _compact_time(value: datetime) -> str:
    return value.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def _optional_epoch_iso(value: Any) -> str | None:
    return _parse_timestamp(value).isoformat() if value is not None else None
