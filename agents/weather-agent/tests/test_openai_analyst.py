from agents import Agent

from weather_agent.models import AnalysisProposal
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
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
    assert "zbaa-v1" in agent.instructions
