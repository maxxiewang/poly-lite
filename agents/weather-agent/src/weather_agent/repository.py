"""SQLite persistence for airport-day state and append-only signals."""

from __future__ import annotations

from hashlib import sha256
import sqlite3
from datetime import date
from pathlib import Path

from weather_agent.models import (
    EvidencePackage,
    HeatingDecisionTrace,
    TaskDecisionReport,
    ThresholdDecisionTrace,
    ThresholdTaskIdentity,
    WeatherSignal,
    WeatherState,
)
from weather_agent.investigation import InvestigationRunStatus, InvestigationTrace


class SQLiteWeatherRepository:
    def __init__(self, database_path: str | Path) -> None:
        self.database_path = str(database_path)
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.database_path)
        connection.execute("PRAGMA foreign_keys = ON")
        return connection

    def _initialize(self) -> None:
        with self._connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS weather_states (
                    station TEXT NOT NULL,
                    local_date TEXT NOT NULL,
                    state_json TEXT NOT NULL,
                    PRIMARY KEY (station, local_date)
                );

                CREATE TABLE IF NOT EXISTS weather_signals (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    station TEXT NOT NULL,
                    as_of TEXT NOT NULL,
                    task_id TEXT,
                    signal_json TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );

                CREATE TABLE IF NOT EXISTS weather_analysis_tasks (
                    task_id TEXT PRIMARY KEY,
                    station TEXT NOT NULL,
                    local_date TEXT NOT NULL,
                    as_of TEXT NOT NULL,
                    threshold_c REAL NOT NULL,
                    operator TEXT NOT NULL,
                    policy_version TEXT NOT NULL,
                    task_json TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );

                CREATE TABLE IF NOT EXISTS weather_evidence_snapshots (
                    station TEXT NOT NULL,
                    as_of TEXT NOT NULL,
                    evidence_json TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (station, as_of)
                );

                CREATE TABLE IF NOT EXISTS weather_investigations (
                    investigation_id TEXT PRIMARY KEY,
                    station TEXT NOT NULL,
                    as_of TEXT NOT NULL,
                    trace_json TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );

                CREATE TABLE IF NOT EXISTS weather_decision_traces (
                    decision_trace_id TEXT PRIMARY KEY,
                    task_id TEXT UNIQUE,
                    station TEXT NOT NULL,
                    as_of TEXT NOT NULL,
                    strategy_version TEXT NOT NULL,
                    investigation_id TEXT,
                    threshold_c REAL,
                    operator TEXT,
                    event_definition TEXT,
                    trace_json TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );

                CREATE TABLE IF NOT EXISTS weather_shadow_slots (
                    station TEXT NOT NULL,
                    local_date TEXT NOT NULL,
                    local_time TEXT NOT NULL,
                    threshold_c REAL NOT NULL,
                    status TEXT NOT NULL,
                    signal_as_of TEXT,
                    error_type TEXT,
                    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (station, local_date, local_time, threshold_c)
                );

                CREATE TABLE IF NOT EXISTS weather_task_reports (
                    task_id TEXT PRIMARY KEY,
                    request_id TEXT NOT NULL,
                    station TEXT NOT NULL,
                    local_date TEXT NOT NULL,
                    as_of TEXT NOT NULL,
                    threshold_c REAL NOT NULL,
                    answer TEXT,
                    publication_status TEXT NOT NULL,
                    report_json TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                """
            )
            self._migrate_signal_task_identity(connection)
            self._migrate_decision_trace_identity(connection)
            connection.execute(
                """
                CREATE UNIQUE INDEX IF NOT EXISTS weather_signal_task_identity
                ON weather_signals (task_id) WHERE task_id IS NOT NULL
                """
            )
            connection.execute(
                """
                CREATE INDEX IF NOT EXISTS weather_decision_trace_station_time
                ON weather_decision_traces (station, as_of, strategy_version)
                """
            )
            connection.execute(
                """
                CREATE INDEX IF NOT EXISTS weather_task_report_request
                ON weather_task_reports (request_id, created_at)
                """
            )

    @staticmethod
    def _migrate_signal_task_identity(connection: sqlite3.Connection) -> None:
        columns = {
            row[1] for row in connection.execute("PRAGMA table_info(weather_signals)")
        }
        if "task_id" not in columns:
            connection.execute("ALTER TABLE weather_signals ADD COLUMN task_id TEXT")

    @staticmethod
    def _migrate_decision_trace_identity(connection: sqlite3.Connection) -> None:
        columns = {
            row[1]
            for row in connection.execute(
                "PRAGMA table_info(weather_decision_traces)"
            )
        }
        if "decision_trace_id" in columns:
            return
        connection.execute(
            "ALTER TABLE weather_decision_traces "
            "RENAME TO weather_decision_traces_legacy"
        )
        connection.execute(
            """
            CREATE TABLE weather_decision_traces (
                decision_trace_id TEXT PRIMARY KEY,
                task_id TEXT UNIQUE,
                station TEXT NOT NULL,
                as_of TEXT NOT NULL,
                strategy_version TEXT NOT NULL,
                investigation_id TEXT,
                threshold_c REAL,
                operator TEXT,
                event_definition TEXT,
                trace_json TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        rows = connection.execute(
            """
            SELECT station, as_of, strategy_version, trace_json, created_at
            FROM weather_decision_traces_legacy
            """
        ).fetchall()
        for station, as_of, strategy_version, payload, created_at in rows:
            trace = _parse_decision_trace(payload)
            values = _decision_trace_storage_values(trace)
            connection.execute(
                """
                INSERT INTO weather_decision_traces (
                    decision_trace_id, task_id, station, as_of,
                    strategy_version, investigation_id, threshold_c,
                    operator, event_definition, trace_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    values["decision_trace_id"],
                    values["task_id"],
                    station,
                    as_of,
                    strategy_version,
                    values["investigation_id"],
                    values["threshold_c"],
                    values["operator"],
                    values["event_definition"],
                    payload,
                    created_at,
                ),
            )
        connection.execute("DROP TABLE weather_decision_traces_legacy")

    def load_state(self, station: str, local_date: date) -> WeatherState | None:
        with self._connect() as connection:
            row = connection.execute(
                """
                SELECT state_json FROM weather_states
                WHERE station = ? AND local_date = ?
                """,
                (station, local_date.isoformat()),
            ).fetchone()
        return WeatherState.model_validate_json(row[0]) if row else None

    def save(
        self,
        signal: WeatherSignal,
        state: WeatherState,
        evidence: EvidencePackage | None = None,
        decision_trace: HeatingDecisionTrace | ThresholdDecisionTrace | None = None,
        investigation_trace: InvestigationTrace | None = None,
        task_report: TaskDecisionReport | None = None,
    ) -> None:
        """Append the signal and update the current state in one transaction."""
        if evidence is not None:
            if evidence.station != signal.station or evidence.as_of != signal.as_of:
                raise ValueError("signal and evidence snapshot identity must match")
        if decision_trace is not None:
            if (
                decision_trace.station != signal.station
                or decision_trace.as_of != signal.as_of
            ):
                raise ValueError("signal and decision trace identity must match")
        task_identity = _threshold_task_identity(decision_trace)
        if task_identity is not None and signal.task_id != task_identity.task_id:
            raise ValueError("signal and threshold task identity must match")
        if signal.task_id is not None and task_identity is None:
            raise ValueError("task-bound signal requires a threshold task identity")
        if task_report is not None:
            if signal.task_id != task_report.task_id:
                raise ValueError("signal and task report identity must match")
            if (
                signal.station != task_report.station
                or signal.as_of != task_report.as_of
            ):
                raise ValueError("signal and task report snapshot must match")
            if task_identity is None:
                raise ValueError("task report requires a threshold task identity")
            if (
                task_identity.request_id is not None
                and task_identity.request_id != task_report.request_id
            ):
                raise ValueError("task identity and report request id must match")
        if investigation_trace is not None:
            if investigation_trace.completed_at is None:
                raise ValueError("cannot persist an incomplete investigation")
            if investigation_trace.status is not InvestigationRunStatus.SUCCEEDED:
                raise ValueError("signal can only be saved with a successful investigation")
            if (
                investigation_trace.station != signal.station
                or investigation_trace.as_of != signal.as_of
            ):
                raise ValueError("signal and investigation identity must match")
            if (
                signal.task_id is not None
                and investigation_trace.investigation_id != signal.task_id
            ):
                raise ValueError("signal task and investigation ids must match")
        with self._connect() as connection:
            if task_identity is not None:
                self._insert_task(connection, task_identity)
            connection.execute(
                """
                INSERT INTO weather_signals (station, as_of, task_id, signal_json)
                VALUES (?, ?, ?, ?)
                """,
                (
                    signal.station,
                    signal.as_of.isoformat(),
                    signal.task_id,
                    signal.model_dump_json(),
                ),
            )
            if evidence is not None:
                connection.execute(
                    """
                    INSERT INTO weather_evidence_snapshots (
                        station, as_of, evidence_json
                    ) VALUES (?, ?, ?)
                    ON CONFLICT(station, as_of) DO NOTHING
                    """,
                    (
                        evidence.station,
                        evidence.as_of.isoformat(),
                        evidence.model_dump_json(),
                    ),
                )
                stored_evidence = connection.execute(
                    """
                    SELECT evidence_json FROM weather_evidence_snapshots
                    WHERE station = ? AND as_of = ?
                    """,
                    (evidence.station, evidence.as_of.isoformat()),
                ).fetchone()
                if stored_evidence is None or stored_evidence[0] != evidence.model_dump_json():
                    raise ValueError(
                        "conflicting evidence snapshots for the same station and as_of"
                    )
            if decision_trace is not None:
                values = _decision_trace_storage_values(decision_trace)
                connection.execute(
                    """
                    INSERT INTO weather_decision_traces (
                        decision_trace_id, task_id, station, as_of,
                        strategy_version, investigation_id, threshold_c,
                        operator, event_definition, trace_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        values["decision_trace_id"],
                        values["task_id"],
                        decision_trace.station,
                        decision_trace.as_of.isoformat(),
                        decision_trace.strategy_version,
                        values["investigation_id"],
                        values["threshold_c"],
                        values["operator"],
                        values["event_definition"],
                        decision_trace.model_dump_json(),
                    ),
                )
            connection.execute(
                """
                INSERT INTO weather_states (station, local_date, state_json)
                VALUES (?, ?, ?)
                ON CONFLICT(station, local_date) DO UPDATE SET
                    state_json = excluded.state_json
                """,
                (state.station, state.local_date.isoformat(), state.model_dump_json()),
            )
            if investigation_trace is not None:
                self._insert_investigation(connection, investigation_trace)
            if task_report is not None:
                connection.execute(
                    """
                    INSERT INTO weather_task_reports (
                        task_id, request_id, station, local_date, as_of,
                        threshold_c, answer, publication_status, report_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        task_report.task_id,
                        task_report.request_id,
                        task_report.station,
                        task_report.local_date.isoformat(),
                        task_report.as_of.isoformat(),
                        task_report.threshold_c,
                        task_report.answer.value if task_report.answer else None,
                        task_report.publication_status.value,
                        task_report.model_dump_json(),
                    ),
                )

    def count_signals(self) -> int:
        """Small operational helper used by smoke tests and health checks."""
        with self._connect() as connection:
            row = connection.execute("SELECT COUNT(*) FROM weather_signals").fetchone()
        return int(row[0])

    def list_signals(self, station: str) -> list[WeatherSignal]:
        """Return immutable validated signals in decision-time order."""
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT signal_json FROM weather_signals
                WHERE station = ?
                ORDER BY as_of, id
                """,
                (station,),
            ).fetchall()
        return [WeatherSignal.model_validate_json(row[0]) for row in rows]

    def list_evidence_snapshots(self, station: str) -> list[EvidencePackage]:
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT evidence_json FROM weather_evidence_snapshots
                WHERE station = ? ORDER BY as_of
                """,
                (station,),
            ).fetchall()
        return [EvidencePackage.model_validate_json(row[0]) for row in rows]

    def list_decision_traces(
        self, station: str
    ) -> list[HeatingDecisionTrace | ThresholdDecisionTrace]:
        """Return immutable debate records in decision-time order."""
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT trace_json FROM weather_decision_traces
                WHERE station = ?
                ORDER BY as_of, strategy_version, decision_trace_id
                """,
                (station,),
            ).fetchall()
        traces: list[HeatingDecisionTrace | ThresholdDecisionTrace] = []
        for row in rows:
            traces.append(_parse_decision_trace(row[0]))
        return traces

    def list_analysis_tasks(self, station: str) -> list[ThresholdTaskIdentity]:
        """Return frozen threshold task identities in creation order."""
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT task_json FROM weather_analysis_tasks
                WHERE station = ? ORDER BY as_of, task_id
                """,
                (station,),
            ).fetchall()
        return [ThresholdTaskIdentity.model_validate_json(row[0]) for row in rows]

    def list_task_reports(self, station: str) -> list[TaskDecisionReport]:
        """Return task-centered caller reports in decision-time order."""
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT report_json FROM weather_task_reports
                WHERE station = ? ORDER BY as_of, task_id
                """,
                (station,),
            ).fetchall()
        return [TaskDecisionReport.model_validate_json(row[0]) for row in rows]

    def find_task_reports(self, request_id: str) -> list[TaskDecisionReport]:
        """Resolve all attempts carrying one caller correlation id."""
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT report_json FROM weather_task_reports
                WHERE request_id = ? ORDER BY as_of, task_id
                """,
                (request_id,),
            ).fetchall()
        return [TaskDecisionReport.model_validate_json(row[0]) for row in rows]

    def save_investigation(self, trace: InvestigationTrace) -> None:
        """Persist one finished investigation, including failed runs."""
        if trace.completed_at is None:
            raise ValueError("cannot persist an incomplete investigation")
        with self._connect() as connection:
            if trace.task_identity is not None:
                self._insert_task(connection, trace.task_identity)
            self._insert_investigation(connection, trace)

    @staticmethod
    def _insert_task(
        connection: sqlite3.Connection, task_identity: ThresholdTaskIdentity
    ) -> None:
        connection.execute(
            """
            INSERT INTO weather_analysis_tasks (
                task_id, station, local_date, as_of, threshold_c,
                operator, policy_version, task_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                task_identity.task_id,
                task_identity.station,
                task_identity.local_date.isoformat(),
                task_identity.as_of.isoformat(),
                task_identity.threshold_c,
                task_identity.operator,
                task_identity.policy_version,
                task_identity.model_dump_json(),
            ),
        )

    @staticmethod
    def _insert_investigation(
        connection: sqlite3.Connection, trace: InvestigationTrace
    ) -> None:
        connection.execute(
            """
            INSERT INTO weather_investigations (
                investigation_id, station, as_of, trace_json
            ) VALUES (?, ?, ?, ?)
            """,
            (
                trace.investigation_id,
                trace.station,
                trace.as_of.isoformat(),
                trace.model_dump_json(),
            ),
        )

    def load_investigation(self, investigation_id: str) -> InvestigationTrace | None:
        with self._connect() as connection:
            row = connection.execute(
                """
                SELECT trace_json FROM weather_investigations
                WHERE investigation_id = ?
                """,
                (investigation_id,),
            ).fetchone()
        return InvestigationTrace.model_validate_json(row[0]) if row else None

    def count_investigations(self) -> int:
        with self._connect() as connection:
            row = connection.execute(
                "SELECT COUNT(*) FROM weather_investigations"
            ).fetchone()
        return int(row[0])

    def list_investigations(self, station: str) -> list[InvestigationTrace]:
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT trace_json FROM weather_investigations
                WHERE station = ? ORDER BY as_of, investigation_id
                """,
                (station,),
            ).fetchall()
        return [InvestigationTrace.model_validate_json(row[0]) for row in rows]

    def claim_shadow_slot(
        self, station: str, local_date: date, local_time: str, threshold_c: float
    ) -> bool:
        """Atomically claim a slot; failed or stale running slots may retry."""
        with self._connect() as connection:
            cursor = connection.execute(
                """
                INSERT INTO weather_shadow_slots (
                    station, local_date, local_time, threshold_c, status
                ) VALUES (?, ?, ?, ?, 'RUNNING')
                ON CONFLICT(station, local_date, local_time, threshold_c)
                DO UPDATE SET status = 'RUNNING', error_type = NULL,
                              updated_at = CURRENT_TIMESTAMP
                WHERE weather_shadow_slots.status = 'FAILED'
                   OR (
                       weather_shadow_slots.status = 'RUNNING'
                       AND weather_shadow_slots.updated_at
                           <= datetime('now', '-30 minutes')
                   )
                """,
                (station, local_date.isoformat(), local_time, threshold_c),
            )
        return cursor.rowcount == 1

    def finish_shadow_slot(
        self,
        station: str,
        local_date: date,
        local_time: str,
        threshold_c: float,
        *,
        signal_as_of: str | None = None,
        error_type: str | None = None,
    ) -> None:
        status = "FAILED" if error_type else "SUCCEEDED"
        with self._connect() as connection:
            connection.execute(
                """
                UPDATE weather_shadow_slots
                SET status = ?, signal_as_of = ?, error_type = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE station = ? AND local_date = ? AND local_time = ?
                  AND threshold_c = ?
                """,
                (
                    status,
                    signal_as_of,
                    error_type,
                    station,
                    local_date.isoformat(),
                    local_time,
                    threshold_c,
                ),
            )

    def list_shadow_slots(self, station: str) -> list[dict[str, object]]:
        with self._connect() as connection:
            connection.row_factory = sqlite3.Row
            rows = connection.execute(
                """
                SELECT station, local_date, local_time, threshold_c, status,
                       signal_as_of, error_type
                FROM weather_shadow_slots
                WHERE station = ? ORDER BY local_date, local_time, threshold_c
                """,
                (station,),
            ).fetchall()
        return [dict(row) for row in rows]


def _parse_decision_trace(
    payload: str,
) -> HeatingDecisionTrace | ThresholdDecisionTrace:
    if '"investigation_case_file"' in payload:
        return ThresholdDecisionTrace.model_validate_json(payload)
    return HeatingDecisionTrace.model_validate_json(payload)


def _threshold_task_identity(
    trace: HeatingDecisionTrace | ThresholdDecisionTrace | None,
) -> ThresholdTaskIdentity | None:
    if not isinstance(trace, ThresholdDecisionTrace):
        return None
    return trace.investigation_case_file.task.identity


def _decision_trace_storage_values(
    trace: HeatingDecisionTrace | ThresholdDecisionTrace,
) -> dict[str, str | float | None]:
    payload = trace.model_dump_json()
    if isinstance(trace, ThresholdDecisionTrace):
        case_file = trace.investigation_case_file
        question = case_file.task
        identity = question.identity
        task_id = identity.task_id if identity is not None else case_file.investigation_id
        investigation_id = case_file.investigation_id
        threshold_c = question.threshold_c
        operator = question.operator
        event_definition = question.event_definition
    else:
        task_id = None
        investigation_id = None
        threshold_c = None
        operator = None
        event_definition = None
    decision_trace_id = (
        f"task:{task_id}"
        if task_id is not None
        else f"trace:{sha256(payload.encode('utf-8')).hexdigest()}"
    )
    return {
        "decision_trace_id": decision_trace_id,
        "task_id": task_id,
        "investigation_id": investigation_id,
        "threshold_c": threshold_c,
        "operator": operator,
        "event_definition": event_definition,
    }
