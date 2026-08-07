"""Strict, reproducible audit of an immutable airport observation CSV."""

from __future__ import annotations

import argparse
import csv
import json
import statistics
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from .config import ProjectConfig, load_config
from .data_utils import (
    fahrenheit_to_celsius,
    optional_float,
    parse_timestamp,
    raw_temperature_c,
    sha256_file,
)


ESSENTIAL_COLUMNS = {
    "source",
    "station",
    "observed_at_utc",
    "iem_report_type",
    "tmpf",
    "dwpf",
    "relh",
    "drct",
    "sknt",
    "alti",
    "vsby",
    "wxcodes",
    "metar",
}

NUMERIC_FIELDS = (
    "tmpf",
    "dwpf",
    "relh",
    "drct",
    "sknt",
    "alti",
    "mslp",
    "vsby",
    "gust",
)


def expected_scheduled_timestamps(config: ProjectConfig) -> set[datetime]:
    expected: set[datetime] = set()
    hour = config.data.start_utc.replace(minute=0, second=0, microsecond=0)
    while hour < config.data.end_utc:
        for minute in config.data.scheduled_report_minutes:
            candidate = hour.replace(minute=minute)
            if config.data.start_utc <= candidate < config.data.end_utc:
                expected.add(candidate)
        hour += timedelta(hours=1)
    return expected


def gate(name: str, value: Any, requirement: str, passed: bool) -> dict[str, Any]:
    return {
        "name": name,
        "value": value,
        "requirement": requirement,
        "passed": bool(passed),
    }


def audit_raw(config: ProjectConfig) -> dict[str, Any]:
    path = config.data.raw_csv
    if not path.exists():
        raise FileNotFoundError(path)

    digest = sha256_file(path)
    row_count = 0
    first_timestamp = None
    last_timestamp = None
    previous_timestamp = None
    sorted_violations = 0
    exact_keys: set[tuple[str, str, str]] = set()
    duplicate_exact_rows = 0
    timestamps: list[datetime] = []
    timestamp_counts: Counter[str] = Counter()
    scheduled_seen: set[datetime] = set()
    by_year: Counter[str] = Counter()
    by_type: Counter[str] = Counter()
    by_minute: Counter[int] = Counter()
    missing: Counter[str] = Counter()
    numeric_min: dict[str, float] = {}
    numeric_max: dict[str, float] = {}
    station_values: set[str] = set()
    source_values: set[str] = set()
    off_schedule_examples: list[dict[str, str]] = []
    raw_temperature_parseable = 0
    raw_temperature_matches = 0
    raw_temperature_mismatches: list[dict[str, Any]] = []
    implausible_temperature_rows: list[dict[str, Any]] = []
    dewpoint_above_temperature = 0
    local_timezone = ZoneInfo(config.station.timezone)
    local_day_counts: Counter[str] = Counter()
    local_day_scheduled_counts: Counter[str] = Counter()

    with path.open("r", encoding="utf-8", newline="") as stream:
        reader = csv.DictReader(stream)
        columns = reader.fieldnames or []
        missing_schema_columns = sorted(ESSENTIAL_COLUMNS - set(columns))
        for row in reader:
            row_count += 1
            timestamp = parse_timestamp(row["observed_at_utc"])
            timestamp_text = row["observed_at_utc"]
            timestamps.append(timestamp)
            timestamp_counts[timestamp_text] += 1
            first_timestamp = first_timestamp or timestamp
            last_timestamp = timestamp
            if previous_timestamp is not None and timestamp < previous_timestamp:
                sorted_violations += 1
            previous_timestamp = timestamp

            key = (row.get("station", ""), timestamp_text, row.get("metar", ""))
            if key in exact_keys:
                duplicate_exact_rows += 1
            exact_keys.add(key)
            station_values.add(row.get("station", ""))
            source_values.add(row.get("source", ""))
            by_year[str(timestamp.year)] += 1
            by_type[row.get("iem_report_type", "")] += 1
            by_minute[timestamp.minute] += 1

            local_day = timestamp.astimezone(local_timezone).date().isoformat()
            local_day_counts[local_day] += 1
            if timestamp.minute in config.data.scheduled_report_minutes:
                scheduled_seen.add(timestamp)
                local_day_scheduled_counts[local_day] += 1
            elif len(off_schedule_examples) < 20:
                off_schedule_examples.append(
                    {
                        "observed_at_utc": timestamp_text,
                        "metar": row.get("metar", ""),
                    }
                )

            for field in columns:
                if not (row.get(field) or "").strip():
                    missing[field] += 1
            for field in NUMERIC_FIELDS:
                value = optional_float(row.get(field))
                if value is not None:
                    numeric_min[field] = min(value, numeric_min.get(field, value))
                    numeric_max[field] = max(value, numeric_max.get(field, value))

            parsed_raw_c = raw_temperature_c(row.get("metar", ""))
            parsed_iem_c = fahrenheit_to_celsius(optional_float(row.get("tmpf")))
            if parsed_raw_c is not None:
                raw_temperature_parseable += 1
                if parsed_iem_c is not None and abs(parsed_raw_c - parsed_iem_c) <= 0.051:
                    raw_temperature_matches += 1
                elif len(raw_temperature_mismatches) < 20:
                    raw_temperature_mismatches.append(
                        {
                            "observed_at_utc": timestamp_text,
                            "raw_temperature_c": parsed_raw_c,
                            "iem_temperature_c": parsed_iem_c,
                            "metar": row.get("metar", ""),
                        }
                    )
                if not -50.0 <= parsed_raw_c <= 55.0:
                    implausible_temperature_rows.append(
                        {
                            "observed_at_utc": timestamp_text,
                            "raw_temperature_c": parsed_raw_c,
                            "metar": row.get("metar", ""),
                        }
                    )
            if parsed_iem_c is not None and not -50.0 <= parsed_iem_c <= 55.0:
                implausible_temperature_rows.append(
                    {
                        "observed_at_utc": timestamp_text,
                        "iem_temperature_c": parsed_iem_c,
                        "metar": row.get("metar", ""),
                    }
                )
            dewpoint_c = fahrenheit_to_celsius(optional_float(row.get("dwpf")))
            if (
                parsed_iem_c is not None
                and dewpoint_c is not None
                and dewpoint_c > parsed_iem_c + 0.1
            ):
                dewpoint_above_temperature += 1

    expected = expected_scheduled_timestamps(config)
    missing_scheduled = sorted(expected - scheduled_seen)
    unexpected_scheduled = sorted(scheduled_seen - expected)
    scheduled_completeness = len(scheduled_seen & expected) / len(expected)

    gaps: list[dict[str, Any]] = []
    for left, right in zip(timestamps, timestamps[1:]):
        minutes = (right - left).total_seconds() / 60.0
        if minutes > 30.0:
            gaps.append(
                {
                    "from_utc": left.isoformat().replace("+00:00", "Z"),
                    "to_utc": right.isoformat().replace("+00:00", "Z"),
                    "minutes": minutes,
                }
            )
    gaps.sort(key=lambda item: item["minutes"], reverse=True)

    day_counts = list(local_day_counts.values())
    scheduled_day_counts = list(local_day_scheduled_counts.values())
    missing_rates = {
        field: {
            "missing_count": missing[field],
            "missing_rate": missing[field] / row_count,
        }
        for field in sorted(missing)
    }
    temperature_nonmissing_rate = 1.0 - missing["tmpf"] / row_count
    raw_match_rate = (
        raw_temperature_matches / raw_temperature_parseable
        if raw_temperature_parseable
        else 0.0
    )
    gates = [
        gate(
            "source_sha256",
            digest,
            f"equals configured {config.data.raw_sha256}",
            digest == config.data.raw_sha256,
        ),
        gate("schema", missing_schema_columns, "no required columns missing", not missing_schema_columns),
        gate(
            "station_identity",
            sorted(station_values),
            f"only {config.station.icao}",
            station_values == {config.station.icao},
        ),
        gate(
            "source_identity",
            sorted(source_values),
            f"only {config.data.source}",
            source_values == {config.data.source},
        ),
        gate("chronological_sort", sorted_violations, "0 violations", sorted_violations == 0),
        gate("exact_duplicates", duplicate_exact_rows, "0 duplicates", duplicate_exact_rows == 0),
        gate(
            "scheduled_coverage",
            scheduled_completeness,
            ">= 99.9%",
            scheduled_completeness >= 0.999,
        ),
        gate(
            "temperature_nonmissing",
            temperature_nonmissing_rate,
            ">= 99.99%",
            temperature_nonmissing_rate >= 0.9999,
        ),
        gate(
            "raw_vs_iem_temperature",
            raw_match_rate,
            ">= 99.99% of parseable raw temperatures",
            raw_match_rate >= 0.9999,
        ),
    ]
    warnings: list[str] = []
    if missing_scheduled:
        warnings.append(
            f"{len(missing_scheduled)} of {len(expected)} scheduled timestamps "
            f"at minutes {list(config.data.scheduled_report_minutes)} are absent."
        )
    if missing["tmpf"]:
        warnings.append(
            f"{missing['tmpf']} row has no usable {config.data.source} temperature."
        )
    if implausible_temperature_rows:
        warnings.append(
            f"{len(implausible_temperature_rows)} raw or parsed temperature values are implausible."
        )
    if not missing_schema_columns and missing["mslp"] == row_count:
        warnings.append(
            f"{config.data.source} mslp is entirely absent for {config.station.icao}; "
            "QNH/alti is retained instead."
        )
    failed_gates = [item["name"] for item in gates if not item["passed"]]

    return {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "overall_status": "PASS_WITH_WARNINGS" if not failed_gates else "FAIL",
        "failed_gates": failed_gates,
        "source": {
            "path": str(path),
            "sha256": digest,
            "configured_sha256": config.data.raw_sha256,
            "bytes": path.stat().st_size,
            "columns": columns,
            "missing_required_columns": missing_schema_columns,
        },
        "coverage": {
            "row_count": row_count,
            "first_timestamp_utc": first_timestamp.isoformat() if first_timestamp else None,
            "last_timestamp_utc": last_timestamp.isoformat() if last_timestamp else None,
            "years": dict(sorted(by_year.items())),
            "iem_report_types": dict(sorted(by_type.items())),
            "minute_distribution": {
                str(key): value for key, value in sorted(by_minute.items())
            },
            "expected_scheduled_timestamps": len(expected),
            "observed_scheduled_timestamps": len(scheduled_seen & expected),
            "missing_scheduled_timestamps": len(missing_scheduled),
            "missing_scheduled_examples": [
                value.isoformat().replace("+00:00", "Z")
                for value in missing_scheduled[:100]
            ],
            "unexpected_scheduled_timestamps": len(unexpected_scheduled),
            "scheduled_completeness": scheduled_completeness,
            "off_schedule_reports": sum(
                count
                for minute, count in by_minute.items()
                if minute not in config.data.scheduled_report_minutes
            ),
            "off_schedule_examples": off_schedule_examples,
        },
        "continuity": {
            "timestamp_duplicate_rows": sum(
                count - 1 for count in timestamp_counts.values() if count > 1
            ),
            "exact_duplicate_rows": duplicate_exact_rows,
            "sort_violations": sorted_violations,
            "gaps_over_30_minutes": len(gaps),
            "maximum_gap_minutes": gaps[0]["minutes"] if gaps else 30.0,
            "largest_gaps": gaps[:20],
        },
        "local_days": {
            "timezone": config.station.timezone,
            "day_count": len(day_counts),
            "reports_per_day_min": min(day_counts),
            "reports_per_day_median": statistics.median(day_counts),
            "reports_per_day_max": max(day_counts),
            "scheduled_reports_per_day_min": min(scheduled_day_counts),
            "scheduled_reports_per_day_median": statistics.median(
                scheduled_day_counts
            ),
            "scheduled_reports_per_day_max": max(scheduled_day_counts),
        },
        "missingness": missing_rates,
        "numeric_ranges_source_units": {
            field: {
                "min": numeric_min.get(field),
                "max": numeric_max.get(field),
            }
            for field in NUMERIC_FIELDS
        },
        "temperature_validation": {
            "iem_temperature_nonmissing_rate": temperature_nonmissing_rate,
            "raw_temperature_parseable_count": raw_temperature_parseable,
            "raw_temperature_match_count": raw_temperature_matches,
            "raw_temperature_match_rate": raw_match_rate,
            "mismatch_examples": raw_temperature_mismatches,
            "implausible_examples": implausible_temperature_rows[:20],
            "dewpoint_above_temperature_rows": dewpoint_above_temperature,
        },
        "quality_gates": gates,
        "warnings": warnings,
        "interpretation": (
            f"Completeness is measured against the configured "
            f"{config.station.icao} scheduled minutes "
            f"{list(config.data.scheduled_report_minutes)} "
            f"inside the configured {config.data.source} archive. It cannot prove "
            "that every transmission made by the airport was received upstream."
        ),
    }


def render_markdown(report: dict[str, Any], station: str) -> str:
    coverage = report["coverage"]
    continuity = report["continuity"]
    temperature = report["temperature_validation"]
    lines = [
        f"# {station} raw-data audit",
        "",
        f"- Status: **{report['overall_status']}**",
        f"- SHA-256: `{report['source']['sha256']}`",
        f"- Rows: {coverage['row_count']:,}",
        f"- UTC coverage: {coverage['first_timestamp_utc']} to {coverage['last_timestamp_utc']}",
        f"- Scheduled completeness: {coverage['scheduled_completeness']:.5%}",
        f"- Missing scheduled timestamps: {coverage['missing_scheduled_timestamps']:,}",
        f"- Off-schedule reports (SPECI candidates): {coverage['off_schedule_reports']:,}",
        f"- Exact duplicate rows: {continuity['exact_duplicate_rows']:,}",
        f"- Maximum observation gap: {continuity['maximum_gap_minutes']:.0f} minutes",
        f"- Parsed temperature non-missing: {temperature['iem_temperature_nonmissing_rate']:.5%}",
        f"- Raw/parsed temperature agreement: {temperature['raw_temperature_match_rate']:.5%}",
        "",
        "## Quality gates",
        "",
        "| Gate | Value | Requirement | Result |",
        "|---|---:|---|---|",
    ]
    for item in report["quality_gates"]:
        lines.append(
            f"| {item['name']} | `{item['value']}` | {item['requirement']} | "
            f"{'PASS' if item['passed'] else 'FAIL'} |"
        )
    lines.extend(["", "## Warnings", ""])
    lines.extend(f"- {warning}" for warning in report["warnings"])
    lines.extend(
        [
            "",
            "## Interpretation",
            "",
            report["interpretation"],
            "",
        ]
    )
    return "\n".join(lines)


def write_audit(
    config: ProjectConfig,
    json_path: Path = None,
    markdown_path: Path = None,
) -> dict[str, Any]:
    report = audit_raw(config)
    json_path = json_path or config.data.audit_json
    markdown_path = markdown_path or config.data.audit_markdown
    json_path.parent.mkdir(parents=True, exist_ok=True)
    markdown_path.parent.mkdir(parents=True, exist_ok=True)
    json_path.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    markdown_path.write_text(
        render_markdown(report, config.station.icao), encoding="utf-8"
    )
    return report


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Audit an immutable airport raw CSV."
    )
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--json", type=Path)
    parser.add_argument("--markdown", type=Path)
    args = parser.parse_args()
    config = load_config(args.config)
    report = write_audit(config, args.json, args.markdown)
    print(
        f"{report['overall_status']}: {report['coverage']['row_count']} rows; "
        f"scheduled coverage={report['coverage']['scheduled_completeness']:.5%}"
    )
    if report["overall_status"] == "FAIL":
        raise SystemExit(1)


if __name__ == "__main__":
    main()
