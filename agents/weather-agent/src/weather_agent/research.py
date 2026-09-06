"""Python-owned, bounded inquiries into a single frozen weather record.

The model chooses a meteorological question, never a URL, airport, timestamp,
or transport retry. Reading a collected source does not collect it again.
"""

from __future__ import annotations

from datetime import datetime
from math import isfinite
from typing import Any
from zoneinfo import ZoneInfo

from weather_agent.evidence_roles import evidence_role_for_source_group
from weather_agent.investigation import InvestigationSession, ToolCallStatus, _compact_prediction_values
from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.profiles import StationProfile
from weather_agent.research_models import PhysicalDiagnosis, ResearchAnswer, ResearchAudit


QUERY_GROUPS = {
    "STATION_EVOLUTION": {"surface_observation", "heating_chain_features"},
    "CLOUD_AND_RADIATION": {"satellite_scene", "radar_scene", "surface_radiation", "radiation_cloud"},
    "FORECAST_COMPARISON": {"forecast_context"},
    "BACKGROUND_FIELDS": {"nwp_background"},
}
PHYSICAL_GROUPS = QUERY_GROUPS["STATION_EVOLUTION"] | QUERY_GROUPS["CLOUD_AND_RADIATION"] | {"solar_window"}
SURFACE_KEYS = (
    "temperature_c", "dewpoint_c", "wind_direction", "wind_speed",
    "altimeter_hpa", "visibility", "weather", "clouds",
)


def number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        parsed = float(value)
        return parsed if isfinite(parsed) else None
    except (ValueError, TypeError):
        return None


def observation_context(package: EvidencePackage, profile: StationProfile) -> dict[str, Any]:
    zone = ZoneInfo(profile.timezone)
    local_date = package.as_of.astimezone(zone).date()
    observations = sorted((item for item in package.items
        if item.source_group == "surface_observation"
        and item.observed_at.astimezone(zone).date() == local_date
        and number(item.values.get("temperature_c")) is not None), key=lambda item: item.observed_at)
    result: dict[str, Any] = {
        "local_date": local_date.isoformat(), "timezone": profile.timezone,
        "as_of_local": package.as_of.astimezone(zone).isoformat(),
        "observation_count": len(observations), "observed_evolution_is_forecast": False,
    }
    if not observations:
        return {**result, "limitation": "No valid same-day station temperature in the frozen record."}
    latest = observations[-1]
    result.update({
        "latest_observed_at": latest.observed_at.isoformat(),
        "latest_observed_local": latest.observed_at.astimezone(zone).isoformat(),
        "latest_observation_age_minutes": round((package.as_of - latest.observed_at).total_seconds() / 60, 1),
        "latest_temperature_c": number(latest.values["temperature_c"]),
        "observed_maximum_c": max(float(item.values["temperature_c"]) for item in observations),
        "observed_span_minutes": round((latest.observed_at - observations[0].observed_at).total_seconds() / 60, 1),
        "report_precision": "integer reported METAR; a 1 C report step is not necessarily 1 C of physical warming",
        "sequence": [
            {"evidence_id": item.evidence_id, "observed_at": item.observed_at.isoformat(),
             "local_time": item.observed_at.astimezone(zone).isoformat(),
             **{key: item.values.get(key) for key in SURFACE_KEYS}}
            for item in observations[-36:]
        ],
        "sequence_truncated": len(observations) > 36,
        "coverage_limitation": "Observed reports are not proof of complete local-day coverage.",
    })
    return result


def forecast_comparison(package: EvidencePackage, profile: StationProfile) -> dict[str, Any]:
    """Keep TX, its valid time, and observed departure separate and reproducible."""
    context = observation_context(package, profile)
    zone = ZoneInfo(profile.timezone)
    local_date = package.as_of.astimezone(zone).date()
    tafs = sorted((item for item in package.items if item.source_group == "forecast_context"),
                  key=lambda item: (item.observed_at, item.available_at))
    result: dict[str, Any] = {
        "status": "UNAVAILABLE", "tx_is_physical_ceiling": False,
        "forecast_wind_is_observed_wind": False,
        "latest_temperature_c": context.get("latest_temperature_c"),
        "observed_maximum_c": context.get("observed_maximum_c"),
    }
    if not tafs:
        return result
    taf = tafs[-1]
    result.update({"status": "AVAILABLE", "evidence_id": taf.evidence_id,
                   "issued_at": taf.observed_at.isoformat(), "available_at": taf.available_at.isoformat(),
                   "forecast_periods": taf.values.get("forecast_periods", []), "tx_comparisons": []})
    for high in taf.values.get("temperature_highs", []):
        try:
            at = datetime.fromisoformat(high["valid_at"])
            temperature = number(high["temperature_c"])
        except (KeyError, ValueError, TypeError):
            continue
        if at.tzinfo is None or at.astimezone(zone).date() != local_date or temperature is None:
            continue
        latest = context.get("latest_temperature_c")
        sequence = context.get("sequence", [])
        # Reaching a forecast value early is a comparison, not a forecast correction.
        reaches = [row for row in sequence if row["temperature_c"] >= temperature]
        result["tx_comparisons"].append({
            "forecast_maximum_c": temperature, "forecast_maximum_at": at.isoformat(),
            "forecast_maximum_local": at.astimezone(zone).isoformat(),
            "minutes_until_forecast_maximum": round((at - package.as_of).total_seconds() / 60, 1),
            "latest_minus_tx_c": round(latest - temperature, 2) if latest is not None else None,
            "reached_before_forecast_time": any(datetime.fromisoformat(row["observed_at"]) < at for row in reaches),
            "first_reaching_report_in_displayed_sequence": reaches[0]["evidence_id"] if reaches else None,
        })
    return result


def evidence_fact(item: EvidenceItem) -> dict[str, Any]:
    values = _compact_prediction_values(item.source_group, item.values)
    if item.source_group == "surface_observation":
        values = {key: item.values.get(key) for key in SURFACE_KEYS}
    return {"evidence_id": item.evidence_id, "source_group": item.source_group,
            "evidence_role": evidence_role_for_source_group(item.source_group).value,
            "observed_at": item.observed_at.isoformat(), "available_at": item.available_at.isoformat(),
            "values": values}


def physical_diagnosis_input(session: InvestigationSession) -> dict[str, Any]:
    snapshot = session.snapshot()
    profile = session.profile
    # Allowlist instead of redacting a task payload: no threshold, TAF, prior
    # verdict, analogue outcomes, numerical forecast or market data can leak in.
    return {
        "station": profile.station, "as_of": snapshot.as_of.isoformat(),
        "station_identity": {key: getattr(profile, key) for key in
            ("name", "timezone", "latitude", "longitude", "elevation_m")},
        "priority_mechanisms": profile.priority_mechanisms,
        "observation_context": observation_context(snapshot, profile),
        "evidence": [evidence_fact(item) for item in snapshot.items if item.source_group in PHYSICAL_GROUPS],
        "query_catalog": {name: sorted(groups) for name, groups in QUERY_GROUPS.items()},
        "configured_source_groups": sorted({group for name in session.registry.names()
            for group in session.registry.get(name).produces_source_groups}),
        "max_research_questions": 3,
    }


def diagnosis_problems(diagnosis: PhysicalDiagnosis, session: InvestigationSession) -> list[str]:
    allowed = {item.evidence_id for item in session.snapshot().items if item.source_group in PHYSICAL_GROUPS}
    unknown = set(diagnosis.supporting_evidence_ids) - allowed
    queries = [question.query for question in diagnosis.research_questions]
    problems = ["diagnosis cites unavailable physical evidence: " + ", ".join(sorted(unknown))] if unknown else []
    if allowed and not diagnosis.supporting_evidence_ids:
        problems.append("physical diagnosis must cite its supplied observations")
    if len(queries) != len(set(queries)):
        problems.append("research questions must use distinct queries; repeated inspection is not new evidence")
    return problems


async def execute_research(diagnosis: PhysicalDiagnosis, session: InvestigationSession) -> ResearchAudit:
    """One supplement batch. Transport retries remain inside each provider."""
    answers: list[ResearchAnswer] = []
    for request in diagnosis.research_questions:
        groups = QUERY_GROUPS[request.query]
        snapshot = session.snapshot()
        present = {item.source_group for item in snapshot.items}
        missing = groups - present
        # Only previously unattempted, registered capabilities may collect.
        # A failed prefetched source is an explicit gap, not another retry loop.
        attempted = {call.tool_name for call in session.trace.tool_calls if call.consumes_budget}
        names = [name for name in session.registry.covering(sorted(missing)) if name not in attempted]
        for name in names:
            if session.remaining_tool_calls <= 0:
                break
            await session.collect(name)
        snapshot = session.snapshot()
        items = [item for item in snapshot.items if item.source_group in groups]
        facts = [evidence_fact(item) for item in items if item.source_group != "surface_observation"]
        limitations: list[str] = []
        if request.query == "STATION_EVOLUTION":
            facts.insert(0, {"station_evolution": observation_context(snapshot, session.profile)})
        elif request.query == "FORECAST_COMPARISON":
            facts.append({"forecast_comparison": forecast_comparison(snapshot, session.profile)})
            limitations.append("TAF is forecast guidance; matching TX is not evidence of a physical cap.")
        elif request.query == "BACKGROUND_FIELDS":
            limitations.append("NWP describes a forecast grid and cannot establish observed airport advection.")
        missing = groups - {item.source_group for item in items}
        if missing:
            limitations.append("Unavailable dimensions: " + ", ".join(sorted(missing)))
        answer = ResearchAnswer(request=request,
            status="UNAVAILABLE" if not items else "PARTIAL" if missing else "AVAILABLE",
            evidence_ids=[item.evidence_id for item in items], facts=facts, limitations=limitations)
        answers.append(answer)
        session.record_action(tool_name="research_query:" + request.query,
            arguments=answer.model_dump(mode="json"),
            status=ToolCallStatus.SUCCEEDED if items else ToolCallStatus.SKIPPED)
    snapshot = session.snapshot()
    return ResearchAudit(diagnosis=diagnosis, answers=answers,
        forecast_comparison=forecast_comparison(snapshot, session.profile),
        observation_context=observation_context(snapshot, session.profile),
        limitations=["Forecast skill and MEDIUM/HIGH self-confidence have not been statistically calibrated."])
