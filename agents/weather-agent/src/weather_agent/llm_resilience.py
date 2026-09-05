"""Bounded retries for transient model transport and supplier failures."""

from __future__ import annotations

import asyncio
import random
from dataclasses import dataclass
from collections.abc import Awaitable, Callable
from typing import TypeVar

from agents.exceptions import ModelBehaviorError, ModelTimeoutError
from weather_agent.failure_diagnostics import model_output_diagnostics
from openai import (
    APIConnectionError,
    APIStatusError,
    APITimeoutError,
    InternalServerError,
    RateLimitError,
)


T = TypeVar("T")
_TRANSIENT_STATUS_CODES = frozenset({408, 425, 429, 500, 502, 503, 504})


@dataclass
class ModelAttemptBudget:
    """Shared by output correction and transport recovery for one stage."""

    limit: int
    used: int = 0
    model_name: str | None = None

    @property
    def remaining(self) -> int:
        return max(0, self.limit - self.used)

    def annotate(self, error: Exception) -> Exception:
        error.model_attempts = self.used
        error.model_attempt_limit = self.limit
        error.diagnostic_model_name = self.model_name
        return error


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
    budget: ModelAttemptBudget | None = None,
) -> T:
    """Retry one model operation without retrying auth/business validation."""
    if max_attempts < 1:
        raise ValueError("model stage max_attempts must be positive")
    budget = budget or ModelAttemptBudget(max_attempts)
    allowed_attempts = min(max_attempts, budget.remaining)
    for attempt in range(1, allowed_attempts + 1):
        budget.used += 1
        diagnostics: list[str] = []
        diagnostic_token = model_output_diagnostics.set(diagnostics)
        try:
            return await operation()
        except asyncio.CancelledError:
            raise
        except Exception as error:
            budget.annotate(error)
            if diagnostics:
                error.failure_details = list(dict.fromkeys(diagnostics))[:20]
            if attempt >= allowed_attempts or not is_transient_model_error(error):
                raise
            ceiling = backoff_seconds * (2 ** (attempt - 1))
            await sleep(min(10.0, max(0.0, ceiling * random_source())))
        finally:
            model_output_diagnostics.reset(diagnostic_token)
    raise AssertionError("unreachable model retry state")
