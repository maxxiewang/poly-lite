from agents.agent_output import AgentOutputSchemaBase

from weather_agent.models import AnalysisProposal, InvestigationFindings
from weather_agent.structured_output import compatible_agent_output_type


def test_native_provider_keeps_pydantic_output_type() -> None:
    result = compatible_agent_output_type(
        AnalysisProposal, base_url="https://api.openai.com/v1"
    )

    assert result is AnalysisProposal


def test_deepseek_inlines_definition_refs_only_inside_anyof() -> None:
    result = compatible_agent_output_type(
        InvestigationFindings, base_url="https://api.deepseek.com"
    )

    assert isinstance(result, AgentOutputSchemaBase)
    schema = result.json_schema()
    any_of_nodes = []

    def walk(node):
        if isinstance(node, dict):
            if "anyOf" in node:
                any_of_nodes.append(node["anyOf"])
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(schema)

    assert any_of_nodes
    assert all(
        not (isinstance(branch, dict) and set(branch) == {"$ref"})
        for branches in any_of_nodes
        for branch in branches
    )
    assert "$defs" in schema
