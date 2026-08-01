"""Shared parsing and conversion helpers for ZBAA observations."""

from __future__ import annotations

import hashlib
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional


RAW_TEMPERATURE = re.compile(r"^(M?\d{2})/(M?\d{2}|//)$")
CLOUD_OKTAS = {
    "CLR": 0,
    "SKC": 0,
    "NSC": 0,
    "NCD": 0,
    "FEW": 2,
    "SCT": 4,
    "BKN": 6,
    "OVC": 8,
    "VV": 8,
}


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def parse_timestamp(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(
        timezone.utc
    )


def optional_float(value: Optional[str]) -> Optional[float]:
    if value is None or not value.strip():
        return None
    try:
        return float(value)
    except ValueError:
        return None


def fahrenheit_to_celsius(value: Optional[float]) -> Optional[float]:
    if value is None:
        return None
    return (value - 32.0) * 5.0 / 9.0


def knots_to_mps(value: Optional[float]) -> Optional[float]:
    if value is None:
        return None
    return value * 0.514444


def inches_hg_to_hpa(value: Optional[float]) -> Optional[float]:
    if value is None:
        return None
    return value * 33.8638866667


def raw_qnh_hpa(raw: str) -> Optional[float]:
    """Parse QNH, including malformed whitespace inserted inside Qdddd."""
    match = re.search(
        r"(?:^|\s)Q\s*(\d)\s*(\d)\s*(\d)\s*(\d)(?=\s|$)",
        (raw or "").upper(),
    )
    if match is None:
        return None
    value = float("".join(match.groups()))
    return value if 950.0 <= value <= 1050.0 else None


def miles_to_metres(value: Optional[float]) -> Optional[float]:
    if value is None:
        return None
    return value * 1609.344


def signed_metar_temperature(token: str) -> float:
    if token.startswith("M"):
        return -float(token[1:])
    return float(token)


def raw_temperature_c(raw_metar: str) -> Optional[float]:
    for token in raw_metar.split():
        match = RAW_TEMPERATURE.fullmatch(token)
        if match:
            return signed_metar_temperature(match.group(1))
    return None


def cloud_features(row: dict[str, str]) -> tuple[Optional[int], Optional[float]]:
    covers: list[int] = []
    ceilings: list[float] = []
    for index in range(1, 5):
        code = (row.get(f"skyc{index}") or "").upper()
        height = optional_float(row.get(f"skyl{index}"))
        if code in CLOUD_OKTAS:
            covers.append(CLOUD_OKTAS[code])
        if code in {"BKN", "OVC", "VV"} and height is not None:
            ceilings.append(height)
    cover = max(covers) if covers else None
    ceiling = min(ceilings) if ceilings else None
    return cover, ceiling


def weather_flags(weather_codes: str) -> dict[str, int]:
    codes = weather_codes.upper().split()
    joined = " ".join(codes)
    return {
        "has_precipitation": int(
            any(code in joined for code in ("RA", "DZ", "SN", "SG", "PL", "GR"))
        ),
        "has_thunderstorm": int("TS" in joined),
        "has_fog_mist_haze": int(
            any(code in joined for code in ("FG", "BR", "HZ", "FU"))
        ),
        "has_snow": int(any(code in joined for code in ("SN", "SG", "PL"))),
        "has_dust_sand": int(any(code in joined for code in ("DU", "SA", "DS", "SS"))),
    }


def rounded(value: Optional[float], digits: int = 3) -> str:
    if value is None:
        return ""
    return f"{value:.{digits}f}"
