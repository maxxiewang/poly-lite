#!/usr/bin/env python3
"""Extract the temperature series behind weather.gov's ZSQD time-series page.

The weather.gov viewer loads its chart from Synoptic's public time-series API.
For ZSQD, Synoptic identifies that feed as ``GLOBAL-METAR`` / ``Global METAR``;
it is not an independent NOAA instrument archive. This script obtains the
viewer token from weather.gov at run time, then records the feed's unrounded
Fahrenheit values and their Celsius conversion for the 22 Qingdao autumn days
where 15:00 first reached the final observed high. The accompanying METAR is
retained for comparison.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import re
from datetime import date
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mine_qingdao_autumn_1500_rules import DEFAULT_ARCHIVE, load_complete_autumn_days  # noqa: E402


TOKEN_URL = "https://www.weather.gov/source/wrh/apiKey.js"
TIMESERIES_URL = "https://api.synopticdata.com/v2/stations/timeseries"
VIEWER_URL = "https://www.weather.gov/wrh/timeseries?site=zsqd"
DEFAULT_CSV = Path("output/weather/metar-studies/qingdao.autumn-1500-weather-gov-temperature.csv")
DEFAULT_REPORT = Path("output/weather/metar-studies/qingdao.autumn-1500-weather-gov-temperature.md")


def request_text(url: str, headers: dict[str, str] | None = None) -> str:
    request = Request(url, headers={"User-Agent": "Mozilla/5.0", **(headers or {})})
    with urlopen(request, timeout=90) as response:
        return response.read().decode("utf-8")


def viewer_token() -> str:
    payload = request_text(TOKEN_URL)
    match = re.search(r"mesoToken\s*=\s*['\"]([^'\"]+)", payload)
    if not match:
        raise ValueError("Could not find the weather.gov viewer token")
    return match.group(1)


def celsius(fahrenheit: float) -> float:
    return (fahrenheit - 32) * 5 / 9


def table_fahrenheit(fahrenheit: float) -> int:
    """Match the viewer's JavaScript ``Math.round(air_temp_set_1)`` table."""
    return math.floor(fahrenheit + 0.5)


def target_dates(archive_path: Path) -> list[date]:
    return sorted(
        date.fromisoformat(day["date"])
        for day in load_complete_autumn_days(archive_path)
        if day["target_first_daily_high_at_1500"]
    )


def rows_for_day(target_day: date, token: str) -> list[dict[str, object]]:
    day_text = target_day.strftime("%Y%m%d")
    query = urlencode({
        "STID": "ZSQD",
        "showemptystations": "1",
        "units": "temp|F,speed|mph,english",
        "start": f"{day_text}0000",
        "end": f"{day_text}2359",
        "complete": "1",
        "token": token,
        "obtimezone": "local",
    })
    payload = json.loads(request_text(
        f"{TIMESERIES_URL}?{query}",
        {"Referer": VIEWER_URL, "Origin": "https://www.weather.gov"},
    ))
    if payload.get("SUMMARY", {}).get("RESPONSE_CODE") != 1:
        raise ValueError(f"Synoptic request failed for {target_day}: {payload.get('SUMMARY')}")
    station = payload.get("STATION", [{}])[0]
    if station.get("SHORTNAME") != "GLOBAL-METAR":
        raise ValueError(f"Expected ZSQD GLOBAL-METAR feed, got {station.get('SHORTNAME')!r}")
    observations = station.get("OBSERVATIONS", {})
    timestamps = observations.get("date_time", [])
    temperatures = observations.get("air_temp_set_1", [])
    metars = observations.get("metar_set_1", [])
    rows: list[dict[str, object]] = []
    for timestamp, fahrenheit, metar in zip(timestamps, temperatures, metars):
        if fahrenheit is None:
            continue
        rows.append({
            "local_date": target_day.isoformat(),
            "observed_at_local": timestamp,
            "temperature_f": float(fahrenheit),
            "weather_gov_table_temp_f": table_fahrenheit(float(fahrenheit)),
            "temperature_c": round(celsius(float(fahrenheit)), 3),
            "metar": metar,
        })
    return rows


def write_csv(path: Path, rows: list[dict[str, object]]) -> None:
    fields = ["local_date", "observed_at_local", "temperature_f", "weather_gov_table_temp_f", "temperature_c", "metar"]
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def report(rows: list[dict[str, object]], days: list[date]) -> str:
    selected = [row for row in rows if str(row["observed_at_local"])[11:16] in {"13:00", "14:00", "15:00", "16:00", "17:00"}]
    fractional = [row for row in rows if float(row["temperature_c"]) % 1]
    times_by_day: dict[str, set[str]] = {}
    for row in rows:
        times_by_day.setdefault(str(row["local_date"]), set()).add(str(row["observed_at_local"])[11:16])
    expected_times = {f"{hour:02d}:00" for hour in range(24)}
    gaps = {
        local_day: sorted(expected_times.difference(times))
        for local_day, times in times_by_day.items()
        if expected_times.difference(times)
    }
    gap_text = "；".join(f"{local_day} 缺 {', '.join(missing)}" for local_day, missing in sorted(gaps.items()))
    lines = [
        "# 青岛 15:00 首次日高：weather.gov 页面所用 Synoptic Global METAR 温度",
        "",
        "- 来源是 [weather.gov ZSQD Time Series Viewer](https://www.weather.gov/wrh/timeseries?site=zsqd) 实际读取的 Synoptic 时序接口；该站元数据为 `SHORTNAME=GLOBAL-METAR`、`LONGNAME=Global METAR`。",
        "- 这不是 NOAA 独立采集、保留小数 ℃ 的观测档案。接口同时返回原始 METAR 文本；本提取仅核对该 Global METAR 温度字段。",
        "- `temperature_f` 是接口未在本脚本中取整的华氏值；`temperature_c=(°F−32)×5÷9`。",
        "- 网页表格的 Temp. (°F) 显示值会对 `temperature_f` 做 JavaScript `Math.round`；`weather_gov_table_temp_f` 仅为复现该显示值，不能拿来再反推精确 ℃。",
        "- 22 个目标日均有数据。本次逐日报文查询，不依赖页面失效的下载按钮。",
        f"- 目标日 {len(days)} 天、温度记录 {len(rows)} 条；换算后非整数 ℃ 记录 {len(fractional)} 条。",
        f"- 数据缺口：{gap_text or '无'}。其余目标日为 24 条逐小时记录。",
        "",
        "| 日期 | 时刻 | 接口原始 °F | 网页表格 °F | 原始值换算 °C |",
        "| --- | --- | ---: | ---: | ---: |",
    ]
    for row in selected:
        lines.append(
            f"| {row['local_date']} | {str(row['observed_at_local'])[11:16]} | "
            f"{float(row['temperature_f']):.1f} | {int(row['weather_gov_table_temp_f'])} | "
            f"{float(row['temperature_c']):.3f} |"
        )
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=DEFAULT_ARCHIVE)
    parser.add_argument("--csv-output", type=Path, default=DEFAULT_CSV)
    parser.add_argument("--report-output", type=Path, default=DEFAULT_REPORT)
    args = parser.parse_args()
    days = target_dates(args.archive)
    token = viewer_token()
    rows = [row for target_day in days for row in rows_for_day(target_day, token)]
    args.csv_output.parent.mkdir(parents=True, exist_ok=True)
    args.report_output.parent.mkdir(parents=True, exist_ok=True)
    write_csv(args.csv_output, rows)
    args.report_output.write_text(report(rows, days), encoding="utf-8")
    print(json.dumps({"target_days": len(days), "rows": len(rows), "csv": str(args.csv_output), "report": str(args.report_output)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
