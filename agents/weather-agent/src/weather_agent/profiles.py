"""Versioned station-specific analysis knowledge."""

from __future__ import annotations

import json
from importlib.resources import files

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
    ncei_station_id: str
    policy_version: str
    climate_notes: list[str] = Field(default_factory=list)
    priority_mechanisms: list[str] = Field(default_factory=list)
    minimum_evidence_groups: list[str] = Field(default_factory=list)
    minimum_evidence_products: dict[str, list[str]] = Field(default_factory=dict)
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
