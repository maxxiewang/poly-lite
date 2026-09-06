"""Provider-neutral scalar surface-radiation evidence."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import Enum
from hashlib import sha256
import json
from statistics import mean

from weather_agent.models import EvidenceItem


class RadiationEvidenceClass(str, Enum):
    GROUND_OBSERVATION = "GROUND_OBSERVATION"
    SATELLITE_RETRIEVAL = "SATELLITE_RETRIEVAL"
    MODEL_ANALYSIS = "MODEL_ANALYSIS"
    MODEL_FORECAST = "MODEL_FORECAST"


class RadiationSpatialMethod(str, Enum):
    DIRECT_POINT = "DIRECT_POINT"
    QUALITY_CONTROLLED_NEIGHBORHOOD = "QUALITY_CONTROLLED_NEIGHBORHOOD"
    MODEL_GRID_INTERPOLATION = "MODEL_GRID_INTERPOLATION"


@dataclass(frozen=True)
class SurfaceRadiationSample:
    observed_at: datetime
    value_w_m2: float


@dataclass(frozen=True)
class SurfaceRadiationSeries:
    source_id: str
    source_name: str
    evidence_class: RadiationEvidenceClass
    spatial_method: RadiationSpatialMethod
    latitude: float
    longitude: float
    samples: tuple[SurfaceRadiationSample, ...]
    fetched_at: datetime
    nominal_resolution_km: float | None = None
    retrieval_method: str | None = None


def build_surface_radiation_evidence(
    station: str,
    series: SurfaceRadiationSeries,
    publication_lag: timedelta,
) -> EvidenceItem:
    if not series.samples:
        raise ValueError("surface radiation series cannot be empty")
    ordered = sorted(series.samples, key=lambda sample: sample.observed_at)
    latest = ordered[-1]
    # A provider retry can return a corrected/rebuilt window whose latest
    # timestamp is unchanged.  Timestamp-only IDs then make the immutable
    # investigation ledger treat two distinct snapshots as an overwrite.  The
    # content fingerprint keeps both facts auditable without ever replacing
    # the first one.
    content_fingerprint = _series_content_fingerprint(series, ordered)
    recent = ordered[-6:]
    gaps = [
        (right.observed_at - left.observed_at).total_seconds() / 60
        for left, right in zip(ordered, ordered[1:])
    ]
    max_gap = max(gaps, default=0.0)
    quality_status = (
        "USABLE" if len(recent) >= 4 and max_gap <= 30 else "PARTIAL"
    )
    qualifies = (
        quality_status == "USABLE"
        and series.evidence_class
        in {
            RadiationEvidenceClass.GROUND_OBSERVATION,
            RadiationEvidenceClass.SATELLITE_RETRIEVAL,
        }
        and series.spatial_method
        in {
            RadiationSpatialMethod.DIRECT_POINT,
            RadiationSpatialMethod.QUALITY_CONTROLLED_NEIGHBORHOOD,
        }
    )
    recent_energy = _trapezoid_energy_kwh_m2(recent)
    return EvidenceItem(
        evidence_id=(
            f"surface-radiation:{series.source_id}:{station}:"
            f"{latest.observed_at.strftime('%Y%m%dT%H%M%SZ')}:"
            f"{content_fingerprint}"
        ),
        source=series.source_name,
        source_group="surface_radiation",
        observed_at=latest.observed_at,
        available_at=latest.observed_at + publication_lag,
        summary=(
            f"{station} scalar SWR: latest {latest.value_w_m2:.2f} W/m^2, "
            f"recent mean {mean(sample.value_w_m2 for sample in recent):.2f} W/m^2, "
            f"quality {quality_status}, class {series.evidence_class.value}."
        ),
        values={
            "station": station,
            "product": "SWR",
            "unit": "W/m^2",
            "latest_value": latest.value_w_m2,
            "recent_six_point_mean": round(
                mean(sample.value_w_m2 for sample in recent), 3
            ),
            "recent_six_point_change": round(
                recent[-1].value_w_m2 - recent[0].value_w_m2, 3
            ),
            "recent_trapezoid_energy_kwh_m2": recent_energy,
            "valid_point_count": len(ordered),
            "recent_point_count": len(recent),
            "maximum_gap_minutes": round(max_gap, 1),
            "quality_status": quality_status,
            "qualifies_as_scalar_swr": qualifies,
            "evidence_class": series.evidence_class.value,
            "spatial_method": series.spatial_method.value,
            "latitude": series.latitude,
            "longitude": series.longitude,
            "nominal_resolution_km": series.nominal_resolution_km,
            "retrieval_method": series.retrieval_method,
            "assumed_publication_lag_minutes": int(
                publication_lag.total_seconds() / 60
            ),
            "retrieved_at": series.fetched_at.isoformat(),
            "series": [
                {
                    "observed_at": sample.observed_at.isoformat(),
                    "value_w_m2": sample.value_w_m2,
                }
                for sample in ordered
            ],
        },
    )


def _series_content_fingerprint(
    series: SurfaceRadiationSeries,
    samples: list[SurfaceRadiationSample],
) -> str:
    """Stable identity for the scientific payload, excluding fetch provenance."""
    payload = {
        "source_id": series.source_id,
        "evidence_class": series.evidence_class.value,
        "spatial_method": series.spatial_method.value,
        "latitude": series.latitude,
        "longitude": series.longitude,
        "nominal_resolution_km": series.nominal_resolution_km,
        "retrieval_method": series.retrieval_method,
        "samples": [
            (sample.observed_at.isoformat(), sample.value_w_m2)
            for sample in samples
        ],
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return sha256(encoded.encode("utf-8")).hexdigest()[:16]


def _trapezoid_energy_kwh_m2(
    samples: list[SurfaceRadiationSample],
) -> float | None:
    if len(samples) < 2:
        return None
    energy_wh_m2 = 0.0
    for left, right in zip(samples, samples[1:]):
        hours = (right.observed_at - left.observed_at).total_seconds() / 3600
        if hours <= 0 or hours > 0.5:
            continue
        energy_wh_m2 += (
            left.value_w_m2 + right.value_w_m2
        ) / 2 * hours
    return round(energy_wh_m2 / 1000, 4)
