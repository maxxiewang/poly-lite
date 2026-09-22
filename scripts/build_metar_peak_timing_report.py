#!/usr/bin/env python3
"""Build a city-local 10:00--18:00 METAR daily-high timing report.

The input is the full-day raw archive produced by
``download_high_score_city_metar_history.py``.  It deliberately uses all local
hours to establish each day's final observed high, then reports only the
station's scheduled reports in the shared 10:00--18:00 local study window.
This is descriptive station-observation research, not a price backtest or a
trading signal.
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from download_high_score_city_metar_history import CITY_BY_ID, CitySpec


DEFAULT_ARCHIVE_DIR = Path("output/weather/metar-history")
DEFAULT_OUTPUT_DIR = Path("output/weather/metar-studies")
WINDOW_START = time(10, 0)
WINDOW_END = time(18, 0)


def parse_timestamp(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


def format_time(value: time) -> str:
    return value.strftime("%H:%M")


def date_range(start: date, end: date) -> list[date]:
    result: list[date] = []
    current = start
    while current <= end:
        result.append(current)
        current += timedelta(days=1)
    return result


def climate_season(local_day: date, city: CitySpec) -> str:
    """Predefined meteorological seasons; Qingdao and most primary cities are north."""
    north = {12: "winter", 1: "winter", 2: "winter", 3: "spring", 4: "spring", 5: "spring", 6: "summer", 7: "summer", 8: "summer", 9: "autumn", 10: "autumn", 11: "autumn"}
    south = {12: "summer", 1: "summer", 2: "summer", 3: "autumn", 4: "autumn", 5: "autumn", 6: "winter", 7: "winter", 8: "winter", 9: "spring", 10: "spring", 11: "spring"}
    return (south if city.city_id in {24, 25} else north)[local_day.month]


def expected_reports_for_day(local_day: date, city: CitySpec, zone: ZoneInfo) -> list[datetime]:
    return [
        datetime.combine(local_day, time(hour, minute), tzinfo=zone).astimezone(timezone.utc)
        for hour in range(24)
        for minute in city.expected_report_minutes_utc
    ]


def report_slot_times(city: CitySpec, zone: ZoneInfo) -> list[str]:
    # Use a non-DST date only to render the station's ordinary local schedule.
    sample_day = date(2025, 1, 15)
    slots = []
    for value in expected_reports_for_day(sample_day, city, zone):
        local_time = value.astimezone(zone).timetz().replace(tzinfo=None)
        if WINDOW_START <= local_time <= WINDOW_END:
            slots.append(format_time(local_time))
    return sorted(set(slots))


def load_records(path: Path, zone: ZoneInfo) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    with gzip.open(path, "rt", encoding="utf-8") as handle:
        for line_number, line in enumerate(handle, start=1):
            try:
                raw = json.loads(line)
                observed = parse_timestamp(str(raw["observed_at_utc"]))
                temp = raw.get("temp_c")
                if not isinstance(temp, (int, float)) or not math.isfinite(temp):
                    continue
            except (json.JSONDecodeError, KeyError, TypeError, ValueError) as error:
                raise ValueError(f"invalid archive record at line {line_number}: {error}") from error
            records.append({"observed_utc": observed, "observed_local": observed.astimezone(zone), "temp_c": float(temp)})
    if not records:
        raise ValueError("archive contains no usable temperature records")
    return sorted(records, key=lambda item: item["observed_utc"])


def metric(successes: int, days: int) -> dict[str, Any]:
    return {
        "days": days,
        "successes": successes,
        "probability": round(successes / days, 6) if days else None,
    }


def summarize_days(days: list[dict[str, Any]], slots: list[str]) -> dict[str, Any]:
    result_slots: list[dict[str, Any]] = []
    for slot in slots:
        first_count = sum(day["first_peak_slot"] == slot for day in days)
        at_count = sum(slot in day["daily_max_slots"] for day in days)
        result_slots.append({
            "report_local": slot,
            "first_daily_max": metric(first_count, len(days)),
            "equals_daily_max": metric(at_count, len(days)),
        })
    first_in_window = sum(day["first_peak_slot"] in slots for day in days)
    any_in_window = sum(bool(set(day["daily_max_slots"]).intersection(slots)) for day in days)
    return {
        "complete_days": len(days),
        "first_daily_max_in_window": metric(first_in_window, len(days)),
        "daily_max_seen_in_window": metric(any_in_window, len(days)),
        "slots": result_slots,
    }


def build_report(records: list[dict[str, Any]], city: CitySpec, archive_path: Path, manifest_path: Path) -> dict[str, Any]:
    zone = ZoneInfo(city.timezone)
    slots = report_slot_times(city, zone)
    by_day: dict[date, list[dict[str, Any]]] = defaultdict(list)
    by_timestamp: dict[datetime, list[dict[str, Any]]] = defaultdict(list)
    for record in records:
        by_day[record["observed_local"].date()].append(record)
        by_timestamp[record["observed_utc"]].append(record)

    first_local_day = min(by_day)
    last_local_day = max(by_day)
    complete_days: list[dict[str, Any]] = []
    excluded_boundary_days: list[dict[str, Any]] = []
    excluded_internal_days: list[dict[str, Any]] = []
    for local_day in date_range(first_local_day, last_local_day):
        expected = expected_reports_for_day(local_day, city, zone)
        missing = [timestamp for timestamp in expected if not any(row["temp_c"] is not None for row in by_timestamp.get(timestamp, []))]
        if missing:
            item = {
                "local_date": local_day.isoformat(),
                "missing_scheduled_reports_local": [format_time(timestamp.astimezone(zone).timetz().replace(tzinfo=None)) for timestamp in missing],
            }
            if local_day in {first_local_day, last_local_day}:
                excluded_boundary_days.append(item)
            else:
                excluded_internal_days.append(item)
            continue
        day_records = by_day.get(local_day, [])
        if not day_records:
            # This is reachable only for a fully absent date with a malformed
            # interval. Keep the same explicit omission behaviour.
            excluded_internal_days.append({"local_date": local_day.isoformat(), "missing_scheduled_reports_local": ["all"]})
            continue
        daily_max = max(row["temp_c"] for row in day_records)
        max_records = [row for row in day_records if row["temp_c"] == daily_max]
        first_peak = min(max_records, key=lambda row: row["observed_utc"])
        scheduled_slot_at_timestamp = {
            format_time(timestamp.astimezone(zone).timetz().replace(tzinfo=None))
            for timestamp in expected
            if any(row["temp_c"] == daily_max for row in by_timestamp.get(timestamp, []))
        }
        first_time = first_peak["observed_local"].timetz().replace(tzinfo=None)
        complete_days.append({
            "local_date": local_day.isoformat(),
            "month": local_day.month,
            "season": climate_season(local_day, city),
            "daily_max_temp_c": daily_max,
            "first_peak_slot": format_time(first_time) if WINDOW_START <= first_time <= WINDOW_END and format_time(first_time) in slots else None,
            "daily_max_slots": sorted(scheduled_slot_at_timestamp.intersection(slots)),
        })

    grouped_seasons: dict[str, list[dict[str, Any]]] = defaultdict(list)
    grouped_months: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for item in complete_days:
        grouped_seasons[item["season"]].append(item)
        grouped_months[item["month"]].append(item)
    season_order = ["spring", "summer", "autumn", "winter"]
    recent = complete_days[-30:]
    return {
        "study": "METAR observed daily-high timing profile",
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "city": {
            "city_id": city.city_id,
            "name": city.name,
            "airport_code": city.airport_code,
            "timezone": city.timezone,
            "expected_report_minutes_utc": list(city.expected_report_minutes_utc),
        },
        "definitions": {
            "daily_high": "Maximum temperature among all usable METAR records in the city-local 00:00--24:00 day.",
            "first_daily_max": "Earliest local timestamp at which the final observed daily high occurred. Tied highs after that timestamp do not count as first.",
            "equals_daily_max": "A scheduled report whose temperature equals the final observed daily high. A tied high can count at multiple report times.",
            "study_window": "Scheduled station reports from 10:00 through 18:00 inclusive in the city-local time zone.",
            "denominator": "Only local days with every expected scheduled report containing a usable temperature. Boundary partial days and internally incomplete days are excluded.",
            "season_definition": "Meteorological season by local hemisphere; Qingdao is in the Northern Hemisphere.",
        },
        "source": {
            "archive": str(archive_path.resolve()),
            "manifest": str(manifest_path.resolve()),
            "archive_records_read": len(records),
            "first_observed_at_utc": records[0]["observed_utc"].isoformat().replace("+00:00", "Z"),
            "last_observed_at_utc": records[-1]["observed_utc"].isoformat().replace("+00:00", "Z"),
        },
        "data_quality": {
            "complete_local_days": len(complete_days),
            "excluded_boundary_partial_days": excluded_boundary_days,
            "excluded_internal_incomplete_days": excluded_internal_days,
        },
        "all_history": summarize_days(complete_days, slots),
        "by_meteorological_season": [
            {"season": season, **summarize_days(grouped_seasons[season], slots)}
            for season in season_order if grouped_seasons[season]
        ],
        "by_month": [
            {"month": month, **summarize_days(grouped_months[month], slots)}
            for month in range(1, 13) if grouped_months[month]
        ],
        "recent_30_complete_days": {
            "date_range": {"start": recent[0]["local_date"], "end": recent[-1]["local_date"]} if recent else None,
            **summarize_days(recent, slots),
        },
    }


def pct(metric_value: dict[str, Any]) -> str:
    probability = metric_value["probability"]
    if probability is None:
        return "—"
    return f"{probability * 100:.1f}%（{metric_value['successes']}/{metric_value['days']} 日）"


def best_slot(summary: dict[str, Any], key: str) -> tuple[str, dict[str, Any]] | None:
    candidates = [(row["report_local"], row[key]) for row in summary["slots"]]
    return max(candidates, key=lambda item: (item[1]["probability"] or -1, item[0])) if candidates else None


def markdown_report(report: dict[str, Any]) -> str:
    city = report["city"]
    all_history = report["all_history"]
    first_best = best_slot(all_history, "first_daily_max")
    lines = [
        f"# {city['name']}（{city['airport_code']}）METAR 日高时点档案",
        "",
        "## 结论摘要",
        "",
        f"- 有效完整当地日：{all_history['complete_days']}。",
        f"- 10:00–18:00 内首次达到当日最终观测日高的比例：{pct(all_history['first_daily_max_in_window'])}。",
        f"- 全历史最常**首次**达到日高的计划报次：{first_best[0]}（{pct(first_best[1])}）。" if first_best else "- 没有可用计划报次。",
        "",
        "## 全历史：当地 10:00–18:00",
        "",
        "| 计划报次 | 首次达到当日最终日高 |",
        "| --- | ---: |",
    ]
    for row in all_history["slots"]:
        lines.append(f"| {row['report_local']} | {pct(row['first_daily_max'])} |")
    lines.extend([
        "", "## 按气象季节：当地 10:00–18:00", "",
        "每格均为该季节内的历史频率（首次日高天数 / 完整日数）；每个季节的全部计划报次都保留。",
        "",
        "| 计划报次 | 春：首次日高 | 夏：首次日高 | 秋：首次日高 | 冬：首次日高 |",
        "| --- | ---: | ---: | ---: | ---: |",
    ])
    names = {"spring": "春", "summer": "夏", "autumn": "秋", "winter": "冬"}
    season_summaries = {summary["season"]: summary for summary in report["by_meteorological_season"]}
    lines.append("| 完整日 | " + " | ".join(str(season_summaries[season]["complete_days"]) for season in ("spring", "summer", "autumn", "winter")) + " |")
    rows_by_season = {
        season: {row["report_local"]: row for row in summary["slots"]}
        for season, summary in season_summaries.items()
    }
    for slot in all_history["slots"]:
        slot_time = slot["report_local"]
        values: list[str] = []
        for season in ("spring", "summer", "autumn", "winter"):
            season_row = rows_by_season.get(season, {}).get(slot_time)
            values.append(pct(season_row["first_daily_max"]) if season_row else "—")
        lines.append(f"| {slot_time} | " + " | ".join(values) + " |")
    lines.extend([
        "", "## 按月份：当地 10:00–18:00", "",
        "每格均为该月份内的历史频率（首次日高天数 / 完整日数）。",
        "",
        "| 计划报次 | 1月 | 2月 | 3月 | 4月 | 5月 | 6月 | 7月 | 8月 | 9月 | 10月 | 11月 | 12月 |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ])
    month_summaries = {summary["month"]: summary for summary in report["by_month"]}
    lines.append("| 完整日 | " + " | ".join(str(month_summaries[month]["complete_days"]) if month in month_summaries else "—" for month in range(1, 13)) + " |")
    rows_by_month = {
        month: {row["report_local"]: row for row in summary["slots"]}
        for month, summary in month_summaries.items()
    }
    for slot in all_history["slots"]:
        slot_time = slot["report_local"]
        values = [pct(rows_by_month.get(month, {}).get(slot_time, {}).get("first_daily_max", {"probability": None})) for month in range(1, 13)]
        lines.append(f"| {slot_time} | " + " | ".join(values) + " |")
    recent = report["recent_30_complete_days"]
    lines.extend(["", "## 最近 30 个完整日", "", f"范围：{recent['date_range']['start']} 至 {recent['date_range']['end']}。", "", "| 计划报次 | 首次达到当日最终日高 |", "| --- | ---: |"])
    for row in recent["slots"]:
        lines.append(f"| {row['report_local']} | {pct(row['first_daily_max'])} |")
    quality = report["data_quality"]
    lines.extend([
        "", "## 数据质量与口径", "",
        f"- 输入报文：{report['source']['archive_records_read']} 条；覆盖 {report['source']['first_observed_at_utc']} 至 {report['source']['last_observed_at_utc']}。",
        f"- 边界残缺日（剔除）：{len(quality['excluded_boundary_partial_days'])}；内部缺报日（剔除）：{len(quality['excluded_internal_incomplete_days'])}。",
        "- 日高按全天当地 00:00–24:00 报文确定；表格只展示 10:00–18:00 的计划报次。若多报持平日高，只将最早一报记为“首次达到最终日高”，因此本指标按日互斥；窗口内各行可相加。",
        "- 这些是站点历史观测特征，不是价格回测、可成交收益或未来交易建议。",
        "",
    ])
    return "\n".join(line for line in lines if line != "") + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--city-id", type=int, default=49, help="Primary-city ID; default is Qingdao (49).")
    parser.add_argument("--archive-dir", type=Path, default=DEFAULT_ARCHIVE_DIR)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    args = parser.parse_args()
    city = CITY_BY_ID.get(args.city_id)
    if city is None:
        parser.error("city ID is not in the initial score>=4 archive catalogue")
    archive_path = args.archive_dir / f"{city.slug}.metar.jsonl.gz"
    manifest_path = args.archive_dir / f"{city.slug}.metar.manifest.json"
    if not archive_path.is_file() or not manifest_path.is_file():
        parser.error(f"archive and manifest must exist for {city.name}; run the collector first")
    report = build_report(load_records(archive_path, ZoneInfo(city.timezone)), city, archive_path, manifest_path)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    json_path = args.output_dir / f"{city.slug}.metar-peak-timing.summary.json"
    markdown_path = args.output_dir / f"{city.slug}.metar-peak-timing.md"
    for target, content in ((json_path, json.dumps(report, ensure_ascii=False, indent=2) + "\n"), (markdown_path, markdown_report(report))):
        temporary = target.with_suffix(target.suffix + ".part")
        temporary.write_text(content, encoding="utf-8")
        temporary.replace(target)
    print(json.dumps({"city": city.name, "json_output": str(json_path.resolve()), "markdown_output": str(markdown_path.resolve()), "complete_local_days": report["all_history"]["complete_days"]}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
