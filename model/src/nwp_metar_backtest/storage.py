"""Immutable raw artifact storage and normalized Parquet output."""

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Mapping

from .paths import CURATED_ROOT, DATA_ROOT, MANIFEST_PATH, RAW_ROOT, ensure_data_dirs


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def sha256_bytes(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def save_raw_artifact(source: str, suffix: str, content: bytes, source_url: str) -> Path:
    """Store source payload by checksum so repeated downloads are idempotent."""
    ensure_data_dirs()
    digest = sha256_bytes(content)
    directory = RAW_ROOT / source
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{digest}.{suffix.lstrip('.')}"
    if not path.exists():
        path.write_bytes(content)
    append_manifest(
        {
            "fetched_at_utc": utc_now_iso(),
            "source": source,
            "source_url": source_url,
            "raw_path": str(path.relative_to(DATA_ROOT)),
            "sha256": digest,
        }
    )
    return path


def append_manifest(record: Mapping[str, Any]) -> None:
    ensure_data_dirs()
    with MANIFEST_PATH.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(dict(record), ensure_ascii=True, sort_keys=True) + "\n")


def write_parquet(dataset_name: str, rows: Iterable[Mapping[str, Any]]) -> Path:
    """Write one normalized immutable batch.

    PyArrow is intentionally imported here rather than at package import time so
    parser and leakage tests can run before optional ingestion dependencies are
    installed.
    """
    try:
        import pyarrow as pa
        import pyarrow.parquet as pq
    except ImportError as error:
        raise RuntimeError("Install project dependencies before writing Parquet: pip install -e .") from error

    materialized = [dict(row) for row in rows]
    if not materialized:
        raise ValueError("Cannot write an empty Parquet batch")
    ensure_data_dirs()
    directory = CURATED_ROOT / dataset_name
    directory.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(materialized, ensure_ascii=True, sort_keys=True, default=str).encode("utf-8")
    path = directory / f"{utc_now_iso().replace(':', '').replace('-', '')}-{sha256_bytes(payload)[:12]}.parquet"
    pq.write_table(pa.Table.from_pylist(materialized), path, compression="zstd")
    append_manifest(
        {
            "written_at_utc": utc_now_iso(),
            "dataset": dataset_name,
            "curated_path": str(path.relative_to(DATA_ROOT)),
            "row_count": len(materialized),
        }
    )
    return path
