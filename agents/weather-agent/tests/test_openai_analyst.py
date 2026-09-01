from agents import Agent

from weather_agent.models import AnalysisProposal
from weather_agent.openai_analyst import OpenAIWeatherAnalyst, build_instructions
from weather_agent.profiles import StationProfileRepository


def test_builds_a_real_agents_sdk_agent_without_network_call() -> None:
    profile = StationProfileRepository().load("ZBAA")

    agent = OpenAIWeatherAnalyst(model="test-model").build_agent(profile)

    assert isinstance(agent, Agent)
    assert agent.output_type is AnalysisProposal
    assert [tool.name for tool in agent.tools] == [
        "inspect_evidence_group",
        "inspect_prediction_inputs",
    ]
    assert "zbaa-v7" in agent.instructions
    assert "A formal signal requires successful semantic review" in agent.instructions
    assert "cite at least one successful evidence id" in agent.instructions


def test_predictability_is_defined_for_path_not_mechanism() -> None:
    profile = StationProfileRepository().load("ZBAA")

    instructions = build_instructions(profile)

    assert "Predictability rates confidence in the final" in instructions
    assert "must not by itself lower path predictability" in instructions


def test_lemd_analyst_does_not_treat_himawari_as_a_gap() -> None:
    instructions = build_instructions(StationProfileRepository().load("LEMD"))

    assert "never list" in instructions
    assert "Himawari" in instructions
    assert "METAR/TAF" in instructions


def test_kdal_analyst_uses_goes_instead_of_himawari() -> None:
    instructions = build_instructions(StationProfileRepository().load("KDAL"))

    assert "GOES satellite_scene" in instructions
    assert "Himawari" in instructions
