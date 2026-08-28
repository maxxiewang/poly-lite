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

    present_groups = {item.source_group for item in evidence.items}
    minimum_groups_present = set(profile.minimum_evidence_groups) <= present_groups
    signal_eligible = (
        proposal.path_tendency is not PathTendency.UNRESOLVED
        and proposal.predictability is not Predictability.LOW
        and bool(proposal.supporting_evidence_ids)
        and minimum_groups_present
    )
    return WeatherSignal(
        **proposal.model_dump(),
        station=evidence.station,
        as_of=evidence.as_of,
        signal_eligible=signal_eligible,
        policy_version=profile.policy_version,
    )
