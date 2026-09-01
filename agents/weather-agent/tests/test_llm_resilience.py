import asyncio

import httpx
import pytest
from agents.exceptions import ModelBehaviorError
from openai import APIConnectionError, AuthenticationError

from weather_agent.llm_resilience import run_with_transient_model_retry


def test_transient_model_connection_is_retried() -> None:
    calls = 0

    async def operation():
        nonlocal calls
        calls += 1
        if calls == 1:
            raise APIConnectionError(
                request=httpx.Request("POST", "https://model.test/v1/chat")
            )
        return "ok"

    async def no_sleep(_: float) -> None:
        return None

    result = asyncio.run(
        run_with_transient_model_retry(
            operation,
            max_attempts=2,
            backoff_seconds=0,
            sleep=no_sleep,
        )
    )

    assert result == "ok"
    assert calls == 2


def test_authentication_error_is_not_retried() -> None:
    calls = 0
    response = httpx.Response(
        401,
        request=httpx.Request("POST", "https://model.test/v1/chat"),
        json={"error": {"message": "bad key"}},
    )

    async def operation():
        nonlocal calls
        calls += 1
        raise AuthenticationError(
            "bad key", response=response, body=response.json()
        )

    with pytest.raises(AuthenticationError):
        asyncio.run(
            run_with_transient_model_retry(
                operation, max_attempts=3, backoff_seconds=0
            )
        )

    assert calls == 1


def test_malformed_structured_model_output_is_retried_once() -> None:
    calls = 0

    async def operation():
        nonlocal calls
        calls += 1
        if calls == 1:
            raise ModelBehaviorError("invalid JSON")
        return "ok"

    async def no_sleep(_: float) -> None:
        return None

    result = asyncio.run(
        run_with_transient_model_retry(
            operation,
            max_attempts=2,
            backoff_seconds=0,
            sleep=no_sleep,
        )
    )

    assert result == "ok"
    assert calls == 2
