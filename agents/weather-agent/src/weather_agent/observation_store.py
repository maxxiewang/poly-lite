"""Persistence for raw upstream weather records and ingestion timestamps."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any


class SQLiteRawWeatherStore:
    def __init__(self, database_path: str | Path) -> None:
        self.database_path = str(database_path)
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(self.database_path)

    def _initialize(self) -> None:
        with self._connect() as connection:
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS raw_weather_records (
                    source_type TEXT NOT NULL,
                    station TEXT NOT NULL,
                    record_key TEXT NOT NULL,
                    observed_at TEXT NOT NULL,
                    source_available_at TEXT NOT NULL,
                    first_seen_at TEXT NOT NULL,
                    last_seen_at TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    PRIMARY KEY (source_type, station, record_key)
                )
                """
            )

    def archive(
        self,
        *,
        source_type: str,
        station: str,
        record_key: str,
        observed_at: datetime,
        source_available_at: datetime,
        fetched_at: datetime,
        payload: dict[str, Any],
    ) -> None:
        payload_json = json.dumps(
            payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True
        )
        with self._connect() as connection:
            connection.execute(
                """
                INSERT INTO raw_weather_records (
                    source_type, station, record_key, observed_at,
                    source_available_at, first_seen_at, last_seen_at, payload_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(source_type, station, record_key) DO UPDATE SET
                    last_seen_at = excluded.last_seen_at,
                    payload_json = excluded.payload_json
                """,
                (
                    source_type,
                    station,
                    record_key,
                    observed_at.isoformat(),
                    source_available_at.isoformat(),
                    fetched_at.isoformat(),
                    fetched_at.isoformat(),
                    payload_json,
                ),
            )

    def count(self, station: str | None = None) -> int:
        query = "SELECT COUNT(*) FROM raw_weather_records"
        parameters: tuple[str, ...] = ()
        if station is not None:
            query += " WHERE station = ?"
            parameters = (station,)
        with self._connect() as connection:
            row = connection.execute(query, parameters).fetchone()
        return int(row[0])
