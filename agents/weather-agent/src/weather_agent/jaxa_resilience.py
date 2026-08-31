"""Shared failure classification and concurrency safety for JAXA CGI clients."""

from __future__ import annotations

import asyncio
from typing import Awaitable, TypeVar

import httpx


RETRYABLE_HTTP_STATUS = frozenset({408, 425, 429, 500, 502, 503, 504})
_T = TypeVar("_T")


class RetryBudget:
    """Bound retry amplification across one logical supplier request."""

    def __init__(self, maximum_extra_requests: int) -> None:
        self.remaining = maximum_extra_requests
        self._lock = asyncio.Lock()

    async def claim(self) -> bool:
        async with self._lock:
            if self.remaining <= 0:
                return False
            self.remaining -= 1
            return True


async def gather_cancel_on_error(*awaitables: Awaitable[_T]) -> list[_T]:
    """Gather work and drain cancelled siblings when the first task fails."""

    if not awaitables:
        return []
    tasks = [asyncio.ensure_future(awaitable) for awaitable in awaitables]
    try:
        return list(await asyncio.gather(*tasks))
    except BaseException:
        for task in tasks:
            if not task.done():
                task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise


def retry_after_seconds(response: httpx.Response) -> float | None:
    value = response.headers.get("retry-after")
    if value is None:
        return None
    try:
        return max(0.0, float(value))
    except ValueError:
        # HTTP-date Retry-After is intentionally ignored; bounded exponential
        # jitter is safer than sleeping until an untrusted timestamp.
        return None


def is_retryable_transport_error(error: Exception) -> bool:
    if isinstance(error, (httpx.TransportError, OSError)):
        return True
    # anyio 4.14 can expose this transient connect_tcp aggregation failure as
    # ValueError instead of an httpx.TransportError. Keep the exception match
    # deliberately narrow so programming ValueErrors still fail loudly.
    return isinstance(error, ValueError) and str(error) == (
        "second argument (exceptions) must be a non-empty sequence"
    )
