"""Download one airport's Routine METAR and Special reports from IEM."""

from __future__ import annotations

import argparse
import csv
import http.client
import io
import json
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable

from .config import ProjectConfig, load_config, parse_utc


IEM_ENDPOINT = "https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py"
REPORT_TYPES = {
    3: "iem_routine",
    4: "iem_special",
}


def utc_text(value: datetime) -> str:
    return value.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def annual_intervals(
    start: datetime, end: datetime
) -> Iterable[tuple[datetime, datetime]]:
    cursor = start
    while cursor < end:
        next_year = datetime(cursor.year + 1, 1, 1, tzinfo=timezone.utc)
        boundary = min(next_year, end)
        yield cursor, boundary
        cursor = boundary


def request_intervals(
    start: datetime, end: datetime, chunk_months: int
) -> Iterable[tuple[datetime, datetime]]:
    """Split a range at month boundaries to keep IEM responses manageable."""
    cursor = start
    while cursor < end:
        month_index = cursor.year * 12 + cursor.month - 1 + chunk_months
        boundary = datetime(
            month_index // 12,
            month_index % 12 + 1,
            1,
            tzinfo=timezone.utc,
        )
        boundary = min(boundary, end)
        yield cursor, boundary
        cursor = boundary


def build_url(
    config: ProjectConfig,
    start: datetime,
    end: datetime,
    report_type: int,
) -> str:
    query = urllib.parse.urlencode(
        {
            "station": config.station.icao,
            "network": config.data.network,
            "data": "all",
            "sts": utc_text(start),
            "ets": utc_text(end),
            "tz": "Etc/UTC",
            "format": "onlycomma",
            "latlon": "no",
            "elev": "no",
            "missing": "empty",
            "trace": "empty",
            "direct": "no",
            "report_type": str(report_type),
        }
    )
    return f"{IEM_ENDPOINT}?{query}"


def fetch_rows(
    config: ProjectConfig,
    start: datetime,
    end: datetime,
    report_type: int,
    timeout_seconds: int = 120,
    max_attempts: int = 5,
) -> list[dict[str, str]]:
    url = build_url(config, start, end, report_type)
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "airport-tmax-research/0.1"},
    )
    for attempt in range(max_attempts):
        try:
            with urllib.request.urlopen(
                request, timeout=timeout_seconds
            ) as response:
                text = response.read().decode("utf-8-sig")
            break
        except urllib.error.HTTPError as error:
            if error.code not in {429, 500, 502, 503, 504} or attempt == max_attempts - 1:
                raise
            retry_after = error.headers.get("Retry-After")
            delay = float(retry_after) if retry_after else 2 ** (attempt + 1)
            print(
                f"IEM HTTP {error.code}; retrying in {delay:.1f}s "
                f"(attempt {attempt + 2}/{max_attempts})",
                flush=True,
            )
            time.sleep(max(delay, config.data.request_interval_seconds))
        except (
            http.client.IncompleteRead,
            http.client.RemoteDisconnected,
            urllib.error.URLError,
            ConnectionResetError,
            TimeoutError,
            socket.timeout,
        ) as error:
            if attempt == max_attempts - 1:
                raise
            delay = max(
                float(2 ** (attempt + 1)),
                config.data.request_interval_seconds,
            )
            print(
                f"IEM connection interrupted ({type(error).__name__}); "
                f"retrying in {delay:.1f}s "
                f"(attempt {attempt + 2}/{max_attempts})",
                flush=True,
            )
            time.sleep(delay)
    else:
        raise RuntimeError("IEM request retry loop ended unexpectedly")

    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames or "valid" not in reader.fieldnames:
        raise RuntimeError(f"IEM response did not contain the expected CSV: {url}")

    normalized: list[dict[str, str]] = []
    for row in reader:
        if not row.get("valid"):
            continue
        observed = datetime.strptime(row["valid"], "%Y-%m-%d %H:%M").replace(
            tzinfo=timezone.utc
        )
        output = {
            "source": "iem_asos",
            "station": row.get("station", config.station.icao),
            "observed_at_utc": utc_text(observed),
            "iem_report_type": REPORT_TYPES[report_type],
        }
        output.update(
            {
                key: value
                for key, value in row.items()
                if key not in {"station", "valid"} and key is not None
            }
        )
        normalized.append(output)
    return normalized


def part_path(
    output_path: Path,
    start: datetime,
    end: datetime,
    report_type: int,
) -> Path:
    directory = output_path.parent / f".{output_path.stem}.parts"
    name = (
        f"{utc_text(start).replace(':', '')}-"
        f"{utc_text(end).replace(':', '')}-"
        f"{REPORT_TYPES[report_type]}.jsonl"
    )
    return directory / name


def save_part(path: Path, rows: list[dict[str, str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8") as stream:
        for row in rows:
            stream.write(json.dumps(row, ensure_ascii=True, sort_keys=True) + "\n")
    temporary.replace(path)


def load_part(path: Path) -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []
    with path.open("r", encoding="utf-8") as stream:
        for line in stream:
            if line.strip():
                rows.append(json.loads(line))
    return rows


def download(
    config: ProjectConfig,
    start: datetime,
    end: datetime,
    output_path: Path,
) -> Path:
    if config.data.source != "iem_asos":
        raise RuntimeError(
            f"Refusing to write IEM data into a {config.data.source} config; "
            "switch data.source explicitly or use the matching downloader"
        )
    rows: list[dict[str, str]] = []
    calls = 0
    intervals = request_intervals(
        start,
        end,
        config.data.request_chunk_months,
    )
    for interval_start, interval_end in intervals:
        for report_type, label in REPORT_TYPES.items():
            cache_path = part_path(
                output_path,
                interval_start,
                interval_end,
                report_type,
            )
            if cache_path.exists():
                cached_rows = load_part(cache_path)
                print(
                    f"Using cached {label}: "
                    f"{utc_text(interval_start)} -> {utc_text(interval_end)} "
                    f"({len(cached_rows)} rows)",
                    flush=True,
                )
                rows.extend(cached_rows)
                continue
            if calls:
                time.sleep(config.data.request_interval_seconds)
            print(
                f"Downloading {label}: "
                f"{utc_text(interval_start)} -> {utc_text(interval_end)}",
                flush=True,
            )
            downloaded_rows = fetch_rows(
                config,
                interval_start,
                interval_end,
                report_type,
            )
            save_part(cache_path, downloaded_rows)
            rows.extend(downloaded_rows)
            calls += 1

    if not rows:
        raise RuntimeError(
            f"IEM returned no {config.station.icao} observations"
        )

    unique: dict[tuple[str, str, str], dict[str, str]] = {}
    for row in rows:
        key = (
            row["station"],
            row["observed_at_utc"],
            row.get("metar", ""),
        )
        unique[key] = row
    ordered = sorted(
        unique.values(),
        key=lambda row: (
            row["observed_at_utc"],
            row["iem_report_type"],
            row.get("metar", ""),
        ),
    )

    preferred = ["source", "station", "observed_at_utc", "iem_report_type"]
    remaining = sorted(
        {key for row in ordered for key in row} - set(preferred)
    )
    fieldnames = preferred + remaining
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(ordered)

    routine_count = sum(
        row["iem_report_type"] == "iem_routine" for row in ordered
    )
    special_count = sum(
        row["iem_report_type"] == "iem_special" for row in ordered
    )
    print(
        f"Wrote {len(ordered)} reports "
        f"(routine={routine_count}, special={special_count}) to {output_path}"
    )
    return output_path


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Download raw Routine METAR and Special reports."
    )
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--start", help="UTC inclusive ISO timestamp")
    parser.add_argument("--end", help="UTC exclusive ISO timestamp")
    parser.add_argument("--output", type=Path)
    return parser


def main() -> None:
    args = build_parser().parse_args()
    config = load_config(args.config)
    start = parse_utc(args.start) if args.start else config.data.start_utc
    end = parse_utc(args.end) if args.end else config.data.end_utc
    if end <= start:
        raise SystemExit("--end must be later than --start")
    output = args.output.resolve() if args.output else config.data.raw_csv
    download(config, start, end, output)


if __name__ == "__main__":
    main()
