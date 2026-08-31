"""SQLite persistence for airport-day state and append-only signals."""

from __future__ import annotations

import sqlite3
from datetime import date
from pathlib import Path

from weather_agent.models import (
    EvidencePackage,
    HeatingDecisionTrace,
    ThresholdDecisionTrace,
    WeatherSignal,
    WeatherState,
)
from weather_agent.investigation import InvestigationTrace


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
                    signal_json TEXT NOT NULL,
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
                    station TEXT NOT NULL,
                    as_of TEXT NOT NULL,
                    strategy_version TEXT NOT NULL,
                    trace_json TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (station, as_of, strategy_version)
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
                """
            )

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
        with self._connect() as connection:
            connection.execute(
                """
                INSERT INTO weather_signals (station, as_of, signal_json)
                VALUES (?, ?, ?)
                """,
                (signal.station, signal.as_of.isoformat(), signal.model_dump_json()),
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
            if decision_trace is not None:
                connection.execute(
                    """
                    INSERT INTO weather_decision_traces (
                        station, as_of, strategy_version, trace_json
                    ) VALUES (?, ?, ?, ?)
                    ON CONFLICT(station, as_of, strategy_version) DO NOTHING
                    """,
                    (
                        decision_trace.station,
                        decision_trace.as_of.isoformat(),
                        decision_trace.strategy_version,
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
                WHERE station = ? ORDER BY as_of, strategy_version
                """,
                (station,),
            ).fetchall()
        traces: list[HeatingDecisionTrace | ThresholdDecisionTrace] = []
        for row in rows:
            payload = row[0]
            if '"investigation_case_file"' in payload:
                traces.append(ThresholdDecisionTrace.model_validate_json(payload))
            else:
                traces.append(HeatingDecisionTrace.model_validate_json(payload))
        return traces

    def save_investigation(self, trace: InvestigationTrace) -> None:
        """Persist one immutable investigation trace for later learning."""
        if trace.completed_at is None:
            raise ValueError("cannot persist an incomplete investigation")
        with self._connect() as connection:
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

    def claim_shadow_slot(
        self, station: str, local_date: date, local_time: str, threshold_c: float
    ) -> bool:
        """Atomically claim one due shadow slot; failed slots may be retried."""
        with self._connect() as connection:
            row = connection.execute(
                """
                SELECT status FROM weather_shadow_slots
                WHERE station = ? AND local_date = ? AND local_time = ?
                  AND threshold_c = ?
                """,
                (station, local_date.isoformat(), local_time, threshold_c),
            ).fetchone()
            if row and row[0] in {"RUNNING", "SUCCEEDED"}:
                return False
            connection.execute(
                """
                INSERT INTO weather_shadow_slots (
                    station, local_date, local_time, threshold_c, status
                ) VALUES (?, ?, ?, ?, 'RUNNING')
                ON CONFLICT(station, local_date, local_time, threshold_c)
                DO UPDATE SET status = 'RUNNING', error_type = NULL,
                              updated_at = CURRENT_TIMESTAMP
                """,
                (station, local_date.isoformat(), local_time, threshold_c),
            )
        return True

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
