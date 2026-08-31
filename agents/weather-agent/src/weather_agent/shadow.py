"""Idempotent frozen-time shadow scheduling for one threshold task."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from weather_agent.service import AnalysisRun


@dataclass(frozen=True)
class ShadowTickResult:
    status: str
    local_date: str
    local_time: str | None = None
    threshold_c: float | None = None
    signal_as_of: str | None = None
    reason: str | None = None


async def run_shadow_tick(
    *,
    station: str,
    timezone_name: str,
    threshold_c: float,
    local_times: list[str],
    grace_minutes: int,
    now: datetime,
    repository,
    run_forecast: Callable[[], Awaitable[AnalysisRun]],
) -> ShadowTickResult:
    """Run at most one due slot; external cron may call this repeatedly."""
    if now.tzinfo is None:
        raise ValueError("now must be timezone-aware")
    local_now = now.astimezone(ZoneInfo(timezone_name))
    due: list[tuple[datetime, str]] = []
    for value in sorted(set(local_times)):
        parsed = time.fromisoformat(value)
        slot = datetime.combine(local_now.date(), parsed, local_now.tzinfo)
        lag = local_now - slot
        if timedelta(0) <= lag <= timedelta(minutes=grace_minutes):
            due.append((slot, parsed.strftime("%H:%M")))
    if not due:
        return ShadowTickResult(
            status="NOT_DUE",
            local_date=local_now.date().isoformat(),
            reason="No configured slot is inside the grace window.",
        )
    _, local_time = due[-1]
    claimed = repository.claim_shadow_slot(
        station, local_now.date(), local_time, threshold_c
    )
    if not claimed:
        return ShadowTickResult(
            status="ALREADY_CLAIMED",
            local_date=local_now.date().isoformat(),
            local_time=local_time,
            threshold_c=threshold_c,
        )
    try:
        run = await run_forecast()
    except Exception as error:
        repository.finish_shadow_slot(
            station,
            local_now.date(),
            local_time,
            threshold_c,
            error_type=type(error).__name__,
        )
        raise
    repository.finish_shadow_slot(
        station,
        local_now.date(),
        local_time,
        threshold_c,
        signal_as_of=run.signal.as_of.isoformat(),
    )
    return ShadowTickResult(
        status="SUCCEEDED",
        local_date=local_now.date().isoformat(),
        local_time=local_time,
        threshold_c=threshold_c,
        signal_as_of=run.signal.as_of.isoformat(),
    )
