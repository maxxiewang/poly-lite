"""Canonical records shared by all source adapters.

All timestamps must be timezone-aware UTC datetimes. Source adapters own the
work of parsing provider-specific payloads into these contracts.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Optional


def require_utc(value: datetime, field_name: str) -> None:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError(f"{field_name} must be timezone-aware UTC")
    if value.utcoffset().total_seconds() != 0:
        raise ValueError(f"{field_name} must be expressed in UTC")


@dataclass(frozen=True)
class MetarObservation:
    station_icao: str
    observed_at_utc: datetime
    temperature_c: float
    raw_text: str
    dewpoint_c: Optional[float] = None
    weather_codes: tuple[str, ...] = ()
    cloud_codes: tuple[str, ...] = ()
    wind_direction_deg: Optional[float] = None
    wind_speed_mps: Optional[float] = None

    def __post_init__(self) -> None:
        require_utc(self.observed_at_utc, "observed_at_utc")
        if not self.station_icao:
            raise ValueError("station_icao is required")


@dataclass(frozen=True)
class NwpForecastPoint:
    provider: str
    model: str
    station_icao: str
    run_initialized_at_utc: datetime
    run_available_at_utc: datetime
    valid_at_utc: datetime
    temperature_2m_c: float
    cloud_cover_pct: Optional[float] = None
    precipitation_mm: Optional[float] = None
    wind_speed_mps: Optional[float] = None

    def __post_init__(self) -> None:
        require_utc(self.run_initialized_at_utc, "run_initialized_at_utc")
        require_utc(self.run_available_at_utc, "run_available_at_utc")
        require_utc(self.valid_at_utc, "valid_at_utc")
        if self.run_available_at_utc < self.run_initialized_at_utc:
            raise ValueError("run_available_at_utc cannot precede run_initialized_at_utc")
        if not self.provider or not self.model or not self.station_icao:
            raise ValueError("provider, model and station_icao are required")


@dataclass(frozen=True)
class DecisionSnapshot:
    station_icao: str
    decision_at_utc: datetime
    metar_rows: tuple[MetarObservation, ...]
    nwp_rows: tuple[NwpForecastPoint, ...]

    def __post_init__(self) -> None:
        require_utc(self.decision_at_utc, "decision_at_utc")

