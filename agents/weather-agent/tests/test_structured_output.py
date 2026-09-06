import pytest
import asyncio
from agents.agent_output import AgentOutputSchemaBase
from agents.exceptions import ModelBehaviorError
from pydantic import BaseModel, ConfigDict

from weather_agent.models import AnalysisProposal, InvestigationFindings
from weather_agent.structured_output import compatible_agent_output_type
from weather_agent.failure_diagnostics import failure_details, model_output_diagnostics
from weather_agent.llm_resilience import run_with_transient_model_retry


def test_diagnostics_survive_sdk_redaction_and_child_tasks(monkeypatch):
    from agents import _debug
    from agents.exceptions import _await_data_redacted_error_boundary
    monkeypatch.setattr(_debug, 'DONT_LOG_MODEL_DATA', True)

    class First(BaseModel):
        temperature: int

    class Second(BaseModel):
        confidence: int

    async def investigate(output_type, field):
        schema = compatible_agent_output_type(output_type, base_url='https://api.deepseek.com')
        calls = 0

        async def child():
            await asyncio.sleep(0)
            return schema.validate_json('{"' + field + '":"PRIVATE_MODEL_OUTPUT"}')

        async def operation():
            nonlocal calls
            calls += 1
            return await _await_data_redacted_error_boundary(lambda: asyncio.create_task(child()))

        with pytest.raises(ModelBehaviorError) as caught:
            await run_with_transient_model_retry(operation, max_attempts=2, backoff_seconds=0)
        assert calls == 2
        details = '\n'.join(failure_details(caught.value))
        assert f'field={field}; type=int_type' in details
        assert 'structured_output_characters=' in details
        assert 'PRIVATE_MODEL_OUTPUT' not in details
        assert 'model_operation_attempts=2; limit=2' in details
        assert model_output_diagnostics.get() is None
        return details

    async def run():
        return await asyncio.gather(investigate(First, 'temperature'), investigate(Second, 'confidence'))

    first, second = asyncio.run(run())
    assert 'field=confidence' not in first
    assert 'field=temperature' not in second


def test_redacted_sdk_error_is_not_mislabelled_as_known_contract_failure():
    details = failure_details(ModelBehaviorError('Error details are redacted.'))
    assert 'sdk_error_details_redacted' in '\n'.join(details)
    assert 'output_contract_mismatch' not in '\n'.join(details)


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
    # Provider-side strict mode is disabled only for this compatibility shim;
    # validate_json still delegates to the strict Pydantic model below.
    assert result.is_strict_json_schema() is False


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
