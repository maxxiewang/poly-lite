"""IEM METAR/ASOS CSV adapter.

The IEM station identifier is intentionally separate from ICAO. Do not assume
that a station's ICAO, IATA, and IEM identifier are interchangeable.
"""

import csv
import io
import re
from datetime import datetime, timezone
from typing import Any, Iterable
from urllib.parse import urlencode

from ..contracts import MetarObservation
from ..storage import save_raw_artifact
from .http import fetch_bytes


ENDPOINT = "https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py"


def build_url(iem_station_id: str, start_utc: datetime, end_utc: datetime, network: str | None = None) -> str:
    if start_utc.tzinfo is None or end_utc.tzinfo is None:
        raise ValueError("start_utc and end_utc must be timezone-aware")
    params = [
        ("station", iem_station_id),
        ("sts", start_utc.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")),
        ("ets", end_utc.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")),
        ("data", "tmpf"),
        ("data", "dwpf"),
        ("data", "drct"),
        ("data", "sknt"),
        ("data", "skyc1"),
        ("data", "skyc2"),
        ("data", "skyc3"),
        ("data", "skyc4"),
        ("data", "wxcodes"),
        ("data", "metar"),
        ("tz", "UTC"),
        ("format", "onlycomma"),
        ("missing", "null"),
        ("trace", "null"),
    ]
    if network:
        params.append(("network", network))
    return f"{ENDPOINT}?{urlencode(params)}"


def parse_float(value: str | None) -> float | None:
    if value in (None, "", "null", "M"):
        return None
    try:
        return float(value)
    except ValueError:
        return None


def split_codes(value: str | None) -> tuple[str, ...]:
    if value in (None, "", "null", "M"):
        return ()
    return tuple(part.strip() for part in value.replace(";", ",").split(",") if part.strip())


METAR_TEMP_GROUP = re.compile(r"\s(M?\d{2})/(M?\d{2}|//)\s")


def parse_metar_temperature_group(raw_text: str) -> tuple[float | None, float | None]:
    """Extract the standard `TT/DD` temperature group from raw METAR text."""
    match = METAR_TEMP_GROUP.search(f" {raw_text} ")
    if not match:
        return None, None

    def parse_component(value: str) -> float | None:
        if value == "//":
            return None
        return -float(value[1:]) if value.startswith("M") else float(value)

    return parse_component(match.group(1)), parse_component(match.group(2))


def normalize_csv(content: str, station_icao: str) -> tuple[MetarObservation, ...]:
    rows = []
    for row in csv.DictReader(io.StringIO(content)):
        temp_f = parse_float(row.get("tmpf"))
        valid = row.get("valid")
        raw = row.get("metar")
        if not valid or not raw:
            continue
        raw_temp_c, raw_dewpoint_c = parse_metar_temperature_group(raw)
        if temp_f is None and raw_temp_c is None:
            continue
        observed_at = datetime.strptime(valid, "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)
        dewpoint_f = parse_float(row.get("dwpf"))
        wind_knots = parse_float(row.get("sknt"))
        cloud_codes = tuple(
            code
            for code in (row.get("skyc1"), row.get("skyc2"), row.get("skyc3"), row.get("skyc4"))
            if code not in (None, "", "null", "M")
        )
        rows.append(
            MetarObservation(
                station_icao=station_icao,
                observed_at_utc=observed_at,
                temperature_c=(temp_f - 32) * 5 / 9 if temp_f is not None else raw_temp_c,
                dewpoint_c=(dewpoint_f - 32) * 5 / 9 if dewpoint_f is not None else raw_dewpoint_c,
                wind_direction_deg=parse_float(row.get("drct")),
                wind_speed_mps=wind_knots * 0.514444 if wind_knots is not None else None,
                weather_codes=split_codes(row.get("wxcodes")),
                cloud_codes=cloud_codes,
                raw_text=raw,
            )
        )
    return tuple(sorted(rows, key=lambda item: item.observed_at_utc))


def fetch_observations(
    station_icao: str,
    iem_station_id: str,
    start_utc: datetime,
    end_utc: datetime,
    network: str | None = None,
) -> tuple[MetarObservation, ...]:
    url = build_url(iem_station_id, start_utc, end_utc, network=network)
    raw = fetch_bytes(url)
    save_raw_artifact("iem_asos", "csv", raw, url)
    return normalize_csv(raw.decode("utf-8"), station_icao)


def as_records(rows: Iterable[MetarObservation]) -> list[dict[str, Any]]:
    return [
        {
            "station_icao": row.station_icao,
            "observed_at_utc": row.observed_at_utc.isoformat(),
            "temperature_c": row.temperature_c,
            "dewpoint_c": row.dewpoint_c,
            "wind_direction_deg": row.wind_direction_deg,
            "wind_speed_mps": row.wind_speed_mps,
            "weather_codes": list(row.weather_codes),
            "cloud_codes": list(row.cloud_codes),
            "raw_text": row.raw_text,
        }
        for row in rows
    ]
