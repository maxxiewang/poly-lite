"""Persistent HTTP task resources for the thin Weather Agent API shell."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta, timezone
from enum import Enum
from pathlib import Path
from uuid import uuid4
from typing import Literal
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field, model_validator

from weather_agent.models import (
    Predictability,
    SUPPORTED_STATIONS,
    TaskDecisionReport,
    TaskPublicationStatus,
)
from weather_agent.investigation import InvestigationTrace
from weather_agent.profiles import StationProfileRepository


# Entry orchestration owns the evidence fingerprint. The API uses it only to
# enforce a bounded number of genuinely new, frozen investigations; it never
# interprets market prices or decides whether evidence is material.
MARKET_ENTRY_MAX_EVIDENCE_VERSIONS = 3


def _market_entry_evidence_key(request_id: str) -> str | None:
    """Return the caller's v3 evidence identity, or None for legacy callers."""
    parts = request_id.split(":")
    if len(parts) >= 6 and parts[:2] == ["model-entry", "v3"] and parts[3]:
        return parts[3]
    return None


class ApiTaskStatus(str, Enum):
    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"


class WeatherDecision(str, Enum):
    """The only business decision exposed to the calling application."""

    YES = "YES"
    NO = "NO"
    WAIT = "WAIT"


class WeatherTaskSubmission(BaseModel):
    """Stable external request contract; deployment owns tools and vision."""

    model_config = ConfigDict(extra="forbid")

    request_id: str = Field(min_length=1, max_length=200)
    station: str
    threshold_c: float
    model_profile: Literal["flash", "tencent_pro"] = "flash"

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
    model_profile: Literal["flash", "tencent_pro"] = "flash"
    status: ApiTaskStatus
    created_at: datetime
    started_at: datetime | None = None
    completed_at: datetime | None = None
    decision: WeatherDecision | None = None
    confidence: Predictability | None = None
    reason: str | None = None
    retry_after_seconds: int | None = Field(default=None, ge=1)
    error: ApiTaskError | None = None
    status_url: str = Field(min_length=1)

    @model_validator(mode="after")
    def validate_terminal_state(self) -> "WeatherApiTask":
        timestamps = (self.created_at, self.started_at, self.completed_at)
        if any(item is not None and item.tzinfo is None for item in timestamps):
            raise ValueError("API task timestamps must be timezone-aware")
        if self.status is ApiTaskStatus.COMPLETED:
            if self.error is not None:
                raise ValueError("completed API task cannot contain an error")
            if self.completed_at is None:
                raise ValueError("completed API task requires completed_at")
            if self.decision is None or self.confidence is None or not self.reason:
                raise ValueError(
                    "completed API task requires decision, confidence and reason"
                )
            if (
                self.decision is not WeatherDecision.WAIT
                and self.retry_after_seconds is not None
            ):
                raise ValueError("only WAIT decisions may request a retry")
        elif self.status is ApiTaskStatus.FAILED:
            if self.error is None or self.completed_at is None:
                raise ValueError("failed API task requires error and completed_at")
            if self.decision is not None:
                raise ValueError("failed API task cannot expose a weather result")
        elif any(
            value is not None
            for value in (
                self.decision,
                self.confidence,
                self.reason,
                self.retry_after_seconds,
                self.error,
            )
        ):
            raise ValueError("non-terminal API task cannot expose result or error")
        return self


class IdempotencyConflictError(ValueError):
    pass


class AutomaticEntryTaskAlreadyExistsError(ValueError):
    """The market loop may not start another investigation of today's question."""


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
                CREATE INDEX IF NOT EXISTS weather_api_entry_question
                ON weather_api_tasks (station, threshold_c, created_at)
                WHERE request_id LIKE 'model-entry:%';
                """
            )
            # This API contract was simplified before external production use.
            columns = {row[1] for row in connection.execute("PRAGMA table_info(weather_api_tasks)")}
            if "model_profile" not in columns:
                connection.execute("ALTER TABLE weather_api_tasks ADD COLUMN model_profile TEXT NOT NULL DEFAULT 'flash'")
            # Preserve already persisted local tasks during the status rename.
            connection.execute(
                "UPDATE weather_api_tasks SET status = ? WHERE status = ?",
                (ApiTaskStatus.COMPLETED.value, "SUCCEEDED"),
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
                    or row["model_profile"] != submission.model_profile
                ):
                    raise IdempotencyConflictError(
                        "request_id already belongs to a different weather task"
                    )
                return self._row_to_task(row), False
            if submission.request_id.startswith("model-entry:"):
                # Defense against old/multiple market workers generating fresh
                # UUIDs. v3 requests may create a bounded new investigation
                # only for a *new deterministic evidence identity*. Legacy
                # callers retain the old one-question-per-day behavior.
                zone = ZoneInfo(StationProfileRepository().load(submission.station).timezone)
                day_start = now.astimezone(zone).replace(hour=0, minute=0, second=0, microsecond=0)
                existing = connection.execute(
                    """SELECT task_id, request_id, error_code FROM weather_api_tasks
                    WHERE request_id LIKE 'model-entry:%' AND station=? AND threshold_c=?
                    AND julianday(created_at)>=julianday(?) AND julianday(created_at)<julianday(?)
                    ORDER BY created_at ASC""",
                    (submission.station, submission.threshold_c,
                     day_start.isoformat(), (day_start + timedelta(days=1)).isoformat()),
                ).fetchall()
                evidence_key = _market_entry_evidence_key(submission.request_id)
                existing_keys = [_market_entry_evidence_key(row["request_id"]) for row in existing]
                known_keys = {key for key in existing_keys if key is not None}
                same_evidence = [
                    row for row, key in zip(existing, existing_keys, strict=True)
                    if key == evidence_key
                ]
                service_recovery = (
                    evidence_key is not None
                    and len(same_evidence) == 1
                    and same_evidence[0]["error_code"] in {"SERVICE_SHUTDOWN", "SERVICE_RESTARTED"}
                )
                legacy_service_recovery = (
                    evidence_key is None
                    and len(existing) == 1
                    and existing[0]["error_code"] in {"SERVICE_SHUTDOWN", "SERVICE_RESTARTED"}
                )
                new_evidence = (
                    evidence_key is not None
                    and evidence_key not in known_keys
                    and len(known_keys) < MARKET_ENTRY_MAX_EVIDENCE_VERSIONS
                    and all(key is not None for key in existing_keys)
                )
                if existing and not (service_recovery or legacy_service_recovery or new_evidence):
                    raise AutomaticEntryTaskAlreadyExistsError(
                        f"Automatic entry investigation already exists for this airport/local date/threshold: {existing[0]['task_id']}; no automatic rerun without new evidence."
                    )
            connection.execute(
                """
                INSERT INTO weather_api_tasks (
                    task_id, request_id, station, threshold_c, status, created_at, model_profile
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    task_id,
                    submission.request_id,
                    submission.station,
                    submission.threshold_c,
                    ApiTaskStatus.QUEUED.value,
                    now.isoformat(),
                    submission.model_profile,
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

    def list_recent(
        self,
        *,
        station: str | None = None,
        status: ApiTaskStatus | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[WeatherApiTask]:
        clauses: list[str] = []
        parameters: list[object] = []
        if station is not None:
            clauses.append("station = ?")
            parameters.append(station)
        if status is not None:
            clauses.append("status = ?")
            parameters.append(status.value)
        where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
        parameters.extend((limit, offset))
        with self._connect() as connection:
            rows = connection.execute(
                f"""
                SELECT * FROM weather_api_tasks
                {where}
                ORDER BY created_at DESC
                LIMIT ? OFFSET ?
                """,
                parameters,
            ).fetchall()
        return [self._row_to_task(row) for row in rows]

    def get_audit(self, task_id: str) -> TaskDecisionReport | None:
        with self._connect() as connection:
            row = connection.execute(
                "SELECT report_json FROM weather_api_tasks WHERE task_id = ?",
                (task_id,),
            ).fetchone()
        if row is None or not row["report_json"]:
            return None
        return TaskDecisionReport.model_validate_json(row["report_json"])

    def get_failure_audit(self, task_id: str) -> InvestigationTrace | None:
        """Read the failed scientific trace persisted before the API task failed."""
        try:
            with self._connect() as connection:
                row = connection.execute(
                    """
                    SELECT trace_json FROM weather_investigations
                    WHERE investigation_id = ?
                    """,
                    (task_id,),
                ).fetchone()
        except sqlite3.OperationalError:
            # Unit-test runners and a brand-new database may not have initialized
            # the scientific repository yet.
            return None
        if row is None:
            return None
        trace = InvestigationTrace.model_validate_json(row["trace_json"])
        return trace if trace.status.value == "FAILED" else None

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
                    ApiTaskStatus.COMPLETED.value,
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
        decision = _decision_from_report(report) if report else None
        return WeatherApiTask(
            task_id=row["task_id"],
            request_id=row["request_id"],
            station=row["station"],
            threshold_c=float(row["threshold_c"]),
            model_profile=row["model_profile"],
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
            decision=decision,
            confidence=_confidence_from_report(report) if report else None,
            reason=_reason_from_report(report) if report else None,
            retry_after_seconds=_retry_after_seconds(report) if report else None,
            error=error,
            status_url=f"/v1/weather/tasks/{row['task_id']}",
        )


def _decision_from_report(report: TaskDecisionReport) -> WeatherDecision:
    if report.publication_status is TaskPublicationStatus.WITHHELD:
        return WeatherDecision.WAIT
    if report.answer is None:  # protected again by TaskDecisionReport validation
        raise ValueError("released weather report has no answer")
    return WeatherDecision(report.answer.value)


def _reason_from_report(report: TaskDecisionReport) -> str:
    if report.publication_status is TaskPublicationStatus.WITHHELD:
        return report.publication_reason
    return report.decision_reason


def _confidence_from_report(report: TaskDecisionReport) -> Predictability:
    if report.publication_status is TaskPublicationStatus.WITHHELD:
        return Predictability.LOW
    return report.predictability


def _retry_after_seconds(report: TaskDecisionReport) -> int | None:
    """Suggest a new task instead of retrying an unchanged JAXA pixel in-place."""
    if report.publication_status is not TaskPublicationStatus.WITHHELD:
        return None
    availability_sensitive = (
        "MISSING_REQUIREMENT:",
        "REQUIRED_SEMANTIC_EVIDENCE_NOT_CITED",
    )
    if any(
        failure.startswith(availability_sensitive)
        for failure in report.publication_failures
    ):
        return 600
    return None


def external_result_fields(report: TaskDecisionReport) -> dict[str, object]:
    """Return the compact business result shared by HTTP and CLI callers."""
    return {
        "decision": _decision_from_report(report).value,
        "confidence": _confidence_from_report(report).value,
        "reason": _reason_from_report(report),
        "retry_after_seconds": _retry_after_seconds(report),
    }


def safe_task_error(error: BaseException) -> tuple[str, str]:
    """Return stable public failure data without leaking provider request details."""
    return type(error).__name__, "Weather analysis failed; inspect the task audit logs."
