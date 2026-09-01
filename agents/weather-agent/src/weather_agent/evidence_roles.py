"""Deterministic evidence hierarchy shared by investigation and validation."""

from __future__ import annotations

from collections.abc import Iterable

from weather_agent.models import EvidenceCatalogEntry, EvidenceItem, EvidenceRole


_ROLE_BY_SOURCE_GROUP: dict[str, EvidenceRole] = {
    "surface_observation": EvidenceRole.DIRECT_OBSERVATION,
    "surface_radiation": EvidenceRole.DIRECT_OBSERVATION,
    "heating_chain_features": EvidenceRole.DETERMINISTIC_DERIVATION,
    "solar_window": EvidenceRole.DETERMINISTIC_DERIVATION,
    "observed_heating_status": EvidenceRole.DETERMINISTIC_DERIVATION,
    "recovery_capacity": EvidenceRole.DETERMINISTIC_DERIVATION,
    "radiation_cloud": EvidenceRole.REMOTE_SENSING,
    "satellite_region": EvidenceRole.REMOTE_SENSING,
    "satellite_scene": EvidenceRole.REMOTE_SENSING,
    "radar_region": EvidenceRole.REMOTE_SENSING,
    "radar_scene": EvidenceRole.REMOTE_SENSING,
    "neighbor_surface_observation": EvidenceRole.REGIONAL_CORROBORATION,
    "upstream_surface_network": EvidenceRole.REGIONAL_CORROBORATION,
    "forecast_context": EvidenceRole.FORECAST_GUIDANCE,
    "nwp_guidance": EvidenceRole.FORECAST_GUIDANCE,
    "nwp_consensus": EvidenceRole.FORECAST_GUIDANCE,
    "baseline_comparison": EvidenceRole.HISTORICAL_REFERENCE,
    "temperature_outlook": EvidenceRole.HISTORICAL_REFERENCE,
    "data_quality": EvidenceRole.DATA_QUALITY,
}

# Solar geometry, climatology and model guidance can shape a conclusion, but
# cannot by themselves prove today's heating path. These groups are the live
# anchors accepted by the formal publication gate.
FORMAL_SIGNAL_GROUNDING_GROUPS = frozenset(
    {
        "surface_observation",
        "surface_radiation",
        "heating_chain_features",
        "observed_heating_status",
        "radiation_cloud",
        "satellite_region",
        "satellite_scene",
        "radar_region",
        "radar_scene",
        "neighbor_surface_observation",
        "upstream_surface_network",
    }
)


def evidence_role_for_source_group(source_group: str) -> EvidenceRole:
    """Return the public, station-independent role for one source group."""
    return _ROLE_BY_SOURCE_GROUP.get(source_group, EvidenceRole.OTHER)


def build_evidence_catalog(
    evidence: Iterable[EvidenceItem],
) -> list[EvidenceCatalogEntry]:
    """Freeze Python-assigned roles alongside the evidence identity."""
    return sorted(
        (
            EvidenceCatalogEntry(
                evidence_id=item.evidence_id,
                source=item.source,
                source_group=item.source_group,
                role=evidence_role_for_source_group(item.source_group),
                observed_at=item.observed_at,
                available_at=item.available_at,
            )
            for item in evidence
        ),
        key=lambda item: item.evidence_id,
    )


def has_formal_signal_grounding(
    evidence: Iterable[EvidenceItem], supporting_evidence_ids: Iterable[str]
) -> bool:
    """Require at least one cited, same-day observational anchor."""
    supporting = set(supporting_evidence_ids)
    return any(
        item.evidence_id in supporting
        and item.source_group in FORMAL_SIGNAL_GROUNDING_GROUPS
        for item in evidence
    )
