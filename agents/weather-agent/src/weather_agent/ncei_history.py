"""NOAA NCEI Global Hourly METAR history ingestion and local storage."""

from __future__ import annotations

import csv
import io
import sqlite3
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

import httpx


NCEI_BASE_URL = "https://www.ncei.noaa.gov"


@dataclass(frozen=True)
class HistoricalMetar:
    station: str
    observed_at: datetime
    temperature_c: float
    raw_report: str | None = None
    source_year: int | None = None


class NceiGlobalHourlyClient:
    def __init__(
        self,
        http_client: httpx.AsyncClient | None = None,
        *,
        base_url: str = NCEI_BASE_URL,
        timeout_seconds: float = 90.0,
    ) -> None:
        self._http_client = http_client
        self.base_url = base_url
        self.timeout_seconds = timeout_seconds

    async def fetch_year(self, station_id: str, year: int) -> str:
        if len(station_id) != 11 or not station_id.isdigit():
            raise ValueError("NCEI station id must contain 11 digits")
        if not 2000 <= year <= datetime.now(timezone.utc).year:
            raise ValueError(f"unsupported history year: {year}")
        path = f"/data/global-hourly/access/{year}/{station_id}.csv"
        headers = {"Accept": "text/csv", "User-Agent": "weather-agent/0.1"}
        if self._http_client is not None:
            response = await self._http_client.get(path, headers=headers)
        else:
            async with httpx.AsyncClient(
                base_url=self.base_url,
                timeout=self.timeout_seconds,
                follow_redirects=True,
            ) as client:
                response = await client.get(path, headers=headers)
        response.raise_for_status()
        return response.text


class NceiMetarHistoryStore:
    def __init__(self, database_path: str | Path) -> None:
        self.database_path = str(database_path)
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(self.database_path)

    def _initialize(self) -> None:
        with self._connect() as connection:
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS historical_metar (
                    station TEXT NOT NULL,
                    observed_at TEXT NOT NULL,
                    temperature_c REAL NOT NULL,
                    raw_report TEXT,
                    source_year INTEGER NOT NULL,
                    PRIMARY KEY (station, observed_at)
                )
                """
            )
            connection.execute(
                """
                CREATE INDEX IF NOT EXISTS historical_metar_station_time
                ON historical_metar (station, observed_at)
                """
            )

    def import_ncei_csv(self, station: str, year: int, csv_text: str) -> int:
        records: list[HistoricalMetar] = []
        for row in csv.DictReader(io.StringIO(csv_text)):
            if row.get("REPORT_TYPE", "").strip() != "FM-15":
                continue
            temperature = _decode_ncei_temperature(row.get("TMP", ""))
            if temperature is None:
                continue
            date_text = row.get("DATE", "").strip()
            if not date_text:
                continue
            observed_at = datetime.fromisoformat(date_text).replace(tzinfo=timezone.utc)
            raw_report = _raw_metar_from_remarks(row.get("REM", ""))
            records.append(
                HistoricalMetar(
                    station=station,
                    observed_at=observed_at,
                    temperature_c=temperature,
                    raw_report=raw_report,
                    source_year=year,
                )
            )
        self.upsert(records)
        return len(records)

    def upsert(self, records: list[HistoricalMetar]) -> None:
        with self._connect() as connection:
            connection.executemany(
                """
                INSERT INTO historical_metar (
                    station, observed_at, temperature_c, raw_report, source_year
                ) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(station, observed_at) DO UPDATE SET
                    temperature_c = excluded.temperature_c,
                    raw_report = excluded.raw_report,
                    source_year = excluded.source_year
                """,
                [
                    (
                        record.station,
                        record.observed_at.isoformat(),
                        record.temperature_c,
                        record.raw_report,
                        record.source_year or record.observed_at.year,
                    )
                    for record in records
                ],
            )

    def fetch_before(self, station: str, cutoff: datetime) -> list[HistoricalMetar]:
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT observed_at, temperature_c, raw_report, source_year
                FROM historical_metar
                WHERE station = ? AND observed_at < ?
                ORDER BY observed_at
                """,
                (station, cutoff.isoformat()),
            ).fetchall()
        return [
            HistoricalMetar(
                station=station,
                observed_at=datetime.fromisoformat(row[0]),
                temperature_c=float(row[1]),
                raw_report=row[2],
                source_year=int(row[3]),
            )
            for row in rows
        ]

    def count(self, station: str) -> int:
        with self._connect() as connection:
            row = connection.execute(
                "SELECT COUNT(*) FROM historical_metar WHERE station = ?", (station,)
            ).fetchone()
        return int(row[0])


def _decode_ncei_temperature(value: str) -> float | None:
    code = value.split(",", 1)[0].strip()
    if not code:
        return None
    try:
        tenths = int(code)
    except ValueError:
        return None
    if abs(tenths) >= 9999:
        return None
    return tenths / 10


def _raw_metar_from_remarks(remarks: str) -> str | None:
    marker = "METAR "
    index = remarks.find(marker)
    if index < 0:
        return None
    report = remarks[index + len(marker) :].strip()
    return report.removesuffix("=") or None
