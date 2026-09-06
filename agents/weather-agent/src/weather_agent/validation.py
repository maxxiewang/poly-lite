"""Deterministic controls applied after model analysis."""

from weather_agent.models import (
    AnalysisProposal,
    EvidencePackage,
    HeatingDecisionTrace,
    PathTendency,
    Predictability,
    ThresholdQuestion,
    ThresholdDecisionTrace,
    ThresholdVerdict,
    WeatherSignal,
)
from weather_agent.profiles import StationProfile
from weather_agent.evidence_roles import has_formal_signal_grounding


def validate_decision_trace(
    trace: HeatingDecisionTrace | ThresholdDecisionTrace,
    evidence: EvidencePackage,
) -> None:
    """Reject debate records that do not belong to or cite the frozen snapshot."""
    if trace.station != evidence.station or trace.as_of != evidence.as_of:
        raise ValueError("decision trace and evidence snapshot identity must match")
    available = {item.evidence_id for item in evidence.items}
    if isinstance(trace, ThresholdDecisionTrace):
        if trace.investigation_case_file.evidence_ids != sorted(available):
            raise ValueError("case file evidence snapshot does not match decision evidence")
        cited = set(
            trace.exceeds_case.supporting_evidence_ids
            + trace.exceeds_case.counter_evidence_ids
            + trace.does_not_exceed_case.supporting_evidence_ids
            + trace.does_not_exceed_case.counter_evidence_ids
        )
    else:
        cited = set(
            trace.hot_case.supporting_evidence_ids
            + trace.hot_case.counter_evidence_ids
            + trace.cold_case.supporting_evidence_ids
            + trace.cold_case.counter_evidence_ids
        )
    unknown = cited - available
    if unknown:
        raise ValueError(
            "decision trace cites unknown evidence: " + ", ".join(sorted(unknown))
        )


def validate_proposal(
    proposal: AnalysisProposal,
    evidence: EvidencePackage,
    profile: StationProfile,
    *,
    threshold_question: ThresholdQuestion | None = None,
) -> WeatherSignal:
    available = {item.evidence_id for item in evidence.items}
    cited = set(proposal.supporting_evidence_ids + proposal.counter_evidence_ids)
    unknown = cited - available
    if unknown:
        raise ValueError("proposal cites unknown evidence: " + ", ".join(sorted(unknown)))

    if threshold_question is not None:
        if proposal.threshold_c != threshold_question.threshold_c:
            raise ValueError("proposal threshold does not match the frozen question")
        if proposal.threshold_verdict is None:
            raise ValueError("proposal is missing threshold_verdict")
        if proposal.threshold_predictability is None:
            raise ValueError("proposal is missing threshold_predictability")
        if not proposal.threshold_rationale:
            raise ValueError("proposal is missing threshold_rationale")
        if (
            threshold_question.already_crossed
            and proposal.threshold_verdict
            is not ThresholdVerdict.EXCEEDS_THRESHOLD
        ):
            raise ValueError("an already crossed threshold must have a YES verdict")

    missing_requirements = missing_evidence_requirements(evidence, profile)
    semantic_citations_complete = _required_semantic_evidence_cited(
        evidence, profile, cited
    )
    live_grounding_complete = has_formal_signal_grounding(
        evidence.items, proposal.supporting_evidence_ids
    )
    signal_eligible = (
        proposal.path_tendency is not PathTendency.UNRESOLVED
        and proposal.predictability is not Predictability.LOW
        and bool(proposal.supporting_evidence_ids)
        and not missing_requirements
        and semantic_citations_complete
        and live_grounding_complete
    )
    publication_failures = threshold_publication_failures(
        proposal,
        evidence,
        profile,
        threshold_question=threshold_question,
    )
    threshold_signal_eligible = threshold_question is not None and not publication_failures
    return WeatherSignal(
        **proposal.model_dump(),
        station=evidence.station,
        as_of=evidence.as_of,
        task_id=(
            threshold_question.identity.task_id
            if threshold_question is not None
            and threshold_question.identity is not None
            else None
        ),
        signal_eligible=signal_eligible,
        threshold_signal_eligible=threshold_signal_eligible,
        policy_version=profile.policy_version,
    )


def threshold_publication_failures(
    proposal: AnalysisProposal,
    evidence: EvidencePackage,
    profile: StationProfile,
    *,
    threshold_question: ThresholdQuestion | None,
) -> list[str]:
    """Return stable reasons why a weather YES/NO must be withheld."""
    if threshold_question is None:
        return ["THRESHOLD_TASK_MISSING"]
    failures: list[str] = []
    if not proposal.supporting_evidence_ids:
        failures.append("SUPPORTING_EVIDENCE_MISSING")
    failures.extend(
        f"MISSING_REQUIREMENT:{requirement}"
        for requirement in missing_evidence_requirements(evidence, profile)
    )
    cited = set(proposal.supporting_evidence_ids + proposal.counter_evidence_ids)
    if not _required_semantic_evidence_cited(evidence, profile, cited):
        failures.append("REQUIRED_SEMANTIC_EVIDENCE_NOT_CITED")
    if not has_formal_signal_grounding(
        evidence.items, proposal.supporting_evidence_ids
    ):
        failures.append("LIVE_GROUNDING_EVIDENCE_NOT_CITED")
    if proposal.threshold_verdict in {None, ThresholdVerdict.NO_RECOMMENDATION}:
        failures.append("DIRECTIONAL_RECOMMENDATION_MISSING")
    if proposal.threshold_predictability in {None, Predictability.LOW}:
        failures.append("THRESHOLD_PREDICTABILITY_LOW")
    if proposal.threshold_reasoning is not None:
        decisive = proposal.threshold_reasoning.decisive_evidence_ids
        if not set(decisive).issubset(proposal.supporting_evidence_ids):
            failures.append("DECISIVE_EVIDENCE_NOT_SUPPORTING")
        if (proposal.threshold_verdict is not ThresholdVerdict.NO_RECOMMENDATION
                and not has_formal_signal_grounding(evidence.items, decisive)):
            failures.append("DECISIVE_LIVE_EVIDENCE_MISSING")
    return failures


def threshold_publication_checks(failures: list[str]) -> list[str]:
    """Expose human-readable successful gates without duplicating business logic."""
    failed = set(failures)
    checks = ["STRICT_GT_TASK_VALIDATED"]
    if not any(item.startswith("MISSING_REQUIREMENT:") for item in failures):
        checks.append("REQUIRED_EVIDENCE_COMPLETE")
    if "REQUIRED_SEMANTIC_EVIDENCE_NOT_CITED" not in failed:
        checks.append("REQUIRED_SEMANTIC_EVIDENCE_CITED")
    if "LIVE_GROUNDING_EVIDENCE_NOT_CITED" not in failed:
        checks.append("LIVE_GROUNDING_EVIDENCE_CITED")
    if "DIRECTIONAL_RECOMMENDATION_MISSING" not in failed:
        checks.append("DIRECTIONAL_RECOMMENDATION_PRESENT")
    if "THRESHOLD_PREDICTABILITY_LOW" not in failed:
        checks.append("THRESHOLD_PREDICTABILITY_NOT_LOW")
    return checks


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


def missing_evidence_requirements(
    evidence: EvidencePackage, profile: StationProfile
) -> list[str]:
    """Return stable group/product requirement labels absent from a snapshot."""
    present_groups = {item.source_group for item in evidence.items}
    missing = set(profile.minimum_evidence_groups) - present_groups
    clear_sky_clot_substitution = _clear_sky_clot_substitution_eligible(
        evidence, profile
    )
    if clear_sky_clot_substitution:
        missing.discard("radiation_cloud")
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
            if (
                source_group == "radiation_cloud"
                and product == "CLOT"
                and clear_sky_clot_substitution
            ):
                continue
            if product not in present_products:
                missing.add(f"{source_group}:{product}")
    for (
        source_group,
        allowed_statuses,
    ) in profile.allowed_data_quality_statuses_by_group.items():
        if not any(
            item.source_group == source_group
            and item.values.get("data_quality_status") in allowed_statuses
            for item in evidence.items
        ):
            missing.add(f"{source_group}:acceptable_data_quality")
    for source_group in required_semantic_success_groups(evidence, profile):
        if not any(
            item.source_group == source_group
            and item.values.get("semantic_status") == "SUCCEEDED"
            for item in evidence.items
        ):
            missing.add(f"{source_group}:semantic_success")
    return sorted(missing)


# A clear-sky CLOT substitute still needs an independent, calibrated energy
# anchor. Below this recent mean the "clear" reading is too weak to waive the
# quantitative cloud product. It is a deterministic floor, not a temperature
# forecast threshold.
CLEAR_SKY_CLOT_SUBSTITUTE_MIN_SWR_W_M2 = 500.0


def _clear_sky_clot_substitution_eligible(
    evidence: EvidencePackage, profile: StationProfile
) -> bool:
    """Allow a bounded, independently constrained clear-sky substitute for CLOT.

    JAXA CLOT has no valid point value over many clear pixels. Absence alone is
    never interpreted as clear sky: a current regional scene, a successful
    MEDIUM-or-better visual review of a CLEAR/PARTIAL focus, and sustained
    strong scalar SWR must all agree before CLOT is waived.
    """
    if not profile.allow_clear_sky_clot_substitution:
        return False
    allowed_region_statuses = set(
        profile.allowed_data_quality_statuses_by_group.get("satellite_region", [])
    )
    region_ready = any(
        item.source_group == "satellite_region"
        and item.values.get("data_quality_status") in allowed_region_statuses
        and {"VIS", "TIR"}.issubset(set(item.values.get("products") or []))
        for item in evidence.items
    )
    scalar_swr_ready = any(
        item.source_group == "surface_radiation"
        and item.values.get("product") == "SWR"
        and item.values.get("qualifies_as_scalar_swr") is True
        and _positive(item.values.get("recent_six_point_mean"))
        and float(item.values.get("recent_six_point_mean"))
        >= CLEAR_SKY_CLOT_SUBSTITUTE_MIN_SWR_W_M2
        for item in evidence.items
    )
    scene_ready = any(
        item.source_group == "satellite_scene"
        and item.values.get("semantic_status") == "SUCCEEDED"
        and not item.values.get("semantic_validation_warnings")
        and (item.values.get("semantic_interpretation") or {}).get(
            "focus_obstruction"
        )
        in {"CLEAR", "PARTIAL"}
        and (item.values.get("semantic_interpretation") or {}).get("confidence")
        in {"HIGH", "MEDIUM"}
        for item in evidence.items
    )
    return region_ready and scalar_swr_ready and scene_ready


def _positive(value: object) -> bool:
    try:
        return float(value) > 0
    except (TypeError, ValueError):
        return False


def required_semantic_success_groups(
    evidence: EvidencePackage, profile: StationProfile
) -> set[str]:
    """Return semantic groups that are mandatory for this frozen snapshot."""
    groups = set(profile.minimum_semantic_success_groups)
    if _conditional_semantic_review_required(evidence, profile):
        groups.update(profile.conditional_semantic_success_groups)
    return groups


def _conditional_semantic_review_required(
    evidence: EvidencePackage, profile: StationProfile
) -> bool:
    """Escalate visual interpretation when interruption mechanisms are present."""
    for item in evidence.items:
        if item.source_group == "forecast_context":
            hazards = set(item.values.get("hazard_codes") or [])
            if hazards & {
                "CONVECTION",
                "PRECIPITATION",
                "HEATING_LIMITING_CLOUD",
                "STRONG_WIND",
                "CHANGE_WINDOW",
            }:
                return True
        elif item.source_group == "heating_chain_features":
            if item.values.get("latest_precipitation_reported") is True:
                return True
            if float(item.values.get("latest_wind_speed") or 0) >= 20:
                return True
            if (
                float(item.values.get("recent_wind_direction_change_degrees") or 0)
                >= profile.wind_shift_watch_degrees
            ):
                return True
            if float(item.values.get("latest_total_cloud_fraction_proxy") or 0) >= 0.75:
                return True
            if float(item.values.get("recent_elevated_cloud_fraction_change") or 0) >= 0.375:
                return True
    return False
