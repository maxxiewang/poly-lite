"""SQLite persistence for airport-day state and append-only signals."""

from __future__ import annotations

import sqlite3
from datetime import date
from pathlib import Path

from weather_agent.models import WeatherSignal, WeatherState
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

                CREATE TABLE IF NOT EXISTS weather_investigations (
                    investigation_id TEXT PRIMARY KEY,
                    station TEXT NOT NULL,
                    as_of TEXT NOT NULL,
                    trace_json TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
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

    def save(self, signal: WeatherSignal, state: WeatherState) -> None:
        """Append the signal and update the current state in one transaction."""
        with self._connect() as connection:
            connection.execute(
                """
                INSERT INTO weather_signals (station, as_of, signal_json)
                VALUES (?, ?, ?)
                """,
                (signal.station, signal.as_of.isoformat(), signal.model_dump_json()),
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
