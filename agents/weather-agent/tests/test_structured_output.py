import pytest
from agents.agent_output import AgentOutputSchemaBase
from agents.exceptions import ModelBehaviorError
from pydantic import BaseModel, ConfigDict

from weather_agent.models import AnalysisProposal, InvestigationFindings
from weather_agent.structured_output import compatible_agent_output_type


class _TinyOutput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: int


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


def test_deepseek_validates_one_markdown_wrapped_json_object() -> None:
    result = compatible_agent_output_type(
        _TinyOutput, base_url="https://api.deepseek.com"
    )

    parsed = result.validate_json(
        'I have completed the task.\n```json\n{"value": 7}\n```'
    )

    assert parsed == _TinyOutput(value=7)


def test_deepseek_does_not_guess_between_multiple_json_blocks() -> None:
    result = compatible_agent_output_type(
        _TinyOutput, base_url="https://api.deepseek.com"
    )

    with pytest.raises(ModelBehaviorError):
        result.validate_json(
            '```json\n{"value": 7}\n```\n```json\n{"value": 8}\n```'
        )
