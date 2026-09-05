import asyncio
from datetime import datetime, timezone

import httpx
from agents.exceptions import ModelBehaviorError
from pydantic import BaseModel, ValidationError

from weather_agent.failure_diagnostics import failure_details, safe_error_text
from weather_agent.evidence_pipeline import OptionalEvidenceProvider
from weather_agent.investigation import InvestigationSession, InvestigationToolRegistry, RegisteredEvidenceTool, ToolCallRecord
from weather_agent.models import EvidencePackage
from weather_agent.profiles import StationProfileRepository


def test_sdk_retries_do_not_multiply_stage_attempts():
    from weather_agent.config import LLMConfig
    from weather_agent.openai_analyst import OpenAIWeatherAnalyst

    analyst = OpenAIWeatherAnalyst.from_config(LLMConfig(
        base_url='https://offline.test/v1', api_key='unused', model='offline', max_retries=8,
    ))
    try:
        assert analyst.model._client.max_retries == 0
    finally:
        asyncio.run(analyst.model._client.close())


def test_model_schema_error_records_fields_without_raw_response():
    class Output(BaseModel):
        temperature: int

    try:
        Output.model_validate({'temperature': 'PRIVATE_MODEL_PAYLOAD'})
    except ValidationError as cause:
        error = ModelBehaviorError('Error validating JSON: PRIVATE_MODEL_PAYLOAD')
        error.__cause__ = cause
    error.model_attempts = 2
    error.model_attempt_limit = 2
    error.diagnostic_model_name = 'offline-model'
    details = '\n'.join(failure_details(error))
    assert 'field=temperature; type=int_parsing' in details
    assert 'model_operation_attempts=2; limit=2' in details
    assert 'model=offline-model' in details
    assert 'PRIVATE_MODEL_PAYLOAD' not in details


def test_http_and_secret_diagnostics_are_bounded():
    response = httpx.Response(503, request=httpx.Request('GET', 'https://user:password@provider.test?api_key=SECRET'))
    try:
        response.raise_for_status()
    except httpx.HTTPStatusError as error:
        details = '\n'.join(failure_details(error))
    assert 'HTTP status=503' in details
    assert 'provider.test' not in details and 'SECRET' not in details
    text = safe_error_text('api_key="SECRET1" Authorization: Bearer SECRET2 password=SECRET3 sk-SECRET4')
    for secret in ['SECRET1', 'SECRET2', 'SECRET3', 'SECRET4']:
        assert secret not in text
    assert len(safe_error_text('x' * 10000)) <= 500


def test_optional_and_direct_provider_failure_reach_tool_audit():
    class BrokenProvider:
        async def collect(self, station, as_of, profile):
            raise ValueError('GOES region has no usable frames; api_key=PRIVATE')

    for provider in [BrokenProvider(), OptionalEvidenceProvider(BrokenProvider(), 'goes')]:
        now = datetime(2026, 9, 5, tzinfo=timezone.utc)
        session = InvestigationSession(
            station='ZBAA', as_of=now, profile=StationProfileRepository().load('ZBAA'),
            initial_evidence=EvidencePackage(station='ZBAA', as_of=now, items=[]),
            registry=InvestigationToolRegistry([RegisteredEvidenceTool(name='goes', description='test', provider=provider)]),
            enrichers=[], max_tool_calls=1,
        )
        assert asyncio.run(session.collect('goes'))['status'] == 'FAILED'
        record = session.trace.tool_calls[0]
        assert 'no usable frames' in record.error_details[0]
        assert 'PRIVATE' not in record.model_dump_json()
        legacy = record.model_dump()
        legacy.pop('error_details')
        assert ToolCallRecord.model_validate(legacy).error_details == []
