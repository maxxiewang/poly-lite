"""Bounded ECMWF IFS Open Data background, with source-time and GRIB checks.

This is optional forecast guidance. Nearest grid points are not airport
observations, and accumulated solar energy is not instantaneous surface SWR.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Callable
from uuid import uuid4

import httpx

from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.profiles import StationProfile


ROOT = "https://data.ecmwf.int/forecasts"
FIELDS = {("2t", "sfc", ""): "temperature_2m_c",
          ("10u", "sfc", ""): "wind_10m_u_m_s",
          ("10v", "sfc", ""): "wind_10m_v_m_s",
          ("tcc", "sfc", ""): "total_cloud_fraction",
          ("ssrd", "sfc", ""): "solar_energy_since_run_j_m2",
          ("t", "pl", "850"): "temperature_850hpa_c",
          ("u", "pl", "850"): "wind_850hpa_u_m_s",
          ("v", "pl", "850"): "wind_850hpa_v_m_s"}


def source_available_at(headers: httpx.Headers, as_of: datetime) -> datetime:
    value = headers.get("last-modified")
    if not value:
        raise ValueError("NWP source lacks a verifiable Last-Modified publication time")
    available = parsedate_to_datetime(value)
    if available.tzinfo is None or available > as_of:
        raise ValueError("NWP source was not available at the frozen time")
    return available


def decode_point(message: bytes, profile: StationProfile, run_at: datetime, step: int, param: str) -> dict:
    import eccodes

    handle = eccodes.codes_new_from_message(message)
    try:
        actual_run = str(eccodes.codes_get(handle, "dataDate")) + f"{int(eccodes.codes_get(handle, 'dataTime')):04d}"
        if actual_run != run_at.strftime("%Y%m%d%H%M"):
            raise ValueError("NWP GRIB run does not match the selected run")
        if int(eccodes.codes_get(handle, "endStep")) != step:
            raise ValueError("NWP GRIB lead time does not match its index")
        if str(eccodes.codes_get(handle, "shortName")) != param:
            raise ValueError("NWP GRIB parameter does not match its index")
        if param in {"t", "u", "v"} and (
                str(eccodes.codes_get(handle, "typeOfLevel")) != "isobaricInhPa"
                or int(eccodes.codes_get(handle, "level")) != 850):
            raise ValueError("NWP GRIB pressure level does not match its index")
        nearest = eccodes.codes_grib_find_nearest(handle, profile.latitude, profile.longitude % 360, npoints=1)[0]
        value = float(nearest["value"])
        import math
        if not math.isfinite(value) or value == eccodes.codes_get(handle, "missingValue"):
            raise ValueError("NWP airport grid cell is missing")
        if param in {"t", "2t"}:
            value -= 273.15
        return {"value": round(value, 3), "grid_latitude": float(nearest["lat"]),
                "grid_longitude": float(nearest["lon"]), "distance_km": round(float(nearest["distance"]), 2),
                "grib_units": str(eccodes.codes_get(handle, "units"))}
    finally:
        eccodes.codes_release(handle)


class EcmwfBackgroundProvider:
    def __init__(self, archive: Path, *, timeout_seconds: float = 75,
                 max_steps: int = 3, max_bytes: int = 64 * 1024 * 1024,
                 transport: httpx.AsyncBaseTransport | None = None,
                 decoder: Callable = decode_point):
        if not 1 <= max_steps <= 8 or timeout_seconds <= 0 or max_bytes <= 0:
            raise ValueError("invalid NWP collection budget")
        self.archive = Path(archive)
        self.timeout_seconds = timeout_seconds
        self.max_steps = max_steps
        self.max_bytes = max_bytes
        self.transport = transport
        self.decoder = decoder

    async def collect(self, station: str, as_of: datetime, profile: StationProfile) -> EvidencePackage:
        if station != profile.station or as_of.tzinfo is None:
            raise ValueError("NWP requires matching station and aware as_of")
        return await asyncio.wait_for(self._collect(station, as_of, profile), self.timeout_seconds)

    async def _collect(self, station, as_of, profile):
        # Scheduling prior only. HTTP Last-Modified is checked independently;
        # initialization time is never treated as publication time.
        prior = as_of.astimezone(timezone.utc) - timedelta(hours=8)
        run = prior.replace(hour=(prior.hour // 12) * 12, minute=0, second=0, microsecond=0)
        first_step = max(0, int((as_of - run).total_seconds() // 10800) * 3)
        steps = list(range(first_step, first_step + self.max_steps * 3, 3))
        identity = f"{station}-{run:%Y%m%d%H}-{first_step}-{self.max_steps}"
        cache = self.archive / f"{identity}.json"
        if cache.exists():
            item = EvidenceItem.model_validate_json(cache.read_text(encoding="utf-8"))
            if (item.available_at <= as_of and item.values.get("station") == station
                    and item.values.get("station_coordinates") == [profile.latitude, profile.longitude]):
                return EvidencePackage(station=station, as_of=as_of, items=[item])
        rows = []
        records = []
        publication_times = []
        missing = []
        spent = 0
        semaphore = asyncio.Semaphore(3)
        async with httpx.AsyncClient(transport=self.transport, timeout=20, follow_redirects=False) as client:
            for step in steps:
                stem = f"{ROOT}/{run:%Y%m%d}/{run:%H}z/ifs/0p25/oper/{run:%Y%m%d%H}0000-{step}h-oper-fc"
                async with client.stream("GET", stem + ".index") as response:
                    response.raise_for_status()
                    published = source_available_at(response.headers, as_of)
                    if published < run:
                        raise ValueError("NWP publication time precedes model initialization")
                    chunks = bytearray()
                    async for chunk in response.aiter_bytes():
                        chunks.extend(chunk)
                        if len(chunks) > 2 * 1024 * 1024:
                            raise ValueError("NWP index exceeds size budget")
                    index = [json.loads(line) for line in bytes(chunks).splitlines() if line.strip()]
                selected = []
                seen = set()
                for entry in index:
                    key = (str(entry.get("param")), str(entry.get("levtype")), str(entry.get("levelist") or ""))
                    if key not in FIELDS:
                        continue
                    if key in seen:
                        raise ValueError("NWP index contains duplicate parameter/level")
                    seen.add(key)
                    offset, length = int(entry["_offset"]), int(entry["_length"])
                    if offset < 0 or not 0 < length <= 8 * 1024 * 1024:
                        raise ValueError("NWP index contains an invalid GRIB range")
                    spent += length
                    if spent > self.max_bytes:
                        raise ValueError("NWP byte budget exhausted")
                    selected.append((key, offset, length))
                missing.extend(f"{step}h:{FIELDS[key]}" for key in FIELDS if key not in seen)

                async def retrieve(selection):
                    key, offset, length = selection
                    async with semaphore, client.stream("GET", stem + ".grib2",
                            headers={"Range": f"bytes={offset}-{offset + length - 1}"}) as response:
                        if response.status_code != 206:
                            raise ValueError("NWP server did not honor the bounded byte range")
                        if not response.headers.get("content-range", "").startswith(f"bytes {offset}-{offset + length - 1}/"):
                            raise ValueError("NWP response returned a different GRIB range")
                        available = max(published, source_available_at(response.headers, as_of))
                        data = bytearray()
                        async for chunk in response.aiter_bytes():
                            data.extend(chunk)
                            if len(data) > length:
                                raise ValueError("NWP response exceeded its GRIB range")
                    if len(data) != length:
                        raise ValueError("NWP GRIB range was incomplete")
                    digest = hashlib.sha256(data).hexdigest()
                    point = self.decoder(bytes(data), profile, run, step, key[0])
                    self._write(self.archive / "grib" / f"{digest}.grib2", bytes(data))
                    return key, point, available, {"url": stem + ".grib2", "offset": offset,
                        "length": length, "sha256": digest, "parameter": key[0], "level": key[2]}

                tasks = [asyncio.create_task(retrieve(entry)) for entry in selected]
                try:
                    results = await asyncio.gather(*tasks)
                except BaseException:
                    for task in tasks:
                        task.cancel()
                    await asyncio.gather(*tasks, return_exceptions=True)
                    raise
                row = {"valid_at": (run + timedelta(hours=step)).isoformat(), "lead_hours": step, "fields": {}}
                for key, point, available, record in results:
                    row["fields"][FIELDS[key]] = point
                    publication_times.append(available)
                    records.append(record)
                rows.append(row)
        if not publication_times:
            raise ValueError("NWP index contained no registered background fields")
        item = EvidenceItem(evidence_id=f"ecmwf-ifs-background:{identity}", source="ECMWF IFS Open Data",
            source_group="nwp_background", observed_at=run, available_at=max(publication_times),
            summary=f"{station} ECMWF IFS forecast grid background, run {run.isoformat()}, {len(rows)} lead times; forecast guidance only.",
            values={"station": station, "provider": "ECMWF IFS Open Data", "run_at": run.isoformat(),
                "station_coordinates": [profile.latitude, profile.longitude],
                "grid_resolution_degrees": 0.25, "point_series": rows, "source_records": records,
                "missing_fields": missing, "data_quality_status": "PARTIAL" if missing else "COMPLETE",
                "limitations": [
                    "Forecast grid values are not direct airport observations or calibrated airport threshold probabilities.",
                    "Nearest grid elevation/coastal representation can differ from the station; no lapse-rate correction was applied.",
                    "Pressure-level fields may be below terrain; no vertical-mixing or advection rate is inferred automatically.",
                    "SSRD is accumulated J/m2 since the model run, not instantaneous measured W/m2.",
                    "Three-hour samples and the bounded forecast horizon do not resolve all intra-hour or later-day maxima.",
                ]})
        self._write(cache, item.model_dump_json().encode("utf-8"))
        return EvidencePackage(station=station, as_of=as_of, items=[item])

    @staticmethod
    def _write(path: Path, content: bytes):
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_name(path.name + f".{uuid4().hex}.tmp")
        try:
            temporary.write_bytes(content)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)
