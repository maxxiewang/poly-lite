"""Direct HTTP ingestion for Aviation Weather Center METAR and TAF data."""

from __future__ import annotations

import asyncio
import random
import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from math import ceil
from typing import Any, Awaitable, Callable, Protocol

import httpx

from weather_agent.models import EvidenceItem, EvidencePackage, SUPPORTED_STATIONS
from weather_agent.profiles import StationProfile
from weather_agent.jaxa_resilience import (
    RETRYABLE_HTTP_STATUS,
    RetryBudget,
    is_retryable_transport_error,
    retry_after_seconds,
)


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

    def load_payloads(
        self,
        *,
        source_type: str,
        station: str,
        start_at: datetime,
        end_at: datetime,
    ) -> list[dict[str, Any]]: ...

    def archive_fetch_window(
        self,
        *,
        source_type: str,
        station: str,
        window_start: datetime,
        window_end: datetime,
        fetched_at: datetime,
    ) -> None: ...

    def latest_covered_end(
        self,
        *,
        source_type: str,
        station: str,
        required_start: datetime,
        requested_end: datetime,
    ) -> datetime | None: ...


class AviationWeatherClient:
    """Small async client around the official AWC data endpoints."""

    def __init__(
        self,
        http_client: httpx.AsyncClient | None = None,
        *,
        base_url: str = AWC_BASE_URL,
        timeout_seconds: float = 15.0,
        max_attempts: int = 5,
        retry_backoff_seconds: float = 2.0,
        max_retry_delay_seconds: float = 30.0,
        max_in_flight_requests: int = 1,
        clock: Callable[[], datetime] | None = None,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
        random_source: Callable[[], float] = random.random,
    ) -> None:
        if max_attempts < 1:
            raise ValueError("AWC max_attempts must be positive")
        if max_retry_delay_seconds < 0:
            raise ValueError("AWC max retry delay cannot be negative")
        if max_in_flight_requests < 1:
            raise ValueError("AWC max in-flight requests must be positive")
        self._http_client = http_client
        self.base_url = base_url
        self.timeout_seconds = timeout_seconds
        self.max_attempts = max_attempts
        self.retry_backoff_seconds = retry_backoff_seconds
        self.max_retry_delay_seconds = max_retry_delay_seconds
        self.clock = clock or (lambda: datetime.now(timezone.utc))
        self._sleep = sleep
        self._random_source = random_source
        # AWC applies rate limits across endpoints.  The API service shares one
        # client among concurrent weather tasks, so this gate prevents a METAR,
        # TAF and historical-analogue burst from immediately re-triggering 429.
        self._request_semaphore = asyncio.Semaphore(max_in_flight_requests)

    async def _get(self, path: str, params: dict[str, str | int]) -> FetchedRecords:
        headers = {"Accept": "application/json", "User-Agent": "weather-agent/0.1"}
        retry_budget = RetryBudget(self.max_attempts - 1)
        async with self._request_semaphore:
            if self._http_client is not None:
                response = await self._request_with_retry(
                    self._http_client,
                    path,
                    params=params,
                    headers=headers,
                    retry_budget=retry_budget,
                )
            else:
                async with httpx.AsyncClient(
                    base_url=self.base_url,
                    timeout=self.timeout_seconds,
                    follow_redirects=True,
                ) as client:
                    response = await self._request_with_retry(
                        client,
                        path,
                        params=params,
                        headers=headers,
                        retry_budget=retry_budget,
                    )
        payload = [] if response.status_code == 204 else response.json()
        if not isinstance(payload, list) or not all(
            isinstance(record, dict) for record in payload
        ):
            raise ValueError("AWC response must be a JSON array of objects")
        fetched_at = self.clock()
        if fetched_at.tzinfo is None:
            raise ValueError("client clock must return a timezone-aware datetime")
        return FetchedRecords(records=payload, fetched_at=fetched_at)

    async def _request_with_retry(
        self,
        client: httpx.AsyncClient,
        path: str,
        *,
        params: dict[str, str | int],
        headers: dict[str, str],
        retry_budget: RetryBudget,
    ) -> httpx.Response:
        last_error: Exception | None = None
        for attempt in range(1, self.max_attempts + 1):
            response: httpx.Response | None = None
            try:
                response = await client.get(path, params=params, headers=headers)
                content_type = response.headers.get("content-type", "").lower()
                if response.status_code in RETRYABLE_HTTP_STATUS:
                    last_error = httpx.HTTPStatusError(
                        f"retryable AWC HTTP {response.status_code}",
                        request=response.request,
                        response=response,
                    )
                elif "text/html" in content_type:
                    last_error = ValueError("AWC endpoint returned an HTML error page")
                else:
                    response.raise_for_status()
                    return response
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
                if not await self._prepare_retry(attempt, retry_budget, response):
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
        await self._sleep(min(self.max_retry_delay_seconds, max(0.0, delay)))
        return True

    async def fetch_metars(self, station: str, hours: int = 6) -> FetchedRecords:
        return await self.fetch_metars_for_stations([station], hours)

    async def fetch_metars_for_stations(
        self, stations: list[str], hours: int = 6
    ) -> FetchedRecords:
        if not stations or len(stations) > 20:
            raise ValueError("METAR station list must contain between 1 and 20 stations")
        normalized = [station.upper() for station in stations]
        for station in normalized:
            _validate_icao(station)
        if not 1 <= hours <= 48:
            raise ValueError("METAR history must be between 1 and 48 hours")
        return await self._get(
            "/api/data/metar",
            {"ids": ",".join(normalized), "format": "json", "hours": hours},
        )

    async def fetch_metars_ending_at(
        self,
        station: str,
        *,
        end_at: datetime,
        hours: int,
    ) -> FetchedRecords:
        """Fetch a bounded historical window ending at an explicit UTC instant."""
        _validate_station(station)
        if end_at.tzinfo is None:
            raise ValueError("historical METAR end_at must be timezone-aware")
        if not 1 <= hours <= 120:
            raise ValueError("historical METAR chunk must be between 1 and 120 hours")
        end_utc = end_at.astimezone(timezone.utc)
        return await self._get(
            "/api/data/metar",
            {
                "ids": station,
                "format": "json",
                "hours": hours,
                "date": end_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
            },
        )

    async def fetch_metar_history(
        self,
        station: str,
        *,
        start_at: datetime,
        end_at: datetime,
        chunk_hours: int = 72,
    ) -> FetchedRecords:
        """Fetch and de-duplicate a history span using small AWC result windows.

        AWC caps most endpoint responses at 400 records. Splitting the span keeps
        half-hourly stations below that cap and also makes retries bounded.
        """
        _validate_station(station)
        if start_at.tzinfo is None or end_at.tzinfo is None:
            raise ValueError("historical METAR bounds must be timezone-aware")
        start_utc = start_at.astimezone(timezone.utc)
        end_utc = end_at.astimezone(timezone.utc)
        if end_utc <= start_utc:
            raise ValueError("historical METAR end_at must be after start_at")
        if not 1 <= chunk_hours <= 120:
            raise ValueError("historical METAR chunk_hours must be between 1 and 120")
        if end_utc - start_utc > timedelta(days=30):
            raise ValueError("historical METAR span cannot exceed 30 days")

        records_by_key: dict[tuple[str, str], dict[str, Any]] = {}
        fetched_at: datetime | None = None
        cursor = end_utc
        while cursor > start_utc:
            hours = min(
                chunk_hours,
                ceil((cursor - start_utc).total_seconds() / 3600),
            )
            batch = await self.fetch_metars_ending_at(
                station,
                end_at=cursor,
                hours=hours,
            )
            fetched_at = (
                batch.fetched_at
                if fetched_at is None
                else max(fetched_at, batch.fetched_at)
            )
            for record in batch.records:
                observed = _record_time(record, "obsTime", "reportTime")
                if not start_utc <= observed <= end_utc:
                    continue
                raw = str(record.get("rawOb") or "")
                records_by_key[(observed.isoformat(), raw)] = record
            cursor -= timedelta(hours=hours)

        return FetchedRecords(
            records=[
                records_by_key[key]
                for key in sorted(records_by_key)
            ],
            fetched_at=fetched_at or self.clock(),
        )

    async def fetch_tafs(self, station: str) -> FetchedRecords:
        _validate_station(station)
        return await self._get(
            "/api/data/taf",
            {"ids": station, "format": "json", "metar": "false"},
        )

    async def fetch_tafs_at(
        self, station: str, *, at: datetime
    ) -> FetchedRecords:
        """Fetch the TAF selected by AWC for an explicit historical issue time."""
        _validate_station(station)
        if at.tzinfo is None:
            raise ValueError("historical TAF at must be timezone-aware")
        at_utc = at.astimezone(timezone.utc)
        return await self._get(
            "/api/data/taf",
            {
                "ids": station,
                "format": "json",
                "metar": "false",
                "time": "issue",
                "date": at_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
            },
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
    source_receipt_at = _record_time(record, "receiptTime", fallback=fetched_at)
    # AWC occasionally exposes a receipt timestamp a few minutes before the
    # decoded observation time. Never let that inconsistency create impossible
    # evidence chronology; retain the source value separately for audit.
    available_at = max(observed_at, source_receipt_at)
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
            "source_receipt_at": source_receipt_at.isoformat(),
            "availability_adjusted_to_observation": source_receipt_at < observed_at,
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
    forecast_periods = normalize_taf_periods(record.get("fcsts") or [])
    temperature_highs = parse_taf_temperature_highs(raw_report, issue_at)
    report_type = taf_report_type(raw_report)
    hazard_codes = sorted(
        {
            hazard
            for period in forecast_periods
            for hazard in period["hazard_codes"]
        }
    )
    return EvidenceItem(
        evidence_id=f"awc-taf:{station}:{_compact_time(issue_at)}",
        source="aviationweather.gov",
        source_group="forecast_context",
        observed_at=issue_at,
        available_at=available_at,
        summary=(
            f"{station} TAF issued at {issue_at.isoformat()}; "
            f"{len(forecast_periods)} structured periods; "
            f"hazards={','.join(hazard_codes) if hazard_codes else 'none'}; {raw_report}"
        ),
        values={
            "station": station,
            "raw_report": raw_report,
            "valid_from": _optional_epoch_iso(record.get("validTimeFrom")),
            "valid_to": _optional_epoch_iso(record.get("validTimeTo")),
            "forecast_periods": forecast_periods,
            "hazard_codes": hazard_codes,
            "report_type": report_type,
            "temperature_highs": temperature_highs,
            "source_receipt_at": available_at.isoformat(),
            "retrieved_at": fetched_at.isoformat(),
        },
    )


def normalize_taf_periods(periods: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Turn AWC decoded periods into stable, mechanism-oriented records."""
    normalized: list[dict[str, Any]] = []
    for period in periods:
        if not isinstance(period, dict):
            continue
        start = _optional_epoch_iso(period.get("timeFrom"))
        end = _optional_epoch_iso(period.get("timeTo"))
        if start is None or end is None:
            continue
        weather = str(period.get("wxString") or "").upper()
        clouds = period.get("clouds") if isinstance(period.get("clouds"), list) else []
        hazard_codes: list[str] = []
        if "TS" in weather or any(
            isinstance(cloud, dict) and str(cloud.get("type") or "").upper() == "CB"
            for cloud in clouds
        ):
            hazard_codes.append("CONVECTION")
        if any(token in weather for token in ("RA", "SN", "DZ", "PL", "GR", "GS")):
            hazard_codes.append("PRECIPITATION")
        if any(
            isinstance(cloud, dict)
            and str(cloud.get("cover") or "").upper() in {"BKN", "OVC", "VV"}
            for cloud in clouds
        ):
            hazard_codes.append("HEATING_LIMITING_CLOUD")
        wind_speed = _optional_number(period.get("wspd"))
        wind_gust = _optional_number(period.get("wgst"))
        if (wind_gust is not None and wind_gust >= 20) or (
            wind_speed is not None and wind_speed >= 20
        ):
            hazard_codes.append("STRONG_WIND")
        change_type = str(period.get("fcstChange") or "BASE").upper()
        if change_type in {"TEMPO", "PROB", "BECMG", "FM"}:
            hazard_codes.append("CHANGE_WINDOW")
        normalized.append(
            {
                "start": start,
                "end": end,
                "becoming_at": _optional_epoch_iso(period.get("timeBec")),
                "change_type": change_type,
                "probability_pct": _optional_number(period.get("probability")),
                "wind_direction_deg": _optional_number(period.get("wdir")),
                "wind_speed_kt": wind_speed,
                "wind_gust_kt": wind_gust,
                "visibility_sm": period.get("visib"),
                "weather": weather or None,
                "clouds": clouds,
                "hazard_codes": hazard_codes,
            }
        )
    return normalized


def taf_report_type(raw_report: str) -> str:
    normalized = raw_report.upper()
    if re.search(r"\bCNL\b", normalized):
        return "CNL"
    if re.search(r"\bCOR\b", normalized):
        return "COR"
    if re.search(r"\bAMD\b", normalized):
        return "AMD"
    return "NORMAL"


def parse_taf_temperature_highs(
    raw_report: str, issue_at: datetime
) -> list[dict[str, Any]]:
    """Parse optional ICAO TX groups while preserving their UTC validity time."""
    highs: list[dict[str, Any]] = []
    pattern = re.compile(r"\bTX(M?\d{2})/(\d{2})(\d{2})Z\b", re.IGNORECASE)
    for match in pattern.finditer(raw_report):
        raw_temperature = match.group(1).upper()
        temperature_c = (
            -float(raw_temperature[1:])
            if raw_temperature.startswith("M")
            else float(raw_temperature)
        )
        valid_at = _resolve_taf_day_hour(
            issue_at, int(match.group(2)), int(match.group(3))
        )
        highs.append(
            {
                "temperature_c": temperature_c,
                "valid_at": valid_at.isoformat(),
            }
        )
    return highs


def _resolve_taf_day_hour(reference: datetime, day: int, hour: int) -> datetime:
    reference_utc = reference.astimezone(timezone.utc)
    candidates: list[datetime] = []
    for month_offset in (-1, 0, 1):
        month_index = reference_utc.year * 12 + reference_utc.month - 1 + month_offset
        year, zero_based_month = divmod(month_index, 12)
        month = zero_based_month + 1
        try:
            candidates.append(datetime(year, month, day, hour, tzinfo=timezone.utc))
        except ValueError:
            continue
    if not candidates:
        raise ValueError("TAF TX group has no valid calendar timestamp")
    return min(candidates, key=lambda value: abs(value - reference_utc))


def _validate_station(station: str) -> None:
    if station not in SUPPORTED_STATIONS:
        raise ValueError(f"unsupported station: {station}")


def _record_station(record: dict[str, Any]) -> str:
    station = str(record.get("icaoId") or "").upper()
    _validate_icao(station)
    return station


def _validate_icao(station: str) -> None:
    if not re.fullmatch(r"[A-Z0-9]{4}", station.upper()):
        raise ValueError(f"invalid ICAO station: {station}")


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


def _optional_number(value: Any) -> float | None:
    return float(value) if isinstance(value, (int, float)) else None
