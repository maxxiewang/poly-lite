"""Bounded retries for transient model transport and supplier failures."""

from __future__ import annotations

import asyncio
import random
from collections.abc import Awaitable, Callable
from typing import TypeVar

from agents.exceptions import ModelBehaviorError, ModelTimeoutError
from openai import (
    APIConnectionError,
    APIStatusError,
    APITimeoutError,
    InternalServerError,
    RateLimitError,
)


T = TypeVar("T")
_TRANSIENT_STATUS_CODES = frozenset({408, 425, 429, 500, 502, 503, 504})


def is_transient_model_error(error: BaseException) -> bool:
    """Classify bounded provider/transport failures safe to retry once."""
    cursor: BaseException | None = error
    seen: set[int] = set()
    while cursor is not None and id(cursor) not in seen:
        seen.add(id(cursor))
        if isinstance(
            cursor,
            (
                APIConnectionError,
                APITimeoutError,
                RateLimitError,
                InternalServerError,
                # OpenAI-compatible gateways occasionally return malformed
                # structured output even though the same schema succeeds on a
                # subsequent call. This is a provider protocol failure, not a
                # scientific validation failure; keep its retry bounded.
                ModelBehaviorError,
                ModelTimeoutError,
            ),
        ):
            return True
        if isinstance(cursor, APIStatusError):
            return cursor.status_code in _TRANSIENT_STATUS_CODES
        cursor = cursor.__cause__ or cursor.__context__
    return False


async def run_with_transient_model_retry(
    operation: Callable[[], Awaitable[T]],
    *,
    max_attempts: int,
    backoff_seconds: float,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    random_source: Callable[[], float] = random.random,
) -> T:
    """Retry one model operation without retrying auth/business validation."""
    if max_attempts < 1:
        raise ValueError("model stage max_attempts must be positive")
    for attempt in range(1, max_attempts + 1):
        try:
            return await operation()
        except asyncio.CancelledError:
            raise
        except Exception as error:
            if attempt >= max_attempts or not is_transient_model_error(error):
                raise
            ceiling = backoff_seconds * (2 ** (attempt - 1))
            await sleep(min(10.0, max(0.0, ceiling * random_source())))
    raise AssertionError("unreachable model retry state")
