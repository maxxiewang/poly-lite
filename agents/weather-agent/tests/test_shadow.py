import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from weather_agent.repository import SQLiteWeatherRepository
from weather_agent.shadow import run_shadow_tick


UTC = timezone.utc


def test_shadow_tick_runs_due_slot_once_and_persists_deduplication(tmp_path) -> None:
    repository = SQLiteWeatherRepository(tmp_path / "weather.sqlite3")
    calls = 0
    as_of = datetime(2026, 8, 31, 2, 5, tzinfo=UTC)  # 10:05 Beijing

    async def forecast():
        nonlocal calls
        calls += 1
        return SimpleNamespace(signal=SimpleNamespace(as_of=as_of))

    first = asyncio.run(
        run_shadow_tick(
            station="ZBAA",
            timezone_name="Asia/Shanghai",
            threshold_c=29,
            local_times=["08:00", "09:00", "10:00", "11:00"],
            grace_minutes=15,
            now=as_of,
            repository=repository,
            run_forecast=forecast,
        )
    )
    second = asyncio.run(
        run_shadow_tick(
            station="ZBAA",
            timezone_name="Asia/Shanghai",
            threshold_c=29,
            local_times=["10:00"],
            grace_minutes=15,
            now=as_of,
            repository=repository,
            run_forecast=forecast,
        )
    )

    assert first.status == "SUCCEEDED"
    assert first.local_time == "10:00"
    assert second.status == "ALREADY_CLAIMED"
    assert calls == 1
    assert repository.list_shadow_slots("ZBAA")[0]["status"] == "SUCCEEDED"


def test_shadow_tick_does_not_backfill_outside_grace_window(tmp_path) -> None:
    repository = SQLiteWeatherRepository(tmp_path / "weather.sqlite3")
    result = asyncio.run(
        run_shadow_tick(
            station="ZBAA",
            timezone_name="Asia/Shanghai",
            threshold_c=29,
            local_times=["08:00", "09:00"],
            grace_minutes=10,
            now=datetime(2026, 8, 31, 2, 30, tzinfo=UTC),
            repository=repository,
            run_forecast=lambda: None,
        )
    )

    assert result.status == "NOT_DUE"
    assert repository.list_shadow_slots("ZBAA") == []


def test_failed_shadow_slot_can_retry(tmp_path) -> None:
    repository = SQLiteWeatherRepository(tmp_path / "weather.sqlite3")
    as_of = datetime(2026, 8, 31, 2, 5, tzinfo=UTC)

    async def failed_forecast():
        raise RuntimeError("fixture failure")

    with pytest.raises(RuntimeError, match="fixture failure"):
        asyncio.run(
            run_shadow_tick(
                station="ZBAA",
                timezone_name="Asia/Shanghai",
                threshold_c=29,
                local_times=["10:00"],
                grace_minutes=15,
                now=as_of,
                repository=repository,
                run_forecast=failed_forecast,
            )
        )

    async def recovered_forecast():
        return SimpleNamespace(signal=SimpleNamespace(as_of=as_of))

    retried = asyncio.run(
        run_shadow_tick(
            station="ZBAA",
            timezone_name="Asia/Shanghai",
            threshold_c=29,
            local_times=["10:00"],
            grace_minutes=15,
            now=as_of,
            repository=repository,
            run_forecast=recovered_forecast,
        )
    )

    assert retried.status == "SUCCEEDED"
