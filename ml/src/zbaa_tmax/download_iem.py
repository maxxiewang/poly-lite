"""Download ZBAA Routine METAR and Special reports from the IEM archive."""

from __future__ import annotations

import argparse
import csv
import io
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
        headers={"User-Agent": "zbaa-tmax-research/0.1"},
    )
    for attempt in range(max_attempts):
        try:
            with urllib.request.urlopen(
                request, timeout=timeout_seconds
            ) as response:
                text = response.read().decode("utf-8-sig")
            break
        except urllib.error.HTTPError as error:
            if error.code not in {429, 503} or attempt == max_attempts - 1:
                raise
            retry_after = error.headers.get("Retry-After")
            delay = float(retry_after) if retry_after else 2 ** (attempt + 1)
            time.sleep(max(delay, config.data.request_interval_seconds))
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


def download(
    config: ProjectConfig,
    start: datetime,
    end: datetime,
    output_path: Path,
) -> Path:
    rows: list[dict[str, str]] = []
    calls = 0
    for interval_start, interval_end in annual_intervals(start, end):
        for report_type, label in REPORT_TYPES.items():
            if calls:
                time.sleep(config.data.request_interval_seconds)
            print(
                f"Downloading {label}: "
                f"{utc_text(interval_start)} -> {utc_text(interval_end)}",
                flush=True,
            )
            rows.extend(
                fetch_rows(
                    config,
                    interval_start,
                    interval_end,
                    report_type,
                )
            )
            calls += 1

    if not rows:
        raise RuntimeError("IEM returned no ZBAA observations")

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
        description="Download raw ZBAA Routine METAR and Special reports."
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
