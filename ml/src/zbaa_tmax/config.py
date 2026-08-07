"""Project configuration loading and validation."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Union


def parse_utc(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError(f"Timestamp must include a UTC offset: {value}")
    return parsed.astimezone(timezone.utc)


@dataclass(frozen=True)
class StationConfig:
    icao: str
    name: str
    timezone: str
    latitude: float
    longitude: float


@dataclass(frozen=True)
class DataConfig:
    source: str
    network: str
    start_utc: datetime
    end_utc: datetime
    raw_csv: Path
    raw_sha256: str
    audit_json: Path
    audit_markdown: Path
    processed_csv: Path
    processed_manifest: Path
    processed_report_markdown: Path
    taf_raw_csv: Path
    taf_daily_12h_csv: Path
    taf_daily_12h_audit_json: Path
    request_interval_seconds: float
    request_chunk_months: int
    scheduled_report_minutes: tuple[int, ...]


@dataclass(frozen=True)
class ProjectConfig:
    root: Path
    station: StationConfig
    data: DataConfig
    task: dict[str, Any]
    model: dict[str, Any]
    training: dict[str, Any]


def load_config(path: Union[str, Path]) -> ProjectConfig:
    config_path = Path(path).resolve()
    payload = json.loads(config_path.read_text(encoding="utf-8"))
    project_root = config_path.parent.parent

    station = StationConfig(**payload["station"])
    data_payload = payload["data"]
    start = parse_utc(data_payload["start_utc"])
    end = parse_utc(data_payload["end_utc"])
    if end <= start:
        raise ValueError("data.end_utc must be later than data.start_utc")
    if not re.fullmatch(r"[A-Z]{4}", station.icao):
        raise ValueError("station.icao must be a four-letter uppercase ICAO code")
    if data_payload["source"] not in {"iem_asos", "ncei_isd"}:
        raise ValueError("data.source must be iem_asos or ncei_isd")

    raw_csv = Path(data_payload["raw_csv"])
    if not raw_csv.is_absolute():
        raw_csv = project_root / raw_csv

    def project_path(key: str) -> Path:
        value = Path(data_payload[key])
        return value if value.is_absolute() else project_root / value

    data = DataConfig(
        source=data_payload["source"],
        network=data_payload["network"],
        start_utc=start,
        end_utc=end,
        raw_csv=raw_csv,
        raw_sha256=str(data_payload["raw_sha256"]),
        audit_json=project_path("audit_json"),
        audit_markdown=project_path("audit_markdown"),
        processed_csv=project_path("processed_csv"),
        processed_manifest=project_path("processed_manifest"),
        processed_report_markdown=project_path("processed_report_markdown"),
        taf_raw_csv=project_path("taf_raw_csv"),
        taf_daily_12h_csv=project_path("taf_daily_12h_csv"),
        taf_daily_12h_audit_json=project_path(
            "taf_daily_12h_audit_json"
        ),
        request_interval_seconds=float(
            data_payload.get("request_interval_seconds", 1.1)
        ),
        request_chunk_months=int(data_payload.get("request_chunk_months", 3)),
        scheduled_report_minutes=tuple(
            int(value)
            for value in data_payload.get("scheduled_report_minutes", [0, 30])
        ),
    )
    if any(value < 0 or value > 59 for value in data.scheduled_report_minutes):
        raise ValueError("scheduled_report_minutes must be between 0 and 59")
    if data.request_chunk_months < 1 or data.request_chunk_months > 12:
        raise ValueError("request_chunk_months must be between 1 and 12")
    return ProjectConfig(
        root=project_root,
        station=station,
        data=data,
        task=dict(payload["task"]),
        model=dict(payload["model"]),
        training=dict(payload["training"]),
    )
