"""Deterministic controls applied after model analysis."""

from weather_agent.models import (
    AnalysisProposal,
    EvidencePackage,
    PathTendency,
    Predictability,
    WeatherSignal,
)
from weather_agent.profiles import StationProfile


def validate_proposal(
    proposal: AnalysisProposal,
    evidence: EvidencePackage,
    profile: StationProfile,
) -> WeatherSignal:
    available = {item.evidence_id for item in evidence.items}
    cited = set(proposal.supporting_evidence_ids + proposal.counter_evidence_ids)
    unknown = cited - available
    if unknown:
        raise ValueError("proposal cites unknown evidence: " + ", ".join(sorted(unknown)))

    missing_requirements = missing_evidence_requirements(evidence, profile)
    signal_eligible = (
        proposal.path_tendency is not PathTendency.UNRESOLVED
        and proposal.predictability is not Predictability.LOW
        and bool(proposal.supporting_evidence_ids)
        and not missing_requirements
    )
    return WeatherSignal(
        **proposal.model_dump(),
        station=evidence.station,
        as_of=evidence.as_of,
        signal_eligible=signal_eligible,
        policy_version=profile.policy_version,
    )


def missing_evidence_requirements(
    evidence: EvidencePackage, profile: StationProfile
) -> list[str]:
    """Return stable group/product requirement labels absent from a snapshot."""
    present_groups = {item.source_group for item in evidence.items}
    missing = set(profile.minimum_evidence_groups) - present_groups
    for source_group, required_products in profile.minimum_evidence_products.items():
        present_products = {
            str(item.values.get("product"))
            for item in evidence.items
            if item.source_group == source_group
            and item.values.get("product") is not None
            and (
                source_group != "surface_radiation"
                or item.values.get("qualifies_as_scalar_swr") is True
            )
        }
        for product in required_products:
            if product not in present_products:
                missing.add(f"{source_group}:{product}")
    return sorted(missing)
