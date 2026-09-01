"""Persistent HTTP task resources for the thin Weather Agent API shell."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, model_validator

from weather_agent.models import (
    SUPPORTED_STATIONS,
    TaskDecisionReport,
    TaskPublicationStatus,
    WeatherTaskAnswer,
)


class ApiTaskStatus(str, Enum):
    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    SUCCEEDED = "SUCCEEDED"
    FAILED = "FAILED"


class WeatherTaskSubmission(BaseModel):
    """Stable external request contract; deployment owns tools and vision."""

    model_config = ConfigDict(extra="forbid")

    request_id: str = Field(min_length=1, max_length=200)
    station: str
    threshold_c: float

    @model_validator(mode="after")
    def validate_station(self) -> "WeatherTaskSubmission":
        if self.station not in SUPPORTED_STATIONS:
            raise ValueError(f"unsupported station: {self.station}")
        return self


class ApiTaskError(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=1)
    message: str = Field(min_length=1)


class WeatherApiTask(BaseModel):
    """Pollable resource returned by POST and GET endpoints."""

    model_config = ConfigDict(extra="forbid")

    task_id: str = Field(min_length=1)
    request_id: str = Field(min_length=1)
    station: str
    threshold_c: float
    status: ApiTaskStatus
    created_at: datetime
    started_at: datetime | None = None
    completed_at: datetime | None = None
    answer: WeatherTaskAnswer | None = None
    publication_status: TaskPublicationStatus | None = None
    report: TaskDecisionReport | None = None
    error: ApiTaskError | None = None
    status_url: str = Field(min_length=1)

    @model_validator(mode="after")
    def validate_terminal_state(self) -> "WeatherApiTask":
        timestamps = (self.created_at, self.started_at, self.completed_at)
        if any(item is not None and item.tzinfo is None for item in timestamps):
            raise ValueError("API task timestamps must be timezone-aware")
        if self.status is ApiTaskStatus.SUCCEEDED:
            if self.report is None or self.error is not None:
                raise ValueError("successful API task requires report and no error")
            if self.completed_at is None:
                raise ValueError("successful API task requires completed_at")
        elif self.status is ApiTaskStatus.FAILED:
            if self.error is None or self.completed_at is None:
                raise ValueError("failed API task requires error and completed_at")
            if self.report is not None or self.answer is not None:
                raise ValueError("failed API task cannot expose a weather result")
        elif self.report is not None or self.answer is not None or self.error is not None:
            raise ValueError("non-terminal API task cannot expose result or error")
        return self


class IdempotencyConflictError(ValueError):
    pass


class WeatherApiTaskRepository:
    def __init__(self, database_path: str | Path) -> None:
        self.database_path = str(database_path)
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.database_path, timeout=30)
        connection.row_factory = sqlite3.Row
        return connection

    def _initialize(self) -> None:
        with self._connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS weather_api_tasks (
                    task_id TEXT PRIMARY KEY,
                    request_id TEXT NOT NULL UNIQUE,
                    station TEXT NOT NULL,
                    threshold_c REAL NOT NULL,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    started_at TEXT,
                    completed_at TEXT,
                    report_json TEXT,
                    error_code TEXT,
                    error_message TEXT
                );
                CREATE INDEX IF NOT EXISTS weather_api_task_status
                ON weather_api_tasks (status, created_at);
                """
            )

    def create_or_get(
        self, submission: WeatherTaskSubmission
    ) -> tuple[WeatherApiTask, bool]:
        now = datetime.now(timezone.utc)
        task_id = str(uuid4())
        with self._connect() as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                "SELECT * FROM weather_api_tasks WHERE request_id = ?",
                (submission.request_id,),
            ).fetchone()
            if row is not None:
                if (
                    row["station"] != submission.station
                    or float(row["threshold_c"]) != submission.threshold_c
                ):
                    raise IdempotencyConflictError(
                        "request_id already belongs to a different weather task"
                    )
                return self._row_to_task(row), False
            connection.execute(
                """
                INSERT INTO weather_api_tasks (
                    task_id, request_id, station, threshold_c, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    task_id,
                    submission.request_id,
                    submission.station,
                    submission.threshold_c,
                    ApiTaskStatus.QUEUED.value,
                    now.isoformat(),
                ),
            )
        task = self.get(task_id)
        assert task is not None
        return task, True

    def get(self, task_id: str) -> WeatherApiTask | None:
        with self._connect() as connection:
            row = connection.execute(
                "SELECT * FROM weather_api_tasks WHERE task_id = ?", (task_id,)
            ).fetchone()
        return self._row_to_task(row) if row is not None else None

    def mark_running(self, task_id: str) -> bool:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as connection:
            cursor = connection.execute(
                """
                UPDATE weather_api_tasks
                SET status = ?, started_at = ?
                WHERE task_id = ? AND status = ?
                """,
                (
                    ApiTaskStatus.RUNNING.value,
                    now,
                    task_id,
                    ApiTaskStatus.QUEUED.value,
                ),
            )
        return cursor.rowcount == 1

    def complete(self, task_id: str, report: TaskDecisionReport) -> None:
        if report.task_id != task_id:
            raise ValueError("API task and weather report ids must match")
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as connection:
            cursor = connection.execute(
                """
                UPDATE weather_api_tasks
                SET status = ?, completed_at = ?, report_json = ?,
                    error_code = NULL, error_message = NULL
                WHERE task_id = ? AND status = ?
                """,
                (
                    ApiTaskStatus.SUCCEEDED.value,
                    now,
                    report.model_dump_json(),
                    task_id,
                    ApiTaskStatus.RUNNING.value,
                ),
            )
        if cursor.rowcount != 1:
            raise ValueError("API task is not running")

    def fail(self, task_id: str, code: str, message: str) -> None:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as connection:
            cursor = connection.execute(
                """
                UPDATE weather_api_tasks
                SET status = ?, completed_at = ?, report_json = NULL,
                    error_code = ?, error_message = ?
                WHERE task_id = ? AND status IN (?, ?)
                """,
                (
                    ApiTaskStatus.FAILED.value,
                    now,
                    code,
                    message,
                    task_id,
                    ApiTaskStatus.QUEUED.value,
                    ApiTaskStatus.RUNNING.value,
                ),
            )
        if cursor.rowcount != 1:
            raise ValueError("API task is already terminal or missing")

    def fail_unfinished_after_restart(self) -> int:
        """Never leave tasks permanently RUNNING after an in-process worker restart."""
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as connection:
            cursor = connection.execute(
                """
                UPDATE weather_api_tasks
                SET status = ?, completed_at = ?, error_code = ?,
                    error_message = ?
                WHERE status IN (?, ?)
                """,
                (
                    ApiTaskStatus.FAILED.value,
                    now,
                    "SERVICE_RESTARTED",
                    "Weather Agent service restarted before task completion; submit a new request_id to retry.",
                    ApiTaskStatus.QUEUED.value,
                    ApiTaskStatus.RUNNING.value,
                ),
            )
        return cursor.rowcount

    @staticmethod
    def _row_to_task(row: sqlite3.Row) -> WeatherApiTask:
        report = (
            TaskDecisionReport.model_validate_json(row["report_json"])
            if row["report_json"]
            else None
        )
        error = (
            ApiTaskError(code=row["error_code"], message=row["error_message"])
            if row["error_code"]
            else None
        )
        return WeatherApiTask(
            task_id=row["task_id"],
            request_id=row["request_id"],
            station=row["station"],
            threshold_c=float(row["threshold_c"]),
            status=ApiTaskStatus(row["status"]),
            created_at=datetime.fromisoformat(row["created_at"]),
            started_at=(
                datetime.fromisoformat(row["started_at"])
                if row["started_at"]
                else None
            ),
            completed_at=(
                datetime.fromisoformat(row["completed_at"])
                if row["completed_at"]
                else None
            ),
            answer=report.answer if report else None,
            publication_status=report.publication_status if report else None,
            report=report,
            error=error,
            status_url=f"/v1/weather/tasks/{row['task_id']}",
        )


def safe_task_error(error: BaseException) -> tuple[str, str]:
    """Return stable public failure data without leaking provider request details."""
    return type(error).__name__, "Weather analysis failed; inspect the task audit logs."
