import json
from datetime import datetime, timezone

from agents import Agent

from weather_agent.investigation import (
    InvestigationSession,
    InvestigationToolRegistry,
    compact_session_status,
)
from weather_agent.models import EvidencePackage
from weather_agent.openai_investigator import OpenAIWeatherInvestigator
from weather_agent.profiles import StationProfileRepository


def test_builds_tool_using_investigator_without_network_call() -> None:
    profile = StationProfileRepository().load("ZBAA")
    investigator = OpenAIWeatherInvestigator(
        "test-model", model_name="test-model"
    )

    agent = investigator.build_agent(profile)

    assert isinstance(agent, Agent)
    assert [tool.name for tool in agent.tools] == [
        "list_investigation_tools",
        "collect_investigation_evidence",
        "inspect_investigation_evidence",
        "record_investigation_hypothesis",
    ]


def test_initial_status_exposes_missing_groups_and_registered_tools() -> None:
    profile = StationProfileRepository().load("ZBAA")
    as_of = datetime(2026, 8, 28, 2, 0, tzinfo=timezone.utc)
    session = InvestigationSession(
        station="ZBAA",
        as_of=as_of,
        profile=profile,
        initial_evidence=EvidencePackage(station="ZBAA", as_of=as_of, items=[]),
        registry=InvestigationToolRegistry(),
        enrichers=[],
    )

    status = json.loads(compact_session_status(session))

    assert "surface_observation" in status["missing_required_source_groups"]
    assert status["available_tools"] == []
