#!/usr/bin/env python3
"""Retrieve IEM/NOAA CSV ``tmpf`` values for Qingdao's 15:00 target days.

The committed METAR archive preserves raw integer-Celsius METAR temperature
groups, while IEM's public CSV also exposes ``tmpf`` (Fahrenheit, sometimes
decimal).  This script keeps those two representations distinct and produces
an auditable local extract for the 22 autumn days whose final observed daily
high first appeared at 15:00 Asia/Shanghai time.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
import sys


sys.path.insert(0, str(Path(__file__).resolve().parent))
from download_high_score_city_metar_history import CITY_BY_ID, fetch_iem_csv, nullable_float, raw_station_code, raw_temperature_c, source_url  # noqa: E402
from mine_qingdao_autumn_1500_rules import DEFAULT_ARCHIVE, QINGDAO_ZONE, load_complete_autumn_days  # noqa: E402


DEFAULT_CSV = Path("output/weather/metar-studies/qingdao.autumn-1500-target-tmpf.csv")
DEFAULT_REPORT = Path("output/weather/metar-studies/qingdao.autumn-1500-target-tmpf.md")


def fahrenheit_to_celsius(value: float) -> float:
    return (value - 32) * 5 / 9


def target_dates(archive_path: Path) -> set[date]:
    return {date.fromisoformat(day["date"]) for day in load_complete_autumn_days(archive_path) if day["target_first_daily_high_at_1500"]}


def fetch_target_rows(target_days: set[date], timeout_seconds: float, retries: int) -> tuple[list[dict], str]:
    city = CITY_BY_ID[49]
    start = min(target_days) - timedelta(days=1)
    end = max(target_days) + timedelta(days=2)
    request_url = source_url(city, start, end)
    payload = fetch_iem_csv(request_url, timeout_seconds, retries)
    reader = csv.DictReader(io.StringIO(payload))
    if reader.fieldnames is None or not {"station", "valid", "tmpf", "metar"}.issubset(reader.fieldnames):
        raise ValueError("IEM CSV did not contain station, valid, tmpf, and metar columns")
    rows: list[dict] = []
    for source_row, item in enumerate(reader, start=2):
        raw_text = (item.get("metar") or "").strip()
        station = (item.get("station") or "").strip().upper()
        if station != city.airport_code and raw_station_code(raw_text) != city.airport_code:
            continue
        try:
            observed_utc = datetime.strptime((item.get("valid") or "").strip(), "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        observed_local = observed_utc.astimezone(QINGDAO_ZONE)
        if observed_local.date() not in target_days:
            continue
        source_tmpf = nullable_float(item.get("tmpf"))
        rows.append({
            "local_date": observed_local.date().isoformat(),
            "observed_at_local": observed_local.isoformat(),
            "observed_at_utc": observed_utc.isoformat().replace("+00:00", "Z"),
            "source_tmpf": source_tmpf,
            "source_tmpf_celsius": round(fahrenheit_to_celsius(source_tmpf), 3) if source_tmpf is not None else None,
            "raw_metar_temp_c": raw_temperature_c(raw_text),
            "raw_metar": raw_text,
            "source_csv_row": source_row,
        })
    return sorted(rows, key=lambda row: row["observed_at_utc"]), request_url


def render_report(rows: list[dict], target_days: set[date], request_url: str) -> str:
    by_date: dict[str, list[dict]] = {}
    for row in rows:
        by_date.setdefault(row["local_date"], []).append(row)
    slots = {"13:00", "14:00", "15:00", "16:00", "17:00"}
    lines = [
        "# 青岛 15:00 首次日高：IEM/NOAA `tmpf` 小数温度提取",
        "",
        "## 口径",
        "",
        "- 目标日来自本地完整秋日档案：最终观测日高第一次出现在青岛当地 15:00 的 22 天。",
        "- `raw_metar_temp_c` 是原始 METAR 温度组，例如 `25/14` 中的整数 25°C。",
        "- `source_tmpf` 是同一 IEM/NOAA CSV 行的 `tmpf` 字段；`source_tmpf_celsius` 按 `(°F−32)×5÷9` 换算。两者不得混称。",
        "- 为便于核对，CSV 包含目标日全部报文；本表仅展示当地 13:00–17:00 整点报文。",
        f"- 公开来源请求：`{request_url}`。",
        "",
        "## 13:00–17:00 对照",
        "",
        "| 日期 | 当地时刻 | `tmpf` °F | 换算 °C | 原始 METAR °C |",
        "| --- | --- | ---: | ---: | ---: |",
    ]
    for local_day in sorted(by_date):
        for row in by_date[local_day]:
            local_time = row["observed_at_local"][11:16]
            if local_time not in slots:
                continue
            tmpf = "--" if row["source_tmpf"] is None else f"{row['source_tmpf']:.1f}"
            celsius = "--" if row["source_tmpf_celsius"] is None else f"{row['source_tmpf_celsius']:.3f}"
            raw_c = "--" if row["raw_metar_temp_c"] is None else str(row["raw_metar_temp_c"])
            lines.append(f"| {local_day} | {local_time} | {tmpf} | {celsius} | {raw_c} |")
    missing_days = sorted(day.isoformat() for day in target_days.difference(date.fromisoformat(value) for value in by_date))
    lines.extend(["", "## 数据完整性", "", f"- 目标日：{len(target_days)}；拉回报文的目标日：{len(by_date)}；报文行：{len(rows)}。"])
    if missing_days:
        lines.append(f"- 未匹配目标日：{', '.join(missing_days)}。")
    else:
        lines.append("- 22 个目标日均已匹配到 CSV 报文。")
    return "\n".join(lines) + "\n"


def write_csv(path: Path, rows: list[dict]) -> None:
    fields = ["local_date", "observed_at_local", "observed_at_utc", "source_tmpf", "source_tmpf_celsius", "raw_metar_temp_c", "raw_metar", "source_csv_row"]
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=DEFAULT_ARCHIVE)
    parser.add_argument("--csv-output", type=Path, default=DEFAULT_CSV)
    parser.add_argument("--report-output", type=Path, default=DEFAULT_REPORT)
    parser.add_argument("--timeout-seconds", type=float, default=90.0)
    parser.add_argument("--retries", type=int, default=3)
    args = parser.parse_args()
    targets = target_dates(args.archive)
    rows, request_url = fetch_target_rows(targets, args.timeout_seconds, args.retries)
    args.csv_output.parent.mkdir(parents=True, exist_ok=True)
    args.report_output.parent.mkdir(parents=True, exist_ok=True)
    write_csv(args.csv_output, rows)
    args.report_output.write_text(render_report(rows, targets, request_url), encoding="utf-8")
    print(json.dumps({"target_days": len(targets), "rows": len(rows), "csv": str(args.csv_output), "report": str(args.report_output)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
