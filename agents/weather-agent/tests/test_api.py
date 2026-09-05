from __future__ import annotations

import asyncio
import sqlite3
import time
import pytest
from datetime import date, datetime, timezone

from fastapi.testclient import TestClient

from weather_agent.api import create_app
from weather_agent.api_tasks import (
    AutomaticEntryTaskAlreadyExistsError,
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
from weather_agent.investigation import InvestigationRunStatus, InvestigationTrace
from weather_agent.repository import SQLiteWeatherRepository


def test_model_profile_is_validated_persisted_and_bound_to_request(tmp_path):
    config = _config(tmp_path)
    config.tencent_pro = LLMConfig(provider='openai_compatible', api_mode='chat_completions',
        base_url='https://tokenhub.tencentmaas.com/plan/v3', api_key='offline', model='deepseek-v4-pro')
    calls = []

    async def runner(submission, task_id):
        calls.append(submission.model_profile)
        return _report(submission, task_id)

    headers = {'Authorization': 'Bearer service-secret'}
    body = {'request_id': 'manual-pro', 'station': 'ZBAA', 'threshold_c': 29, 'model_profile': 'tencent_pro'}
    with TestClient(create_app(config, runner=runner)) as client:
        response = client.post('/v1/weather/tasks', json=body, headers=headers)
        assert response.status_code == 202
        task_id = response.json()['task_id']
        assert _wait_for_terminal(client, task_id)['model_profile'] == 'tencent_pro'
        assert client.post('/v1/weather/tasks', json=body, headers=headers).status_code == 200
        assert client.post('/v1/weather/tasks', json={**body, 'model_profile': 'flash'}, headers=headers).status_code == 409
        assert client.post('/v1/weather/tasks', json={**body, 'model_profile': 'arbitrary'}, headers=headers).status_code == 422
        assert calls == ['tencent_pro']
    persisted = WeatherApiTaskRepository(config.weather.database).get(task_id)
    assert persisted.model_profile == 'tencent_pro'


def test_unconfigured_pro_fails_before_creating_paid_task(tmp_path):
    config = _config(tmp_path)

    async def runner(*args):
        raise AssertionError('must not start a model')

    with TestClient(create_app(config, runner=runner)) as client:
        response = client.post('/v1/weather/tasks', headers={'Authorization': 'Bearer service-secret'},
            json={'request_id': 'missing-pro', 'station': 'ZBAA', 'threshold_c': 29, 'model_profile': 'tencent_pro'})
        assert response.status_code == 503
    assert WeatherApiTaskRepository(config.weather.database).list_recent() == []


def test_selected_model_reaches_workflow_without_changing_vision_or_global_config(tmp_path, monkeypatch):
    from types import SimpleNamespace
    from weather_agent.api import _default_runner
    import weather_agent.cli as cli

    config = _config(tmp_path)
    config.tencent_pro = LLMConfig(provider='openai_compatible', api_mode='chat_completions',
        base_url='https://tokenhub.tencentmaas.com/plan/v3', api_key='pro-only', model='deepseek-v4-pro')
    seen = []

    async def analyze(*args, **kwargs):
        llm, vision = args[4], args[6]
        seen.append((llm.model, llm.require_api_key(), vision.resolve_llm(llm).require_api_key()))
        return SimpleNamespace(task_report='offline-report')

    monkeypatch.setattr(cli, '_analyze', analyze)
    runner = _default_runner(config)
    for profile in ('tencent_pro', 'flash'):
        submission = WeatherTaskSubmission(request_id=profile, station='ZBAA', threshold_c=29, model_profile=profile)
        assert asyncio.run(runner(submission, profile)) == 'offline-report'
    assert seen == [('deepseek-v4-pro', 'pro-only', 'unused-test-key'), ('test-model', 'unused-test-key', 'unused-test-key')]
    assert config.llm.model == 'test-model'


def test_old_database_tasks_get_default_profile(tmp_path):
    database = tmp_path / 'legacy.db'
    repository = WeatherApiTaskRepository(database)
    task, _ = repository.create_or_get(WeatherTaskSubmission(request_id='legacy', station='ZBAA', threshold_c=29))
    with sqlite3.connect(database) as connection:
        connection.execute('ALTER TABLE weather_api_tasks DROP COLUMN model_profile')
    restored = WeatherApiTaskRepository(database).get(task.task_id)
    assert restored.model_profile == 'flash'


@pytest.mark.parametrize('station', ['ZUCK', 'ZHHH', 'KDAL'])
def test_market_uuid_churn_does_not_schedule_after_success(tmp_path, station):
    calls = []

    async def runner(submission, task_id):
        calls.append(task_id)
        return _report(submission, task_id)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    body = {"request_id": "model-entry:47943:117:first", "station": station, "threshold_c": 34}
    with TestClient(app) as client:
        first = client.post('/v1/weather/tasks', json=body, headers=headers)
        assert first.status_code == 202
        task_id = first.json()['task_id']
        assert _wait_for_terminal(client, task_id)['decision'] == 'YES'
        for round_number in range(118, 301):
            duplicate = client.post('/v1/weather/tasks', json={**body, 'request_id': f'model-entry:99999:{round_number}:new'}, headers=headers)
            assert duplicate.status_code == 409
            assert duplicate.json()['detail']['code'] == 'AUTOMATIC_ENTRY_TASK_ALREADY_EXISTS'
        assert client.post('/v1/weather/tasks', json=body, headers=headers).status_code == 200
        assert calls == [task_id]


def test_market_guard_survives_restart_failure_and_local_midnight(tmp_path, monkeypatch):
    import weather_agent.api_tasks as module
    from concurrent.futures import ThreadPoolExecutor
    instant = datetime(2026, 9, 5, 15, 59, tzinfo=timezone.utc)

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return instant.astimezone(tz)

    monkeypatch.setattr(module, 'datetime', Clock)
    database = tmp_path / 'isolated.db'
    repository = WeatherApiTaskRepository(database)
    body = WeatherTaskSubmission(request_id='model-entry:1:1:old', station='ZUCK', threshold_c=34)
    first, _ = repository.create_or_get(body)
    repository.fail(first.task_id, 'TEST_FAILURE', 'offline')
    repository = WeatherApiTaskRepository(database)
    with pytest.raises(AutomaticEntryTaskAlreadyExistsError):
        repository.create_or_get(body.model_copy(update={'request_id': 'model-entry:1:2:new'}))
    # A new Shanghai day, although UTC is still September 5, has its own slot.
    instant = datetime(2026, 9, 5, 16, 1, tzinfo=timezone.utc)

    def submit(index):
        try:
            return repository.create_or_get(body.model_copy(update={'request_id': f'model-entry:2:{index}:new'}))[1]
        except AutomaticEntryTaskAlreadyExistsError:
            return False

    with ThreadPoolExecutor(max_workers=4) as pool:
        assert sum(pool.map(submit, range(12))) == 1
    # Manual scientific investigations retain the public multi-round contract.
    for index in range(2):
        assert repository.create_or_get(body.model_copy(update={'request_id': f'manual:{index}'}))[1]


def test_market_guard_allows_one_service_shutdown_recovery(tmp_path):
    repository = WeatherApiTaskRepository(tmp_path / 'isolated.db')
    first_body = WeatherTaskSubmission(
        request_id='model-entry:1:1:first', station='ZBAA', threshold_c=29,
    )
    first, created = repository.create_or_get(first_body)
    assert created is True
    repository.fail(first.task_id, 'SERVICE_SHUTDOWN', 'offline test interruption')

    replacement, created = repository.create_or_get(
        first_body.model_copy(update={'request_id': 'model-entry:1:2:recovery'})
    )
    assert created is True
    assert replacement.task_id != first.task_id

    with pytest.raises(AutomaticEntryTaskAlreadyExistsError):
        repository.create_or_get(
            first_body.model_copy(update={'request_id': 'model-entry:1:3:blocked'})
        )


def test_market_guard_allows_bounded_new_evidence_versions(tmp_path):
    repository = WeatherApiTaskRepository(tmp_path / 'isolated.db')
    base = WeatherTaskSubmission(
        request_id='model-entry:v3:assessment:evidence-a:1:first', station='ZBAA', threshold_c=29,
    )
    first, created = repository.create_or_get(base)
    assert created is True
    assert repository.create_or_get(
        base.model_copy(update={'request_id': 'model-entry:v3:assessment:evidence-b:2:second'})
    )[1] is True
    assert repository.create_or_get(
        base.model_copy(update={'request_id': 'model-entry:v3:assessment:evidence-c:3:third'})
    )[1] is True
    with pytest.raises(AutomaticEntryTaskAlreadyExistsError):
        repository.create_or_get(
            base.model_copy(update={'request_id': 'model-entry:v3:assessment:evidence-d:4:blocked'})
        )
    with pytest.raises(AutomaticEntryTaskAlreadyExistsError):
        repository.create_or_get(
            base.model_copy(update={'request_id': 'model-entry:v3:assessment:evidence-a:5:duplicate'})
        )
    assert repository.get(first.task_id) is not None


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
        predictability=Predictability.MEDIUM,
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
        publication_failures=(
            [] if released else ["MISSING_REQUIREMENT:surface_radiation"]
        ),
        station_policy_version=(
            "zhhh-v5"
            if submission.station == "ZHHH"
            else "zuuu-v4"
            if submission.station == "ZUUU"
            else "zuck-v4"
            if submission.station == "ZUCK"
            else "zspd-v2"
            if submission.station == "ZSPD"
            else "zsqd-v2"
            if submission.station == "ZSQD"
            else "rksi-v2"
            if submission.station == "RKSI"
            else "rkpk-v1"
            if submission.station == "RKPK"
            else "uuww-v1"
            if submission.station == "UUWW"
            else "llbg-v1"
            if submission.station == "LLBG"
            else "fact-v1"
            if submission.station == "FACT"
            else "saez-v1"
            if submission.station == "SAEZ"
            else "kdal-v4"
            if submission.station == "KDAL"
            else "zbaa-v9"
        ),
        case_file_version="scientific-case-file-v4",
        decision_strategy_version="scientific-threshold-debate-v4",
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
        if payload["status"] in {"COMPLETED", "FAILED"}:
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
        audit = client.get(
            f"/v1/weather/tasks/{task_id}/audit", headers=headers
        )
        assert terminal["status"] == "COMPLETED"
        assert terminal["decision"] == "YES"
        assert terminal["confidence"] == "MEDIUM"
        assert terminal["reason"] == "Observed heating chain supports the strict threshold."
        assert terminal["retry_after_seconds"] is None
        assert audit.status_code == 200
        assert audit.json()["task_id"] == task_id
        assert audit.json()["request_id"] == body["request_id"]
        assert "answer" not in terminal
        assert "publication_status" not in terminal
        assert "report" not in terminal
        assert "audit" not in terminal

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
        audit = client.get(
            f"/v1/weather/tasks/{created.json()['task_id']}/audit", headers=headers
        )

    assert terminal["status"] == "COMPLETED"
    assert terminal["decision"] == "WAIT"
    assert terminal["confidence"] == "LOW"
    assert terminal["reason"] == "Required live evidence is missing."
    assert terminal["retry_after_seconds"] == 600
    assert audit.status_code == 200
    assert audit.json()["publication_status"] == "WITHHELD"
    assert audit.json()["predictability"] == "MEDIUM"


def test_list_tasks_supports_operational_filters(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        return _report(submission, task_id)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    with TestClient(app) as client:
        first = client.post(
            "/v1/weather/tasks",
            json={"request_id": "list-zbaa", "station": "ZBAA", "threshold_c": 29},
            headers=headers,
        ).json()
        _wait_for_terminal(client, first["task_id"])
        second = client.post(
            "/v1/weather/tasks",
            json={"request_id": "list-zhhh", "station": "ZHHH", "threshold_c": 30},
            headers=headers,
        ).json()
        _wait_for_terminal(client, second["task_id"])

        assert client.get("/v1/weather/tasks").status_code == 401
        all_tasks = client.get(
            "/v1/weather/tasks?limit=10", headers=headers
        ).json()
        zbaa_tasks = client.get(
            "/v1/weather/tasks?station=ZBAA&status=COMPLETED", headers=headers
        ).json()
        unsupported = client.get(
            "/v1/weather/tasks?station=XXXX", headers=headers
        )

    assert [item["task_id"] for item in all_tasks] == [
        second["task_id"],
        first["task_id"],
    ]
    assert [item["station"] for item in zbaa_tasks] == ["ZBAA"]
    assert unsupported.status_code == 422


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
        audit = client.get(f"/v1/weather/tasks/{task_id}/audit", headers=headers)
        missing = client.get("/v1/weather/tasks/missing", headers=headers)

    assert terminal["status"] == "FAILED"
    assert terminal["decision"] is None
    assert terminal["error"]["code"] == "RuntimeError"
    assert audit.status_code == 409
    assert audit.json()["detail"]["code"] == "AUDIT_NOT_AVAILABLE"
    assert "upstream-secret-token" not in terminal["error"]["message"]
    assert missing.status_code == 404

    persisted = WeatherApiTaskRepository(config.weather.database).get(task_id)
    assert persisted is not None
    assert persisted.status is ApiTaskStatus.FAILED


def test_failed_task_exposes_persisted_stage_and_tool_audit(tmp_path) -> None:
    config = _config(tmp_path)
    api_repository = WeatherApiTaskRepository(config.weather.database)
    submission = WeatherTaskSubmission(
        request_id="failed-audit", station="ZBAA", threshold_c=30
    )
    task, _ = api_repository.create_or_get(submission)
    assert api_repository.mark_running(task.task_id)
    api_repository.fail(task.task_id, "MaxTurnsExceeded", "Weather analysis failed")
    weather_repository = SQLiteWeatherRepository(config.weather.database)
    weather_repository.save_investigation(
        InvestigationTrace(
            investigation_id=task.task_id,
            station="ZBAA",
            as_of=datetime(2026, 9, 2, 3, 0, tzinfo=timezone.utc),
            started_at=datetime(2026, 9, 2, 3, 0, tzinfo=timezone.utc),
            completed_at=datetime(2026, 9, 2, 3, 1, tzinfo=timezone.utc),
            status=InvestigationRunStatus.FAILED,
            error_type="MaxTurnsExceeded",
            failed_stage="scientific_investigation",
            failure_code="INVESTIGATION_OUTPUT_INVALID",
            failure_details=["missing mandatory hypothesis: heating_enhancing"],
        )
    )

    async def runner(submission: WeatherTaskSubmission, task_id: str):
        raise AssertionError("runner must not be called")

    with TestClient(create_app(config, runner=runner)) as client:
        response = client.get(
            f"/v1/weather/tasks/{task.task_id}/failure-audit",
            headers={"Authorization": "Bearer service-secret"},
        )

    assert response.status_code == 200
    assert response.json()["failed_stage"] == "scientific_investigation"
    assert response.json()["error_type"] == "MaxTurnsExceeded"
    assert response.json()["failure_code"] == "INVESTIGATION_OUTPUT_INVALID"
    assert response.json()["failure_details"] == [
        "missing mandatory hypothesis: heating_enhancing"
    ]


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
    assert terminal["status"] == "COMPLETED"
    assert terminal["decision"] == "YES"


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
    assert terminal["status"] == "COMPLETED"
    assert terminal["decision"] == "YES"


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
    assert terminal["status"] == "COMPLETED"
    assert terminal["decision"] == "YES"


def test_server_accepts_zspd_after_scientific_workflow_onboarding(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        return _report(submission, task_id)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    with TestClient(app) as client:
        created = client.post(
            "/v1/weather/tasks",
            json={
                "request_id": "next-zspd-20260902-gt32",
                "station": "ZSPD",
                "threshold_c": 32,
            },
            headers=headers,
        )
        terminal = _wait_for_terminal(client, created.json()["task_id"])

    assert created.status_code == 202
    assert terminal["station"] == "ZSPD"
    assert terminal["threshold_c"] == 32
    assert terminal["status"] == "COMPLETED"
    assert terminal["decision"] == "YES"


def test_server_accepts_zsqd_after_scientific_workflow_onboarding(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        return _report(submission, task_id)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    with TestClient(app) as client:
        created = client.post(
            "/v1/weather/tasks",
            json={
                "request_id": "next-zsqd-20260902-gt30",
                "station": "ZSQD",
                "threshold_c": 30,
            },
            headers=headers,
        )
        terminal = _wait_for_terminal(client, created.json()["task_id"])

    assert created.status_code == 202
    assert terminal["station"] == "ZSQD"
    assert terminal["threshold_c"] == 30
    assert terminal["status"] == "COMPLETED"
    assert terminal["decision"] == "YES"


def test_server_accepts_rksi_after_scientific_workflow_onboarding(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        return _report(submission, task_id)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    with TestClient(app) as client:
        created = client.post(
            "/v1/weather/tasks",
            json={
                "request_id": "next-rksi-20260903-gt30",
                "station": "RKSI",
                "threshold_c": 30,
            },
            headers=headers,
        )
        terminal = _wait_for_terminal(client, created.json()["task_id"])

    assert created.status_code == 202
    assert terminal["station"] == "RKSI"
    assert terminal["threshold_c"] == 30
    assert terminal["status"] == "COMPLETED"
    assert terminal["decision"] == "YES"


def test_server_accepts_rkpk_after_scientific_workflow_onboarding(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        return _report(submission, task_id)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    with TestClient(app) as client:
        created = client.post(
            "/v1/weather/tasks",
            json={
                "request_id": "next-rkpk-20260904-gt30",
                "station": "RKPK",
                "threshold_c": 30,
            },
            headers=headers,
        )
        terminal = _wait_for_terminal(client, created.json()["task_id"])

    assert created.status_code == 202
    assert terminal["station"] == "RKPK"
    assert terminal["threshold_c"] == 30
    assert terminal["status"] == "COMPLETED"
    assert terminal["decision"] == "YES"


def test_server_accepts_uuww_after_scientific_workflow_onboarding(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        return _report(submission, task_id)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    with TestClient(app) as client:
        created = client.post(
            "/v1/weather/tasks",
            json={
                "request_id": "next-uuww-20260904-gt20",
                "station": "UUWW",
                "threshold_c": 20,
            },
            headers=headers,
        )
        terminal = _wait_for_terminal(client, created.json()["task_id"])

    assert created.status_code == 202
    assert terminal["station"] == "UUWW"
    assert terminal["threshold_c"] == 20
    assert terminal["status"] == "COMPLETED"
    assert terminal["decision"] == "YES"


def test_server_accepts_llbg_after_scientific_workflow_onboarding(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        return _report(submission, task_id)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    with TestClient(app) as client:
        created = client.post(
            "/v1/weather/tasks",
            json={
                "request_id": "next-llbg-20260904-gt31",
                "station": "LLBG",
                "threshold_c": 31,
            },
            headers=headers,
        )
        terminal = _wait_for_terminal(client, created.json()["task_id"])

    assert created.status_code == 202
    assert terminal["station"] == "LLBG"
    assert terminal["threshold_c"] == 31
    assert terminal["status"] == "COMPLETED"
    assert terminal["decision"] == "YES"


def test_server_accepts_fact_after_scientific_workflow_onboarding(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        return _report(submission, task_id)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    with TestClient(app) as client:
        created = client.post(
            "/v1/weather/tasks",
            json={
                "request_id": "next-fact-20260904-gt20",
                "station": "FACT",
                "threshold_c": 20,
            },
            headers=headers,
        )
        terminal = _wait_for_terminal(client, created.json()["task_id"])

    assert created.status_code == 202
    assert terminal["station"] == "FACT"
    assert terminal["threshold_c"] == 20
    assert terminal["status"] == "COMPLETED"
    assert terminal["decision"] == "YES"


def test_server_accepts_saez_after_scientific_workflow_onboarding(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        return _report(submission, task_id)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    with TestClient(app) as client:
        created = client.post(
            "/v1/weather/tasks",
            json={
                "request_id": "next-saez-20260904-gt17",
                "station": "SAEZ",
                "threshold_c": 17,
            },
            headers=headers,
        )
        terminal = _wait_for_terminal(client, created.json()["task_id"])

    assert created.status_code == 202
    assert terminal["station"] == "SAEZ"
    assert terminal["threshold_c"] == 17
    assert terminal["status"] == "COMPLETED"
    assert terminal["decision"] == "YES"


def test_server_accepts_kdal_after_scientific_workflow_onboarding(tmp_path) -> None:
    async def runner(submission: WeatherTaskSubmission, task_id: str):
        return _report(submission, task_id)

    app = create_app(_config(tmp_path), runner=runner)
    headers = {"Authorization": "Bearer service-secret"}
    with TestClient(app) as client:
        created = client.post(
            "/v1/weather/tasks",
            json={
                "request_id": "next-kdal-20260901-gt35",
                "station": "KDAL",
                "threshold_c": 35,
            },
            headers=headers,
        )
        terminal = _wait_for_terminal(client, created.json()["task_id"])

    assert created.status_code == 202
    assert terminal["station"] == "KDAL"
    assert terminal["threshold_c"] == 35
    assert terminal["status"] == "COMPLETED"
    assert terminal["decision"] == "YES"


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


def test_repository_migrates_legacy_succeeded_status(tmp_path) -> None:
    database = tmp_path / "weather.sqlite3"
    repository = WeatherApiTaskRepository(database)
    submission = WeatherTaskSubmission(
        request_id="legacy-completed", station="ZBAA", threshold_c=29
    )
    task, _ = repository.create_or_get(submission)
    assert repository.mark_running(task.task_id)
    repository.complete(task.task_id, _report(submission, task.task_id))
    with sqlite3.connect(database) as connection:
        connection.execute(
            "UPDATE weather_api_tasks SET status = 'SUCCEEDED' WHERE task_id = ?",
            (task.task_id,),
        )

    migrated = WeatherApiTaskRepository(database).get(task.task_id)

    assert migrated is not None
    assert migrated.status is ApiTaskStatus.COMPLETED
    assert migrated.decision.value == "YES"


def test_fuse_decision_endpoint_requires_auth_and_returns_decision(tmp_path) -> None:
    from weather_agent.fuse_decision import (
        FuseDecision,
        FuseDecisionAction,
        FuseDecisionRequest,
    )

    async def fuse_runner(request: FuseDecisionRequest) -> FuseDecision:
        assert request.position.asset_id == "no-30"
        return FuseDecision(action=FuseDecisionAction.EXIT, reason="invalidated")

    app = create_app(_config(tmp_path), fuse_runner=fuse_runner)
    headers = {"Authorization": "Bearer service-secret"}
    body = {
        "request_id": "fuse-test",
        "station": "ZBAA",
        "city_name": "Beijing",
        "local_date": "2026-09-04",
        "position": {
            "asset_id": "no-30",
            "bucket_label": "30C",
            "size": 5.0,
            "average_price": 0.85,
            "current_price": 0.82,
            "expires_at": "2026-09-04T23:59:59Z",
        },
        "market": {"best_bid": 0.80, "best_ask": 0.83, "fused": False},
        "speci": {
            "speci_count": 4,
            "count_threshold": 3,
            "is_bucket_shift": True,
            "previous_prediction_c": 30.2,
            "current_prediction_c": 30.8,
            "trigger_type": "SPECI_NEW",
            "latest_report": "ZBAA 040900Z 18006KT 9999 TSRA SCT030CB 31/24 Q1008",
        },
    }

    with TestClient(app) as client:
        assert client.post("/v1/fuse/decisions", json=body).status_code == 401
        response = client.post("/v1/fuse/decisions", json=body, headers=headers)
        assert response.status_code == 200
        assert response.json()["action"] == "exit"
        assert response.json()["reason"] == "invalidated"
