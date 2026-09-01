from __future__ import annotations

import asyncio
import time
from datetime import date, datetime, timezone

from fastapi.testclient import TestClient

from weather_agent.api import create_app
from weather_agent.api_tasks import (
    ApiTaskStatus,
    WeatherApiTaskRepository,
    WeatherTaskSubmission,
)
from weather_agent.config import ApiConfig, LLMConfig, WeatherAgentConfig
from weather_agent.models import (
    Predictability,
    TaskDecisionReport,
    TaskPublicationStatus,
    ThresholdVerdict,
    WeatherTaskAnswer,
)


def _config(tmp_path, *, authenticated: bool = True) -> WeatherAgentConfig:
    return WeatherAgentConfig(
        llm=LLMConfig(
            provider="openai_compatible",
            base_url="https://example.test/v1",
            api_key="unused-test-key",
            model="test-model",
        ),
        weather={"database": str(tmp_path / "weather.sqlite3")},
        api=ApiConfig(api_key="service-secret" if authenticated else None),
    )


def _report(
    submission: WeatherTaskSubmission,
    task_id: str,
    *,
    released: bool = True,
) -> TaskDecisionReport:
    return TaskDecisionReport(
        request_id=submission.request_id,
        task_id=task_id,
        station=submission.station,
        local_date=date(2026, 9, 1),
        as_of=datetime(2026, 9, 1, 3, 0, tzinfo=timezone.utc),
        threshold_c=submission.threshold_c,
        required_reported_temperature_c=int(submission.threshold_c) + 1,
        answer=WeatherTaskAnswer.YES if released else None,
        verdict=(
            ThresholdVerdict.EXCEEDS_THRESHOLD
            if released
            else ThresholdVerdict.NO_RECOMMENDATION
        ),
        predictability=Predictability.MEDIUM if released else Predictability.LOW,
        publication_status=(
            TaskPublicationStatus.RELEASED
            if released
            else TaskPublicationStatus.WITHHELD
        ),
        decision_reason="Observed heating chain supports the strict threshold.",
        publication_reason=(
            "All publication checks passed."
            if released
            else "Required live evidence is missing."
        ),
        publication_checks=["evidence requirements checked"],
        publication_failures=[] if released else ["missing live radiation evidence"],
        station_policy_version=(
            "zhhh-v3"
            if submission.station == "ZHHH"
            else "zuuu-v2"
            if submission.station == "ZUUU"
            else "zuck-v2"
            if submission.station == "ZUCK"
            else "zbaa-v6"
        ),
        case_file_version="scientific-case-file-v2",
        decision_strategy_version="threshold-debate-v1",
        model_name="test-model",
        investigation_id=task_id,
        duration_seconds=1.25,
    )


def _wait_for_terminal(client: TestClient, task_id: str) -> dict:
    for _ in range(100):
        response = client.get(
            f"/v1/weather/tasks/{task_id}",
            headers={"Authorization": "Bearer service-secret"},
        )
        assert response.status_code == 200
        payload = response.json()
        if payload["status"] in {"SUCCEEDED", "FAILED"}:
            return payload
        time.sleep(0.01)
    raise AssertionError("weather task did not reach a terminal state")


def test_submit_poll_and_idempotent_replay(tmp_path) -> None:
    calls: list[str] = []

    async def runner(submission: WeatherTaskSubmission, task_id: str):
        calls.append(task_id)
        await asyncio.sleep(0)
        return _report(submission, task_id)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    body = {"request_id": "next-zbaa-20260901-gt29", "station": "ZBAA", "threshold_c": 29}

    with TestClient(app) as client:
        assert client.get("/healthz").json() == {"status": "ok"}
        assert client.post("/v1/weather/tasks", json=body).status_code == 401

        created = client.post("/v1/weather/tasks", json=body, headers=headers)
        assert created.status_code == 202
        task_id = created.json()["task_id"]

        terminal = _wait_for_terminal(client, task_id)
        assert terminal["status"] == "SUCCEEDED"
        assert terminal["answer"] == "YES"
        assert terminal["publication_status"] == "RELEASED"
        assert terminal["report"]["task_id"] == task_id
        assert terminal["report"]["request_id"] == body["request_id"]

        duplicate = client.post("/v1/weather/tasks", json=body, headers=headers)
        assert duplicate.status_code == 200
        assert duplicate.json()["task_id"] == task_id
        assert calls == [task_id]

        conflict = client.post(
            "/v1/weather/tasks",
            json={**body, "threshold_c": 30},
            headers=headers,
        )
        assert conflict.status_code == 409
        assert conflict.json()["detail"]["code"] == "REQUEST_ID_CONFLICT"


def test_withheld_analysis_never_becomes_no(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        return _report(submission, task_id, released=False)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    with TestClient(app) as client:
        created = client.post(
            "/v1/weather/tasks",
            json={"request_id": "withheld", "station": "ZBAA", "threshold_c": 29},
            headers=headers,
        )
        terminal = _wait_for_terminal(client, created.json()["task_id"])

    assert terminal["status"] == "SUCCEEDED"
    assert terminal["publication_status"] == "WITHHELD"
    assert terminal["answer"] is None


def test_worker_failure_is_safe_and_persistent(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        raise RuntimeError("upstream-secret-token")

    config = _config(tmp_path)
    app = create_app(config, runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    with TestClient(app) as client:
        created = client.post(
            "/v1/weather/tasks",
            json={"request_id": "failure", "station": "ZBAA", "threshold_c": 29},
            headers=headers,
        )
        task_id = created.json()["task_id"]
        terminal = _wait_for_terminal(client, task_id)
        missing = client.get("/v1/weather/tasks/missing", headers=headers)

    assert terminal["status"] == "FAILED"
    assert terminal["answer"] is None
    assert terminal["error"]["code"] == "RuntimeError"
    assert "upstream-secret-token" not in terminal["error"]["message"]
    assert missing.status_code == 404

    persisted = WeatherApiTaskRepository(config.weather.database).get(task_id)
    assert persisted is not None
    assert persisted.status is ApiTaskStatus.FAILED


def test_server_rejects_airport_not_onboarded_to_scientific_chain(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        raise AssertionError("runner must not be called")

    app = create_app(_config(tmp_path), runner=runner)
    with TestClient(app) as client:
        response = client.post(
            "/v1/weather/tasks",
            json={"request_id": "kdal", "station": "KDAL", "threshold_c": 35},
            headers={"Authorization": "Bearer service-secret"},
        )

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "STATION_NOT_ONBOARDED"


def test_server_accepts_zhhh_after_scientific_workflow_onboarding(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        return _report(submission, task_id)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    with TestClient(app) as client:
        created = client.post(
            "/v1/weather/tasks",
            json={
                "request_id": "next-zhhh-20260901-gt30",
                "station": "ZHHH",
                "threshold_c": 30,
            },
            headers=headers,
        )
        terminal = _wait_for_terminal(client, created.json()["task_id"])

    assert created.status_code == 202
    assert terminal["station"] == "ZHHH"
    assert terminal["threshold_c"] == 30
    assert terminal["status"] == "SUCCEEDED"
    assert terminal["publication_status"] == "RELEASED"


def test_server_accepts_zuuu_after_scientific_workflow_onboarding(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        return _report(submission, task_id)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    with TestClient(app) as client:
        created = client.post(
            "/v1/weather/tasks",
            json={
                "request_id": "next-zuuu-20260901-gt31",
                "station": "ZUUU",
                "threshold_c": 31,
            },
            headers=headers,
        )
        terminal = _wait_for_terminal(client, created.json()["task_id"])

    assert created.status_code == 202
    assert terminal["station"] == "ZUUU"
    assert terminal["threshold_c"] == 31
    assert terminal["status"] == "SUCCEEDED"
    assert terminal["publication_status"] == "RELEASED"


def test_server_accepts_zuck_after_scientific_workflow_onboarding(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        return _report(submission, task_id)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    with TestClient(app) as client:
        created = client.post(
            "/v1/weather/tasks",
            json={
                "request_id": "next-zuck-20260901-gt34",
                "station": "ZUCK",
                "threshold_c": 34,
            },
            headers=headers,
        )
        terminal = _wait_for_terminal(client, created.json()["task_id"])

    assert created.status_code == 202
    assert terminal["station"] == "ZUCK"
    assert terminal["threshold_c"] == 34
    assert terminal["status"] == "SUCCEEDED"
    assert terminal["publication_status"] == "RELEASED"


def test_restart_marks_unfinished_in_process_work_failed(tmp_path) -> None:
    database = tmp_path / "weather.sqlite3"
    repository = WeatherApiTaskRepository(database)
    submission = WeatherTaskSubmission(
        request_id="unfinished", station="ZBAA", threshold_c=29
    )
    task, created = repository.create_or_get(submission)
    assert created is True
    assert repository.mark_running(task.task_id) is True

    assert repository.fail_unfinished_after_restart() == 1
    failed = repository.get(task.task_id)
    assert failed is not None
    assert failed.status is ApiTaskStatus.FAILED
    assert failed.error is not None
    assert failed.error.code == "SERVICE_RESTARTED"
