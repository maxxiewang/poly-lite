import asyncio
import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from weather_agent.aviation_weather import parse_taf_temperature_highs
from weather_agent.evidence_explanations import explain_evidence
from weather_agent.investigation import InvestigationSession, InvestigationToolRegistry, RegisteredEvidenceTool
from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.openai_scientific_investigator import OpenAIScientificWeatherInvestigator, InvestigationOutputValidationError
from weather_agent.profiles import StationProfileRepository
from weather_agent.research import diagnosis_problems, execute_research, forecast_comparison, physical_diagnosis_input
from weather_agent.research_models import PhysicalDiagnosis, ResearchQuestion


AS_OF = datetime(2026, 9, 6, 11, 45, tzinfo=timezone.utc)
PROFILE = StationProfileRepository().load("FACT")


def item(name, group, values, at=AS_OF):
    return EvidenceItem(evidence_id=name, source="offline fixture", source_group=group,
        observed_at=at, available_at=at, summary="fixture", values=values)


def make_session(registry=None, budget=2):
    taf = "TAF FACT 061000Z 0612/0718 23010KT CAVOK TX26/0612Z TN13/0705Z"
    evidence = EvidencePackage(station="FACT", as_of=AS_OF, items=[
        item("m1", "surface_observation", {"temperature_c": 26, "wind_direction": 200, "wind_speed": 4}, AS_OF - timedelta(minutes=45)),
        item("m2", "surface_observation", {"temperature_c": 26, "wind_direction": 200, "wind_speed": 4}, AS_OF - timedelta(minutes=42)),
        item("taf", "forecast_context", {"raw_report": taf, "temperature_highs": parse_taf_temperature_highs(taf, AS_OF)}, AS_OF - timedelta(hours=1)),
    ])
    return InvestigationSession(station="FACT", as_of=AS_OF, profile=PROFILE,
        initial_evidence=evidence, registry=registry or InvestigationToolRegistry(), enrichers=[], max_tool_calls=budget)


def diagnosis(query="STATION_EVOLUTION"):
    return PhysicalDiagnosis(observed_evolution="Two unchanged reports do not confirm a cap.",
        supporting_evidence_ids=["m1", "m2"], competing_explanations=["Normal variability", "Maritime modification"],
        research_questions=[ResearchQuestion(query=query, question="Is maritime influence increasing?",
            hypothesis="An air-mass change limits warming.", expected_support="Coherent wind, temperature and moisture changes.",
            expected_counter="Wind changes without station temperature or moisture response.")], stop_reason="One bounded inquiry can distinguish these claims.")


def test_fact_tx_is_future_forecast_time_not_a_ceiling():
    comparison = forecast_comparison(make_session().snapshot(), PROFILE)
    tx = comparison["tx_comparisons"][0]
    assert tx["forecast_maximum_local"] == "2026-09-06T14:00:00+02:00"
    assert tx["minutes_until_forecast_maximum"] == 15
    assert tx["reached_before_forecast_time"] is True
    assert comparison["tx_is_physical_ceiling"] is False
    assert comparison["forecast_wind_is_observed_wind"] is False


def test_physical_input_omits_threshold_forecast_and_previous_verdict():
    session = make_session()
    payload = physical_diagnosis_input(session)
    serialized = json.dumps(payload)
    assert "TX26" not in serialized
    assert all(fact["source_group"] != "forecast_context" for fact in payload["evidence"])
    assert '"threshold_question"' not in serialized
    assert "previous_state" not in payload
    assert payload["observation_context"]["observed_span_minutes"] == 3
    assert payload["observation_context"]["latest_observation_age_minutes"] == 42
    assert payload == physical_diagnosis_input(session)


def test_one_batch_reads_existing_evidence_without_network_or_budget_use():
    session = make_session()
    audit = asyncio.run(execute_research(diagnosis(), session))
    assert session.remaining_tool_calls == 2
    assert audit.answers[0].evidence_ids == ["m1", "m2"]
    assert audit.observation_context["sequence"][1]["wind_speed"] == 4
    assert audit.reliability_status == "NOT_EVALUATED"


def test_missing_registered_source_is_collected_once_and_uses_shared_budget():
    calls = []
    class Provider:
        async def collect(self, station, as_of, profile):
            calls.append((station, as_of))
            return EvidencePackage(station=station, as_of=as_of, items=[item("nwp", "nwp_background", {"forecast_only": True})])
    registry = InvestigationToolRegistry([RegisteredEvidenceTool("background", "fixture", Provider(), frozenset({"nwp_background"}), prefetch=False)])
    session = make_session(registry, 1)
    first = asyncio.run(execute_research(diagnosis("BACKGROUND_FIELDS"), session))
    second = asyncio.run(execute_research(diagnosis("BACKGROUND_FIELDS"), session))
    assert calls == [("FACT", AS_OF)]
    assert session.remaining_tool_calls == 0
    assert first.answers[0].status == second.answers[0].status == "AVAILABLE"
    assert first.answers[0].facts[0]["evidence_role"] == "FORECAST_GUIDANCE"


def test_exhausted_budget_and_missing_data_remain_explicit():
    class Provider:
        async def collect(self, *args):
            pytest.fail("No collection allowed after budget exhaustion")
    registry = InvestigationToolRegistry([RegisteredEvidenceTool("background", "fixture", Provider(), frozenset({"nwp_background"}), prefetch=False)])
    audit = asyncio.run(execute_research(diagnosis("BACKGROUND_FIELDS"), make_session(registry, 0)))
    assert audit.answers[0].status == "UNAVAILABLE"
    assert not audit.answers[0].evidence_ids


def test_failed_prefetch_does_not_become_model_retry_loop():
    class Provider:
        async def collect(self, *args):
            raise RuntimeError("unavailable")
    registry = InvestigationToolRegistry([RegisteredEvidenceTool("background", "fixture", Provider(), frozenset({"nwp_background"}))])
    session = make_session(registry)
    asyncio.run(session.collect("background"))
    audit = asyncio.run(execute_research(diagnosis("BACKGROUND_FIELDS"), session))
    assert audit.answers[0].status == "UNAVAILABLE"
    assert len([call for call in session.trace.tool_calls if call.consumes_budget]) == 1


def test_diagnosis_rejects_forecast_citations_and_repeated_queries():
    draft = diagnosis().model_copy(update={"supporting_evidence_ids": ["taf"]})
    assert diagnosis_problems(draft, make_session())
    draft = diagnosis()
    draft.research_questions.append(draft.research_questions[0])
    assert any("distinct" in problem for problem in diagnosis_problems(draft, make_session()))
    with pytest.raises(ValidationError):
        ResearchQuestion(**{**draft.research_questions[0].model_dump(), "query": "https://arbitrary.example"})


def test_physical_diagnosis_validation_retries_are_bounded():
    calls = []
    async def runner(agent, **kwargs):
        calls.append(json.loads(kwargs["input"]))
        return SimpleNamespace(final_output=diagnosis().model_copy(update={"supporting_evidence_ids": ["taf"]}))
    investigator = OpenAIScientificWeatherInvestigator(OpenAIWeatherAnalyst(model="offline", stage_max_attempts=2), run_agent=runner)
    with pytest.raises(InvestigationOutputValidationError):
        asyncio.run(investigator._diagnose_physics(make_session()))
    assert len(calls) == 2
    assert "validation_feedback" in calls[1]


def test_satellite_audit_contains_cloud_facts_only_after_success():
    scene = item("scene", "satellite_scene", {"semantic_status": "SUCCEEDED", "semantic_interpretation": {
        "focus_obstruction": "PARTIAL", "temporal_evolution": "APPROACHING", "directional_observations": ["Cloud approaches from SW"]}})
    assert any("SW" in fact.value for fact in explain_evidence(scene))
    scene.values["semantic_status"] = "FAILED"
    assert not any("SW" in fact.value for fact in explain_evidence(scene))
