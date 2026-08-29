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
    semantic_citations_complete = _required_semantic_evidence_cited(
        evidence, profile, cited
    )
    signal_eligible = (
        proposal.path_tendency is not PathTendency.UNRESOLVED
        and proposal.predictability is not Predictability.LOW
        and bool(proposal.supporting_evidence_ids)
        and not missing_requirements
        and semantic_citations_complete
    )
    outlook = _latest_temperature_outlook(evidence)
    outlook_fields = {}
    if outlook is not None:
        outlook_fields = {
            "forecast_high_temperature_c": outlook.values.get(
                "forecast_high_temperature_c"
            ),
            "forecast_high_temperature_lower_c": outlook.values.get(
                "forecast_high_temperature_lower_c"
            ),
            "forecast_high_temperature_upper_c": outlook.values.get(
                "forecast_high_temperature_upper_c"
            ),
            "temperature_outlook_sample_days": outlook.values.get("sample_days"),
            "temperature_outlook_version": outlook.values.get("outlook_version"),
        }
    return WeatherSignal(
        **proposal.model_dump(),
        **outlook_fields,
        station=evidence.station,
        as_of=evidence.as_of,
        signal_eligible=signal_eligible,
        policy_version=profile.policy_version,
    )


def _required_semantic_evidence_cited(
    evidence: EvidencePackage,
    profile: StationProfile,
    cited: set[str],
) -> bool:
    """Require formal proposals to cite every active semantic review group."""
    required_groups = required_semantic_success_groups(evidence, profile)
    for source_group in required_groups:
        successful_ids = {
            item.evidence_id
            for item in evidence.items
            if item.source_group == source_group
            and item.values.get("semantic_status") == "SUCCEEDED"
        }
        if not successful_ids.intersection(cited):
            return False
    return True


def _latest_temperature_outlook(evidence: EvidencePackage):
    items = [
        item for item in evidence.items if item.source_group == "temperature_outlook"
    ]
    return max(items, key=lambda item: item.available_at) if items else None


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
    for source_group in required_semantic_success_groups(evidence, profile):
        if not any(
            item.source_group == source_group
            and item.values.get("semantic_status") == "SUCCEEDED"
            for item in evidence.items
        ):
            missing.add(f"{source_group}:semantic_success")
    return sorted(missing)


def required_semantic_success_groups(
    evidence: EvidencePackage, profile: StationProfile
) -> set[str]:
    """Return semantic groups that are mandatory for this frozen snapshot."""
    groups = set(profile.minimum_semantic_success_groups)
    if _conditional_semantic_review_required(evidence):
        groups.update(profile.conditional_semantic_success_groups)
    return groups


def _conditional_semantic_review_required(evidence: EvidencePackage) -> bool:
    """Escalate visual interpretation when interruption mechanisms are present."""
    for item in evidence.items:
        if item.source_group == "forecast_context":
            hazards = set(item.values.get("hazard_codes") or [])
            if hazards & {
                "CONVECTION",
                "PRECIPITATION",
                "HEATING_LIMITING_CLOUD",
            }:
                return True
        elif item.source_group == "heating_chain_features":
            if item.values.get("latest_precipitation_reported") is True:
                return True
            if float(item.values.get("latest_total_cloud_fraction_proxy") or 0) >= 0.75:
                return True
            if float(item.values.get("recent_elevated_cloud_fraction_change") or 0) >= 0.375:
                return True
        elif item.source_group == "upstream_surface_network":
            if item.values.get("boundary_risk") == "ELEVATED":
                return True
    return False
