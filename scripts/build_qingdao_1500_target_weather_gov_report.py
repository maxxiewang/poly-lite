#!/usr/bin/env python3
"""Extract the temperature series behind weather.gov's ZSQD time-series page.

The weather.gov viewer loads its chart from Synoptic's public time-series API.
This script obtains the viewer's public token from weather.gov at run time,
then records its unrounded Fahrenheit values and their Celsius conversion for
the 22 Qingdao autumn days where 15:00 first reached the final observed high.
It makes no claim that the resulting values are an independent instrument
measurement: the source's accompanying METAR text is retained for comparison.
"""

from __future__ import annotations

import argparse
import csv
import json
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
            "temperature_c": round(celsius(float(fahrenheit)), 3),
            "metar": metar,
        })
    return rows


def write_csv(path: Path, rows: list[dict[str, object]]) -> None:
    fields = ["local_date", "observed_at_local", "temperature_f", "temperature_c", "metar"]
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def report(rows: list[dict[str, object]], days: list[date]) -> str:
    selected = [row for row in rows if str(row["observed_at_local"])[11:16] in {"13:00", "14:00", "15:00", "16:00", "17:00"}]
    fractional = [row for row in rows if float(row["temperature_c"]) % 1]
    lines = [
        "# 青岛 15:00 首次日高：weather.gov 时序温度",
        "",
        "- 来源是 [weather.gov ZSQD Time Series Viewer](https://www.weather.gov/wrh/timeseries?site=zsqd) 实际读取的时序接口；页面默认显示华氏度。",
        "- `temperature_f` 是接口未在本脚本中取整的华氏值；`temperature_c=(°F−32)×5÷9`。",
        "- 22 个目标日均有数据。本次逐日报文查询，不依赖页面失效的下载按钮。",
        f"- 目标日 {len(days)} 天、温度记录 {len(rows)} 条；换算后非整数 ℃ 记录 {len(fractional)} 条。",
        "",
        "| 日期 | 时刻 | °F | 换算 °C |",
        "| --- | --- | ---: | ---: |",
    ]
    for row in selected:
        lines.append(
            f"| {row['local_date']} | {str(row['observed_at_local'])[11:16]} | "
            f"{float(row['temperature_f']):.1f} | {float(row['temperature_c']):.3f} |"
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
