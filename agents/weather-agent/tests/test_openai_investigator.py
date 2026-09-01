import json
from datetime import datetime, timezone

from agents import Agent

from weather_agent.investigation import (
    InvestigationSession,
    InvestigationToolRegistry,
    compact_session_status,
)
from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.models import (
    AnalysisProposal,
    HeatingPhase,
    PathTendency,
    Predictability,
)
from weather_agent.openai_investigator import (
    OpenAIWeatherInvestigator,
    build_investigator_instructions,
    normalize_proposal_evidence_references,
)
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


def test_status_keeps_satellite_decision_facts_but_omits_frame_ledger() -> None:
    profile = StationProfileRepository().load("ZBAA")
    as_of = datetime(2026, 8, 28, 2, 0, tzinfo=timezone.utc)
    evidence = EvidencePackage(
        station="ZBAA",
        as_of=as_of,
        items=[
            EvidenceItem(
                evidence_id="satellite-region-1",
                source="test",
                source_group="satellite_region",
                observed_at=as_of,
                available_at=as_of,
                summary="Regional satellite sequence.",
                values={
                    "products": ["VIS", "SWR"],
                    "frame_count": 8,
                    "data_quality_status": "CURRENT",
                    "frames": [{"large": "duplicated-ledger"}] * 20,
                },
            )
        ],
    )
    session = InvestigationSession(
        station="ZBAA",
        as_of=as_of,
        profile=profile,
        initial_evidence=evidence,
        registry=InvestigationToolRegistry(),
        enrichers=[],
    )

    status = json.loads(compact_session_status(session))
    values = status["prediction_inputs"][0]["values"]

    assert values["products"] == ["VIS", "SWR"]
    assert values["frame_count"] == 8
    assert "frames" not in values


def test_lemd_instructions_do_not_treat_himawari_as_a_gap() -> None:
    instructions = build_investigator_instructions(
        StationProfileRepository().load("LEMD")
    )

    assert "outside the registered Himawari" in instructions
    assert "coverage" in instructions
    assert "do not list its absence as an uncertainty" in instructions
    assert "Meteosat" in instructions
    assert "semantic_status=SUCCEEDED" in instructions


def test_kdal_instructions_use_goes_scene_evidence() -> None:
    instructions = build_investigator_instructions(
        StationProfileRepository().load("KDAL")
    )

    assert "GOES satellite_scene" in instructions
    assert "do not list its absence as an uncertainty" in instructions


def test_unknown_proposal_evidence_ids_are_discarded_without_fuzzy_mapping() -> None:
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
    proposal = AnalysisProposal(
        path_tendency=PathTendency.UNRESOLVED,
        heating_phase=HeatingPhase.STALLED,
        predictability=Predictability.LOW,
        supporting_evidence_ids=["invented-id"],
        counter_evidence_ids=[],
        rationale="Insufficient evidence.",
    )

    normalized = normalize_proposal_evidence_references(proposal, session)

    assert normalized.supporting_evidence_ids == []
    assert "fuzzy ID correction" in normalized.uncertainties[-1]
    assert session.trace.tool_calls[-1].tool_name == (
        "normalize_proposal_evidence_references"
    )
