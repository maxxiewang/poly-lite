"""Create a causal, fixed-hour airport table from immutable raw reports."""

from __future__ import annotations

import argparse
import csv
import json
import math
from collections import Counter, defaultdict, deque
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any, Optional
from zoneinfo import ZoneInfo

from .config import ProjectConfig, load_config
from .data_utils import (
    cloud_features,
    fahrenheit_to_celsius,
    inches_hg_to_hpa,
    knots_to_mps,
    miles_to_metres,
    optional_float,
    parse_timestamp,
    raw_qnh_hpa,
    rounded,
    sha256_file,
    weather_flags,
)


FEATURE_COLUMNS = [
    "temperature_c",
    "temperature_missing",
    "temperature_hour_min_c",
    "temperature_hour_max_c",
    "temperature_hour_mean_c",
    "dewpoint_c",
    "dewpoint_missing",
    "relative_humidity_pct",
    "relative_humidity_missing",
    "wind_direction_deg",
    "wind_direction_missing",
    "wind_speed_mps",
    "wind_gust_mps",
    "wind_gust_reported",
    "visibility_m",
    "visibility_missing",
    "qnh_hpa",
    "qnh_missing",
    "cloud_cover_oktas",
    "cloud_cover_missing",
    "ceiling_ft",
    "ceiling_reported",
    "has_precipitation",
    "has_thunderstorm",
    "has_fog_mist_haze",
    "has_snow",
    "has_dust_sand",
    "is_cavok",
    "reports_last_hour",
    "off_schedule_reports_last_hour",
    "source_is_iem_special",
    "source_is_off_schedule_candidate",
    "report_age_minutes",
    "local_hour_sin",
    "local_hour_cos",
    "day_of_year_sin",
    "day_of_year_cos",
    "max_temperature_so_far_c",
]

LABEL_COLUMNS = [
    "daily_max_reported_temperature_c",
    "remaining_rise_c",
    "temperature_t_plus_1h_c",
    "temperature_t_plus_2h_c",
    "temperature_t_plus_3h_c",
    "temperature_t_plus_4h_c",
    "temperature_t_plus_5h_c",
    "temperature_t_plus_6h_c",
]


def has_value(value: Any) -> bool:
    """Return whether a serialized or in-memory field is present.

    Numeric zero is a valid meteorological value and must not be treated as
    missing by Python truth-value checks.
    """
    return value is not None and not (isinstance(value, str) and value == "")


def read_raw(path: Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8", newline="") as stream:
        for row in csv.DictReader(stream):
            timestamp = parse_timestamp(row["observed_at_utc"])
            temperature_c = fahrenheit_to_celsius(optional_float(row.get("tmpf")))
            if temperature_c is not None and not -50.0 <= temperature_c <= 55.0:
                temperature_c = None
            row["_timestamp"] = timestamp
            row["_temperature_c"] = temperature_c
            records.append(row)
    records.sort(key=lambda row: row["_timestamp"])
    return records


def full_local_range(config: ProjectConfig) -> tuple[datetime, datetime]:
    local_timezone = ZoneInfo(config.station.timezone)
    first_local_date = config.data.start_utc.astimezone(local_timezone).date()
    start_local_midnight = datetime.combine(
        first_local_date, time.min, tzinfo=local_timezone
    )
    if start_local_midnight.astimezone(timezone.utc) < config.data.start_utc:
        start_local_midnight += timedelta(days=1)

    end_local_date = config.data.end_utc.astimezone(local_timezone).date()
    end_local_midnight = datetime.combine(
        end_local_date, time.min, tzinfo=local_timezone
    )
    if end_local_midnight.astimezone(timezone.utc) > config.data.end_utc:
        end_local_midnight -= timedelta(days=1)

    return (
        start_local_midnight.astimezone(timezone.utc),
        end_local_midnight.astimezone(timezone.utc),
    )


def source_values(
    source: Optional[dict[str, Any]],
    fresh: bool,
) -> dict[str, Any]:
    if source is None or not fresh:
        return {
            "temperature_c": "",
            "temperature_missing": 1,
            "dewpoint_c": "",
            "dewpoint_missing": 1,
            "relative_humidity_pct": "",
            "relative_humidity_missing": 1,
            "wind_direction_deg": "",
            "wind_direction_missing": 1,
            "wind_speed_mps": "",
            "wind_gust_mps": "",
            "wind_gust_reported": 0,
            "visibility_m": "",
            "visibility_missing": 1,
            "qnh_hpa": "",
            "qnh_missing": 1,
            "cloud_cover_oktas": "",
            "cloud_cover_missing": 1,
            "ceiling_ft": "",
            "ceiling_reported": 0,
            "weather_codes": "",
            "has_precipitation": 0,
            "has_thunderstorm": 0,
            "has_fog_mist_haze": 0,
            "has_snow": 0,
            "has_dust_sand": 0,
            "is_cavok": 0,
        }

    wind_direction = optional_float(source.get("drct"))
    dewpoint = fahrenheit_to_celsius(optional_float(source.get("dwpf")))
    relative_humidity = optional_float(source.get("relh"))
    gust = knots_to_mps(optional_float(source.get("gust")))
    visibility = miles_to_metres(optional_float(source.get("vsby")))
    parsed_raw_qnh = raw_qnh_hpa(source.get("metar", ""))
    converted_qnh = inches_hg_to_hpa(optional_float(source.get("alti")))
    if converted_qnh is not None and not 950.0 <= converted_qnh <= 1050.0:
        converted_qnh = None
    qnh = parsed_raw_qnh if parsed_raw_qnh is not None else converted_qnh
    cover, ceiling = cloud_features(source)
    flags = weather_flags(source.get("wxcodes", ""))
    raw_metar = source.get("metar", "").upper().split()
    return {
        "temperature_c": rounded(source["_temperature_c"]),
        "temperature_missing": int(source["_temperature_c"] is None),
        "dewpoint_c": rounded(dewpoint),
        "dewpoint_missing": int(dewpoint is None),
        "relative_humidity_pct": rounded(relative_humidity),
        "relative_humidity_missing": int(relative_humidity is None),
        "wind_direction_deg": rounded(wind_direction, 1),
        "wind_direction_missing": int(wind_direction is None),
        "wind_speed_mps": rounded(
            knots_to_mps(optional_float(source.get("sknt")))
        ),
        "wind_gust_mps": rounded(gust),
        "wind_gust_reported": int(gust is not None),
        "visibility_m": rounded(visibility, 1),
        "visibility_missing": int(visibility is None),
        "qnh_hpa": rounded(qnh, 1),
        "qnh_missing": int(qnh is None),
        "cloud_cover_oktas": "" if cover is None else cover,
        "cloud_cover_missing": int(cover is None),
        "ceiling_ft": rounded(ceiling, 0),
        "ceiling_reported": int(ceiling is not None),
        "weather_codes": source.get("wxcodes", ""),
        **flags,
        "is_cavok": int("CAVOK" in raw_metar),
    }


def daily_temperature_index(
    records: list[dict[str, Any]],
    local_timezone: ZoneInfo,
) -> tuple[dict[date, list[tuple[datetime, float]]], dict[date, float]]:
    by_day: dict[date, list[tuple[datetime, float]]] = defaultdict(list)
    for record in records:
        temperature_c = record["_temperature_c"]
        if temperature_c is None:
            continue
        local_day = record["_timestamp"].astimezone(local_timezone).date()
        by_day[local_day].append((record["_timestamp"], temperature_c))
    maxima = {
        local_day: max(value for _, value in values)
        for local_day, values in by_day.items()
    }
    return by_day, maxima


def create_hourly_rows(
    config: ProjectConfig,
    records: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    local_timezone = ZoneInfo(config.station.timezone)
    start_utc, end_utc = full_local_range(config)
    maximum_age = float(config.task.get("maximum_report_age_minutes", 90))
    scheduled_minutes = set(config.data.scheduled_report_minutes)
    temperatures_by_day, daily_maxima = daily_temperature_index(
        records, local_timezone
    )

    rows: list[dict[str, Any]] = []
    recent: deque[dict[str, Any]] = deque()
    record_index = 0
    latest: Optional[dict[str, Any]] = None
    anchor = start_utc
    while anchor < end_utc:
        while (
            record_index < len(records)
            and records[record_index]["_timestamp"] <= anchor
        ):
            latest = records[record_index]
            recent.append(latest)
            record_index += 1
        while recent and recent[0]["_timestamp"] <= anchor - timedelta(hours=1):
            recent.popleft()

        report_age = (
            (anchor - latest["_timestamp"]).total_seconds() / 60.0
            if latest is not None
            else None
        )
        source_fresh = (
            latest is not None
            and report_age is not None
            and 0.0 <= report_age <= maximum_age
        )
        values = source_values(latest, source_fresh)
        hour_temperatures = [
            record["_temperature_c"]
            for record in recent
            if record["_temperature_c"] is not None
        ]
        local = anchor.astimezone(local_timezone)
        local_day = local.date()
        day_observations = temperatures_by_day.get(local_day, [])
        observed_so_far = [
            value for timestamp, value in day_observations if timestamp <= anchor
        ]
        max_so_far = max(observed_so_far) if observed_so_far else None
        daily_max = daily_maxima.get(local_day)
        remaining_rise = (
            max(0.0, daily_max - max_so_far)
            if daily_max is not None and max_so_far is not None
            else None
        )
        hour_angle = 2.0 * math.pi * local.hour / 24.0
        day_angle = 2.0 * math.pi * (local.timetuple().tm_yday - 1) / 365.2425

        row: dict[str, Any] = {
            "station": config.station.icao,
            "hour_utc": anchor.isoformat().replace("+00:00", "Z"),
            "hour_local": local.isoformat(),
            "local_date": local_day.isoformat(),
            "local_hour": local.hour,
            "source_report_time_utc": (
                latest["_timestamp"].isoformat().replace("+00:00", "Z")
                if latest is not None
                else ""
            ),
            "report_age_minutes": rounded(report_age, 1),
            "source_report_fresh": int(source_fresh),
            "source_iem_report_type": (
                latest.get("iem_report_type", "") if latest is not None else ""
            ),
            "source_is_iem_special": int(
                latest is not None
                and latest.get("iem_report_type") == "iem_special"
            ),
            "source_is_off_schedule_candidate": int(
                latest is not None
                and latest["_timestamp"].minute not in scheduled_minutes
            ),
            "reports_last_hour": len(recent),
            "off_schedule_reports_last_hour": sum(
                record["_timestamp"].minute not in scheduled_minutes
                for record in recent
            ),
            "temperature_hour_min_c": rounded(
                min(hour_temperatures) if hour_temperatures else None
            ),
            "temperature_hour_max_c": rounded(
                max(hour_temperatures) if hour_temperatures else None
            ),
            "temperature_hour_mean_c": rounded(
                sum(hour_temperatures) / len(hour_temperatures)
                if hour_temperatures
                else None
            ),
            "local_hour_sin": rounded(math.sin(hour_angle), 6),
            "local_hour_cos": rounded(math.cos(hour_angle), 6),
            "day_of_year_sin": rounded(math.sin(day_angle), 6),
            "day_of_year_cos": rounded(math.cos(day_angle), 6),
            "max_temperature_so_far_c": rounded(max_so_far),
            "daily_max_reported_temperature_c": rounded(daily_max),
            "remaining_rise_c": rounded(remaining_rise),
            "daily_temperature_report_count": len(day_observations),
        }
        row.update(values)
        rows.append(row)
        anchor += timedelta(hours=1)

    for index, row in enumerate(rows):
        lookback = rows[max(0, index - 23) : index + 1]
        valid_lookback = sum(
            has_value(item["temperature_c"]) for item in lookback
        )
        row["lookback_valid_temperature_hours"] = valid_lookback
        row["lookback_complete"] = int(
            len(lookback) == 24 and valid_lookback == 24
        )
        future_complete = True
        for horizon in range(1, 7):
            column = f"temperature_t_plus_{horizon}h_c"
            if index + horizon < len(rows):
                value = rows[index + horizon]["temperature_c"]
            else:
                value = ""
            row[column] = value
            future_complete = future_complete and has_value(value)
        row["future_curve_complete"] = int(future_complete)
        row["primary_training_eligible"] = int(
            has_value(row["temperature_c"])
            and has_value(row["daily_max_reported_temperature_c"])
            and has_value(row["max_temperature_so_far_c"])
            and row["lookback_complete"] == 1
        )
    return rows


def output_columns() -> list[str]:
    metadata = [
        "station",
        "hour_utc",
        "hour_local",
        "local_date",
        "local_hour",
        "source_report_time_utc",
        "source_report_fresh",
        "source_iem_report_type",
    ]
    quality = [
        "weather_codes",
        "daily_temperature_report_count",
        "lookback_valid_temperature_hours",
        "lookback_complete",
        "future_curve_complete",
        "primary_training_eligible",
    ]
    return metadata + FEATURE_COLUMNS + quality + LABEL_COLUMNS


def write_hourly_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    columns = output_columns()
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=columns, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


def validate_rows(
    config: ProjectConfig,
    rows: list[dict[str, Any]],
) -> dict[str, Any]:
    start_utc, end_utc = full_local_range(config)
    expected_rows = int((end_utc - start_utc).total_seconds() // 3600)
    duplicate_hours = len(rows) - len({row["hour_utc"] for row in rows})
    chronology_violations = 0
    source_after_anchor = 0
    stale_age_violations = 0
    label_invariant_violations = 0
    future_label_shift_violations = 0
    lookback_count_violations = 0
    eligibility_flag_violations = 0
    date_counts: dict[str, int] = defaultdict(int)
    for index, row in enumerate(rows):
        anchor = parse_timestamp(row["hour_utc"])
        date_counts[row["local_date"]] += 1
        if index and anchor - parse_timestamp(rows[index - 1]["hour_utc"]) != timedelta(
            hours=1
        ):
            chronology_violations += 1
        if row["source_report_time_utc"]:
            source = parse_timestamp(row["source_report_time_utc"])
            if source > anchor:
                source_after_anchor += 1
        age = optional_float(str(row["report_age_minutes"]))
        if row["source_report_fresh"] == 1 and (
            age is None
            or age < 0
            or age > float(config.task.get("maximum_report_age_minutes", 90))
        ):
            stale_age_violations += 1
        daily_max = optional_float(str(row["daily_max_reported_temperature_c"]))
        max_so_far = optional_float(str(row["max_temperature_so_far_c"]))
        remaining = optional_float(str(row["remaining_rise_c"]))
        if daily_max is not None and max_so_far is not None and remaining is not None:
            if daily_max + 1e-9 < max_so_far:
                label_invariant_violations += 1
            if abs(remaining - max(0.0, daily_max - max_so_far)) > 0.0011:
                label_invariant_violations += 1
        lookback = rows[max(0, index - 23) : index + 1]
        expected_valid_lookback = sum(
            has_value(item["temperature_c"]) for item in lookback
        )
        if int(row["lookback_valid_temperature_hours"]) != expected_valid_lookback:
            lookback_count_violations += 1
        expected_lookback_complete = int(
            len(lookback) == 24 and expected_valid_lookback == 24
        )
        if row["lookback_complete"] != expected_lookback_complete:
            lookback_count_violations += 1
        for horizon in range(1, 7):
            expected = (
                rows[index + horizon]["temperature_c"]
                if index + horizon < len(rows)
                else ""
            )
            actual = row[f"temperature_t_plus_{horizon}h_c"]
            if actual != expected:
                future_label_shift_violations += 1
        expected_eligible = int(
            has_value(row["temperature_c"])
            and has_value(row["daily_max_reported_temperature_c"])
            and has_value(row["max_temperature_so_far_c"])
            and row["lookback_complete"] == 1
        )
        if row["primary_training_eligible"] != expected_eligible:
            eligibility_flag_violations += 1

    monitored_columns = FEATURE_COLUMNS + LABEL_COLUMNS
    def is_blank(value: Any) -> bool:
        return value is None or (isinstance(value, str) and value == "")

    missing_by_column = {
        column: sum(is_blank(row[column]) for row in rows)
        for column in monitored_columns
    }
    numeric_ranges: dict[str, dict[str, Optional[float]]] = {}
    for column in monitored_columns:
        values = [
            value
            for row in rows
            if (value := optional_float(str(row[column]))) is not None
        ]
        numeric_ranges[column] = {
            "min": min(values) if values else None,
            "max": max(values) if values else None,
        }
    counts = {
        "rows": len(rows),
        "expected_rows": expected_rows,
        "primary_training_eligible_rows": sum(
            row["primary_training_eligible"] == 1 for row in rows
        ),
        "lookback_incomplete_rows": sum(
            row["lookback_complete"] == 0 for row in rows
        ),
        "future_curve_incomplete_rows": sum(
            row["future_curve_complete"] == 0 for row in rows
        ),
        "stale_source_rows": sum(row["source_report_fresh"] == 0 for row in rows),
        "temperature_missing_rows": sum(
            not has_value(row["temperature_c"]) for row in rows
        ),
        "hours_with_off_schedule_report_in_prior_hour": sum(
            row["off_schedule_reports_last_hour"] > 0 for row in rows
        ),
        "local_days": len(date_counts),
        "local_days_not_24_rows": sum(count != 24 for count in date_counts.values()),
        "local_days_invalid_row_count": sum(
            count not in {23, 24, 25} for count in date_counts.values()
        ),
        "local_day_row_count_distribution": dict(
            sorted(Counter(date_counts.values()).items())
        ),
    }
    checks = {
        "row_count_matches_full_local_days": len(rows) == expected_rows,
        "duplicate_hours": duplicate_hours,
        "chronology_violations": chronology_violations,
        "source_after_anchor": source_after_anchor,
        "stale_age_violations": stale_age_violations,
        "label_invariant_violations": label_invariant_violations,
        "future_label_shift_violations": future_label_shift_violations,
        "lookback_count_violations": lookback_count_violations,
        "eligibility_flag_violations": eligibility_flag_violations,
    }
    passed = (
        checks["row_count_matches_full_local_days"]
        and duplicate_hours == 0
        and chronology_violations == 0
        and source_after_anchor == 0
        and stale_age_violations == 0
        and label_invariant_violations == 0
        and future_label_shift_violations == 0
        and lookback_count_violations == 0
        and eligibility_flag_violations == 0
        and counts["local_days_invalid_row_count"] == 0
    )
    return {
        "passed": passed,
        "counts": counts,
        "checks": checks,
        "missing_by_column": missing_by_column,
        "numeric_ranges": numeric_ranges,
    }


def render_processed_markdown(
    manifest: dict[str, Any], station: str
) -> str:
    validation = manifest["validation"]
    counts = validation["counts"]
    lines = [
        f"# {station} hourly training-data report",
        "",
        f"- Validation: **{'PASS' if validation['passed'] else 'FAIL'}**",
        f"- Source SHA-256: `{manifest['source_sha256']}`",
        f"- Processed SHA-256: `{manifest['processed_sha256']}`",
        f"- Hourly rows: {counts['rows']:,}",
        f"- Full local days: {counts['local_days']:,}",
        f"- Primary-task eligible rows: {counts['primary_training_eligible_rows']:,}",
        f"- Stale-source rows: {counts['stale_source_rows']:,}",
        f"- Missing hourly temperature rows: {counts['temperature_missing_rows']:,}",
        f"- Hours containing an off-schedule report: "
        f"{counts['hours_with_off_schedule_report_in_prior_hour']:,}",
        "",
        "## Validation checks",
        "",
        "| Check | Value |",
        "|---|---:|",
    ]
    for name, value in validation["checks"].items():
        lines.append(f"| {name} | {value} |")
    lines.extend(
        [
            "",
            "## Missing values in selected columns",
            "",
            "| Column | Missing rows | Missing rate |",
            "|---|---:|---:|",
        ]
    )
    for column, missing in validation["missing_by_column"].items():
        if missing:
            lines.append(
                f"| {column} | {missing:,} | {missing / counts['rows']:.4%} |"
            )
    lines.extend(["", "## Cleaning rules", ""])
    lines.extend(f"- {rule}" for rule in manifest["cleaning_rules"])
    lines.append("")
    return "\n".join(lines)


def prepare(config: ProjectConfig) -> dict[str, Any]:
    source_digest = sha256_file(config.data.raw_csv)
    if source_digest != config.data.raw_sha256:
        raise RuntimeError(
            "Raw CSV SHA-256 does not match the immutable configured source"
        )
    records = read_raw(config.data.raw_csv)
    rows = create_hourly_rows(config, records)
    validation = validate_rows(config, rows)
    if not validation["passed"]:
        raise RuntimeError(f"Processed row validation failed: {validation}")
    write_hourly_csv(config.data.processed_csv, rows)
    processed_digest = sha256_file(config.data.processed_csv)
    manifest = {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "source_csv": str(config.data.raw_csv),
        "source_sha256": source_digest,
        "processed_csv": str(config.data.processed_csv),
        "processed_sha256": processed_digest,
        "feature_columns": FEATURE_COLUMNS,
        "label_columns": LABEL_COLUMNS,
        "validation": validation,
        "cleaning_rules": [
            "Original CSV is never modified.",
            f"Only complete {config.station.timezone} local days are emitted; "
            "23/25-hour daylight-saving transition days are retained.",
            "Each hour uses the latest report at or before the hour anchor.",
            "Reports older than maximum_report_age_minutes are not used as state features.",
            "No future interpolation or backward filling is performed.",
            "IEM Fahrenheit, knots, miles and inHg are converted to SI units.",
            "Reports outside the configured scheduled minutes are retained as SPECI candidates.",
            "Rows with missing or implausible IEM temperatures are excluded from temperature-derived values.",
            "Daily maximum labels use every valid report in the local civil day.",
        ],
    }
    config.data.processed_manifest.parent.mkdir(parents=True, exist_ok=True)
    config.data.processed_manifest.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    config.data.processed_report_markdown.parent.mkdir(parents=True, exist_ok=True)
    config.data.processed_report_markdown.write_text(
        render_processed_markdown(manifest, config.station.icao),
        encoding="utf-8",
    )
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Create causal hourly airport training data."
    )
    parser.add_argument("--config", required=True, type=Path)
    args = parser.parse_args()
    manifest = prepare(load_config(args.config))
    counts = manifest["validation"]["counts"]
    print(
        f"Wrote {counts['rows']} hourly rows; "
        f"eligible={counts['primary_training_eligible_rows']}; "
        f"sha256={manifest['processed_sha256']}"
    )


if __name__ == "__main__":
    main()
