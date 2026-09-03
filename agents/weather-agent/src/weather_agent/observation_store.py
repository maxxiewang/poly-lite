"""Persistence for raw upstream weather records and ingestion timestamps."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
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
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS raw_weather_fetch_windows (
                    source_type TEXT NOT NULL,
                    station TEXT NOT NULL,
                    window_start TEXT NOT NULL,
                    window_end TEXT NOT NULL,
                    fetched_at TEXT NOT NULL,
                    PRIMARY KEY (source_type, station, window_start, window_end)
                )
                """
            )
            connection.execute(
                """
                CREATE INDEX IF NOT EXISTS raw_weather_fetch_window_lookup
                ON raw_weather_fetch_windows (source_type, station, window_end)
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

    def archive_fetch_window(
        self,
        *,
        source_type: str,
        station: str,
        window_start: datetime,
        window_end: datetime,
        fetched_at: datetime,
    ) -> None:
        values = (window_start, window_end, fetched_at)
        if any(value.tzinfo is None for value in values):
            raise ValueError("fetch-window timestamps must be timezone-aware")
        with self._connect() as connection:
            connection.execute(
                """
                INSERT INTO raw_weather_fetch_windows (
                    source_type, station, window_start, window_end, fetched_at
                ) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(source_type, station, window_start, window_end)
                DO UPDATE SET fetched_at = excluded.fetched_at
                """,
                (
                    source_type,
                    station,
                    _utc_iso(window_start),
                    _utc_iso(window_end),
                    _utc_iso(fetched_at),
                ),
            )

    def latest_covered_end(
        self,
        *,
        source_type: str,
        station: str,
        required_start: datetime,
        requested_end: datetime,
    ) -> datetime | None:
        if required_start.tzinfo is None or requested_end.tzinfo is None:
            raise ValueError("coverage bounds must be timezone-aware")
        with self._connect() as connection:
            row = connection.execute(
                """
                SELECT MAX(window_end)
                FROM raw_weather_fetch_windows
                WHERE source_type = ? AND station = ?
                  AND window_start <= ? AND window_end <= ?
                """,
                (
                    source_type,
                    station,
                    _utc_iso(required_start),
                    _utc_iso(requested_end),
                ),
            ).fetchone()
        return datetime.fromisoformat(row[0]) if row and row[0] else None

    def load_payloads(
        self,
        *,
        source_type: str,
        station: str,
        start_at: datetime,
        end_at: datetime,
    ) -> list[dict[str, Any]]:
        if start_at.tzinfo is None or end_at.tzinfo is None:
            raise ValueError("payload query bounds must be timezone-aware")
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT payload_json
                FROM raw_weather_records
                WHERE source_type = ? AND station = ?
                  AND observed_at >= ? AND observed_at <= ?
                ORDER BY observed_at, record_key
                """,
                (
                    source_type,
                    station,
                    _utc_iso(start_at),
                    _utc_iso(end_at),
                ),
            ).fetchall()
        return [json.loads(row[0]) for row in rows]


def _utc_iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat()
