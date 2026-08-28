"""Nearby-airport observations used to diagnose air-mass and boundary motion."""

from __future__ import annotations

import math
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from weather_agent.aviation_weather import AviationWeatherClient, RawWeatherStore, normalize_metar
from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.profiles import NeighborAirport, StationProfile


class NeighborMetarEvidenceProvider:
    """Collect neighbor METARs without treating them as settlement observations."""

    def __init__(
        self,
        client: AviationWeatherClient,
        raw_store: RawWeatherStore | None = None,
        *,
        hours: int = 3,
    ) -> None:
        self.client = client
        self.raw_store = raw_store
        self.hours = hours

    async def collect(
        self, station: str, as_of: datetime, profile: StationProfile
    ) -> EvidencePackage:
        if station != profile.station:
            raise ValueError("station and profile must match")
        if as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")
        neighbor_ids = [airport.station for airport in profile.neighbor_airports]
        if not neighbor_ids:
            return EvidencePackage(station=station, as_of=as_of, items=[])
        fetched = await self.client.fetch_metars_for_stations(
            neighbor_ids, self.hours
        )
        allowed = set(neighbor_ids)
        items: list[EvidenceItem] = []
        for record in fetched.records:
            item = normalize_metar(record, fetched.fetched_at)
            observed_station = str(item.values["station"])
            if observed_station not in allowed:
                continue
            if self.raw_store is not None:
                self.raw_store.archive(
                    source_type="NEIGHBOR_METAR",
                    station=observed_station,
                    record_key=item.evidence_id,
                    observed_at=item.observed_at,
                    source_available_at=item.available_at,
                    fetched_at=fetched.fetched_at,
                    payload=record,
                )
            if item.available_at <= as_of:
                items.append(
                    item.model_copy(
                        update={
                            "source_group": "neighbor_surface_observation",
                            "summary": (
                                f"Neighbor of {station}: {item.summary}; "
                                "not a settlement observation"
                            ),
                            "values": {
                                **item.values,
                                "focus_station": station,
                                "settlement_observation": False,
                            },
                        }
                    )
                )
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=sorted(items, key=lambda item: (item.available_at, item.observed_at)),
        )


class UpstreamSurfaceNetworkEnricher:
    """Select meteorological upstream stations and flag conservative boundaries."""

    def __init__(
        self,
        *,
        maximum_age_minutes: int = 90,
        upstream_sector_degrees: float = 70,
    ) -> None:
        self.maximum_age_minutes = maximum_age_minutes
        self.upstream_sector_degrees = upstream_sector_degrees

    def enrich(
        self, package: EvidencePackage, profile: StationProfile
    ) -> list[EvidenceItem]:
        focus = _latest_focus_observation(package)
        if focus is None:
            return []
        neighbor_profiles = {airport.station: airport for airport in profile.neighbor_airports}
        latest_neighbors = _latest_neighbor_observations(package, neighbor_profiles)
        if not latest_neighbors:
            return []

        focus_temperature = _number(focus.values.get("temperature_c"))
        focus_dewpoint = _number(focus.values.get("dewpoint_c"))
        focus_wind_direction = _number(focus.values.get("wind_direction"))
        focus_wind_speed = _number(focus.values.get("wind_speed"))
        rows: list[dict[str, Any]] = []
        for station, item in latest_neighbors.items():
            airport = neighbor_profiles[station]
            age_minutes = (package.as_of - item.observed_at).total_seconds() / 60
            bearing = _bearing_degrees(
                profile.latitude, profile.longitude, airport.latitude, airport.longitude
            )
            angular_offset = (
                _angular_difference(bearing, focus_wind_direction)
                if focus_wind_direction is not None
                and focus_wind_speed is not None
                and focus_wind_speed >= 2
                else None
            )
            temperature = _number(item.values.get("temperature_c"))
            dewpoint = _number(item.values.get("dewpoint_c"))
            wind_direction = _number(item.values.get("wind_direction"))
            rows.append(
                {
                    "station": station,
                    "observed_at": item.observed_at.isoformat(),
                    "age_minutes": round(age_minutes, 1),
                    "bearing_from_focus_deg": bearing,
                    "upstream_angular_offset_deg": angular_offset,
                    "is_fresh": age_minutes <= self.maximum_age_minutes,
                    "is_upstream": (
                        age_minutes <= self.maximum_age_minutes
                        and angular_offset is not None
                        and angular_offset <= self.upstream_sector_degrees
                    ),
                    "temperature_c": temperature,
                    "temperature_delta_vs_focus_c": (
                        round(temperature - focus_temperature, 1)
                        if temperature is not None and focus_temperature is not None
                        else None
                    ),
                    "dewpoint_c": dewpoint,
                    "dewpoint_delta_vs_focus_c": (
                        round(dewpoint - focus_dewpoint, 1)
                        if dewpoint is not None and focus_dewpoint is not None
                        else None
                    ),
                    "wind_direction_deg": wind_direction,
                    "wind_direction_delta_vs_focus_deg": (
                        _angular_difference(wind_direction, focus_wind_direction)
                        if wind_direction is not None and focus_wind_direction is not None
                        else None
                    ),
                    "wind_speed_kt": _number(item.values.get("wind_speed")),
                    "evidence_id": item.evidence_id,
                }
            )
        fresh = [row for row in rows if row["is_fresh"]]
        upstream = [row for row in fresh if row["is_upstream"]]
        usable_upstream = [
            row
            for row in upstream
            if isinstance(row.get("temperature_c"), (int, float))
        ]
        comparison_rows = usable_upstream or fresh
        boundary_rows = [row for row in comparison_rows if _boundary_signature(row)]
        warmer_rows = [
            row
            for row in comparison_rows
            if isinstance(row["temperature_delta_vs_focus_c"], (int, float))
            and row["temperature_delta_vs_focus_c"] >= 1.5
        ]
        values = {
            "station": package.station,
            "focus_observed_at": focus.observed_at.isoformat(),
            "focus_temperature_c": focus_temperature,
            "focus_dewpoint_c": focus_dewpoint,
            "focus_wind_direction_deg": focus_wind_direction,
            "focus_wind_speed_kt": focus_wind_speed,
            "wind_based_selection_available": bool(
                focus_wind_direction is not None
                and focus_wind_speed is not None
                and focus_wind_speed >= 2
            ),
            "fresh_station_count": len(fresh),
            "upstream_stations": [row["station"] for row in upstream],
            "usable_upstream_stations": [row["station"] for row in usable_upstream],
            "boundary_risk": "ELEVATED" if boundary_rows else "NOT_DETECTED",
            "boundary_supporting_stations": [row["station"] for row in boundary_rows],
            "warm_advection_support": "PRESENT" if warmer_rows else "NOT_DETECTED",
            "warm_supporting_stations": [row["station"] for row in warmer_rows],
            "neighbors": rows,
        }
        available_at = max([focus.available_at, *(item.available_at for item in latest_neighbors.values())])
        observed_at = max([focus.observed_at, *(item.observed_at for item in latest_neighbors.values())])
        return [
            EvidenceItem(
                evidence_id=(
                    f"upstream-surface-network:{package.station}:"
                    f"{package.as_of.strftime('%Y%m%dT%H%M%S%z')}"
                ),
                source="weather-agent/upstream-surface-network-v1",
                source_group="upstream_surface_network",
                observed_at=observed_at,
                available_at=available_at,
                summary=(
                    f"{package.station} nearby surface network: {len(fresh)} fresh stations; "
                    f"upstream={','.join(values['upstream_stations']) or 'unresolved'}; "
                    f"boundary risk={values['boundary_risk']}; "
                    f"warm support={values['warm_advection_support']}."
                ),
                values=values,
            )
        ]


def _latest_focus_observation(package: EvidencePackage) -> EvidenceItem | None:
    items = [item for item in package.items if item.source_group == "surface_observation"]
    return max(items, key=lambda item: item.observed_at) if items else None


def _latest_neighbor_observations(
    package: EvidencePackage, profiles: dict[str, NeighborAirport]
) -> dict[str, EvidenceItem]:
    latest: dict[str, EvidenceItem] = {}
    for item in package.items:
        if item.source_group != "neighbor_surface_observation":
            continue
        station = str(item.values.get("station") or "")
        if station not in profiles:
            continue
        if station not in latest or item.observed_at > latest[station].observed_at:
            latest[station] = item
    return latest


def _boundary_signature(row: dict[str, Any]) -> bool:
    temperature_delta = row.get("temperature_delta_vs_focus_c")
    dewpoint_delta = row.get("dewpoint_delta_vs_focus_c")
    wind_delta = row.get("wind_direction_delta_vs_focus_deg")
    return bool(
        isinstance(temperature_delta, (int, float))
        and temperature_delta <= -2
        and (
            isinstance(dewpoint_delta, (int, float)) and dewpoint_delta >= 1.5
            or isinstance(wind_delta, (int, float)) and wind_delta >= 45
        )
    )


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def _angular_difference(left: float, right: float) -> float:
    return round(abs((left - right + 180) % 360 - 180), 1)


def _bearing_degrees(
    latitude: float, longitude: float, target_latitude: float, target_longitude: float
) -> float:
    left = math.radians(latitude)
    right = math.radians(target_latitude)
    delta_longitude = math.radians(target_longitude - longitude)
    y = math.sin(delta_longitude) * math.cos(right)
    x = math.cos(left) * math.sin(right) - math.sin(left) * math.cos(right) * math.cos(delta_longitude)
    return round((math.degrees(math.atan2(y, x)) + 360) % 360, 1)
