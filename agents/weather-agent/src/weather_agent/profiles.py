"""Versioned station-specific analysis knowledge."""

from __future__ import annotations

import json
from importlib.resources import files
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from weather_agent.models import SUPPORTED_STATIONS


class NeighborAirport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station: str = Field(min_length=4, max_length=4)
    latitude: float
    longitude: float


class StationProfile(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station: str
    name: str
    timezone: str
    latitude: float
    longitude: float
    elevation_m: float | None = None
    ncei_station_id: str
    policy_version: str
    decision_architecture: Literal[
        "single_analyst", "hot_cold_debate", "scientific_threshold_debate"
    ] = (
        "single_analyst"
    )
    polymarket_city_name: str | None = None
    nwp_required_for_trade: bool = False
    baseline_anchor_local_hour: int = Field(default=5, ge=0, le=22)
    himawari_supported: bool = True
    satellite_provider: Literal["himawari", "meteosat", "goes"] = "himawari"
    expected_peak_local_hour_median: int | None = Field(default=None, ge=0, le=23)
    dry_heating_dewpoint_depression_c: float | None = Field(default=None, ge=0)
    wind_shift_watch_degrees: float = Field(default=60, ge=0, le=180)
    radar_site: str | None = None
    radar_latitude: float | None = None
    radar_longitude: float | None = None
    radar_range_km: float | None = Field(default=None, gt=0)
    climate_notes: list[str] = Field(default_factory=list)
    priority_mechanisms: list[str] = Field(default_factory=list)
    minimum_evidence_groups: list[str] = Field(default_factory=list)
    minimum_evidence_products: dict[str, list[str]] = Field(default_factory=dict)
    allowed_data_quality_statuses_by_group: dict[str, list[str]] = Field(
        default_factory=dict
    )
    allow_clear_sky_clot_substitution: bool = False
    minimum_semantic_success_groups: list[str] = Field(default_factory=list)
    conditional_semantic_success_groups: list[str] = Field(default_factory=list)
    neighbor_airports: list[NeighborAirport] = Field(default_factory=list)


class StationProfileRepository:
    """Load bundled JSON profiles; changes are code-reviewed and versioned."""

    def load(self, station: str) -> StationProfile:
        station = station.upper()
        if station not in SUPPORTED_STATIONS:
            raise ValueError(f"unsupported station: {station}")
        resource = files("weather_agent").joinpath("stations", f"{station}.json")
        profile = StationProfile.model_validate(json.loads(resource.read_text("utf-8")))
        if profile.station != station:
            raise ValueError(f"profile identity mismatch for {station}")
        return profile
