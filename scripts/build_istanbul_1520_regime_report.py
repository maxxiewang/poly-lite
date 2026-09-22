#!/usr/bin/env python3
"""Describe Istanbul LTFM 15:20 first-daily-high weather patterns locally.

Features end at the 14:50 local METAR.  The 15:20 temperature is used only
to label historical days, so this is an all-sample descriptive study rather
than a forecast or trading test.
"""

from __future__ import annotations

import argparse
import gzip
import json
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo


sys.path.insert(0, str(Path(__file__).resolve().parent))
from mine_qingdao_autumn_1500_rules import parse_metar  # noqa: E402


DEFAULT_ARCHIVE = Path("output/weather/metar-history/istanbul.metar.jsonl.gz")
DEFAULT_OUTPUT = Path("output/weather/metar-studies/istanbul.1520-first-peak-deep-dive.md")
ZONE = ZoneInfo("Europe/Istanbul")


def load_days(path: Path) -> list[dict]:
    grouped: dict = defaultdict(list)
    with gzip.open(path, "rt", encoding="utf-8") as handle:
        for source_line, line in enumerate(handle, start=1):
            raw = json.loads(line)
            if not isinstance(raw.get("temp_c"), (int, float)):
                continue
            observed = datetime.fromisoformat(raw["observed_at_utc"].replace("Z", "+00:00")).astimezone(ZONE)
            grouped[observed.date()].append({"observed": observed, "temp_c": float(raw["temp_c"]), "raw_text": str(raw.get("raw_text") or ""), "source_line": source_line})
    days: list[dict] = []
    for local_day, rows in sorted(grouped.items()):
        reports: dict = defaultdict(list)
        for row in rows:
            reports[row["observed"].strftime("%H:%M")].append(row)
        if not all(f"{hour:02}:{minute:02}" in reports for hour in range(24) for minute in (20, 50)):
            continue
        hourly = {slot: min(values, key=lambda item: item["source_line"]) for slot, values in reports.items()}
        high = max(row["temp_c"] for row in rows)
        first_high = min((row for row in rows if row["temp_c"] == high), key=lambda item: item["observed"])
        days.append({"date": local_day.isoformat(), "hourly": hourly, "target": first_high["observed"].strftime("%H:%M") == "15:20"})
    return days


def temp(day: dict, slot: str) -> float:
    return day["hourly"][slot]["temp_c"]


def wind_sector(day: dict) -> str:
    return str(parse_metar(day["hourly"]["14:50"]["raw_text"])["wind_sector"])


def count(days: list[dict], predicate) -> tuple[int, int]:
    matched = [day for day in days if predicate(day)]
    return len(matched), sum(day["target"] for day in matched)


def pct(part: int, whole: int) -> str:
    return f"{part / whole * 100:.1f}%" if whole else "--"


def render(days: list[dict], archive: Path, period_label: str) -> str:
    targets = [day for day in days if day["target"]]
    plateau_2 = lambda day: temp(day, "14:20") == temp(day, "14:50")
    plateau_3 = lambda day: temp(day, "13:50") == temp(day, "14:20") == temp(day, "14:50")
    plateau_4 = lambda day: temp(day, "13:20") == temp(day, "13:50") == temp(day, "14:20") == temp(day, "14:50")
    south_or_east = lambda day: wind_sector(day) in {"south", "east"}
    rows = [
        ("14:20 与 14:50 持平", plateau_2),
        ("13:50–14:50 连续三报持平", plateau_3),
        ("13:20–14:50 连续四报持平", plateau_4),
        ("14:50 南风或东风", south_or_east),
        ("四报持平 + 14:50 南风或东风", lambda day: plateau_4(day) and south_or_east(day)),
    ]
    lines = [
        f"# 伊斯坦布尔 LTFM：15:20 首次日高深挖（{period_label}）",
        "",
        "## 口径",
        "",
        f"- 输入：本地档案 `{archive}`；当地时区 `Europe/Istanbul`。",
        f"- 完整日：{len(days)}；15:20 首次达到最终日高：{len(targets)} 天。",
        "- 规则特征只使用 14:50 及以前的报文；15:20 仅用于给历史日贴标签。",
        "- 温度是 METAR 整摄氏度读数；“15:20 跳 1°C”可能只是缓慢升温跨过下一整数，不应自动解释为短时突发升温。",
        "",
        "## 温度平台与风向",
        "",
        "| 14:50 前可见形态 | 触发日 | 15:20 首次日高 |",
        "| --- | ---: | ---: |",
    ]
    for label, predicate in rows:
        total, hits = count(days, predicate)
        lines.append(f"| {label} | {total} | {hits}/{total}（{pct(hits, total)}） |")
    lines.extend(["", "## 14:50 风向", "", "| 风向 | 天数 | 15:20 首次日高 |", "| --- | ---: | ---: |"])
    for sector in ("north", "east", "south", "west", "variable"):
        total, hits = count(days, lambda day, sector=sector: wind_sector(day) == sector)
        lines.append(f"| {sector} | {total} | {hits}/{total}（{pct(hits, total)}） |")
    lines.extend([
        "",
        "## 可成立的描述",
        "",
        "- 目标日主要表现为 14:50 前多个整点/半点温度持平，随后 15:20 首次报出高 1°C；这是本站温度粒度与缓慢午后升温共同形成的模式。",
        "- 南风/东风目标比例高于北风；LTFM 位于伊斯坦布尔北侧、黑海一侧，这与北向海上气流较易抑制继续升温的解释相容，但本档案不能证明因果。",
        "- 即使同时使用四报平台和南/东风，仍有大量非目标日，不能将其视为确定预测。",
        "",
        "## 44 个目标日",
        "",
        "| 日期 | 温度 13:20/13:50/14:20/14:50°C | 14:50 风向 |",
        "| --- | --- | --- |",
    ])
    for day in targets:
        sequence = "/".join(str(int(temp(day, slot))) for slot in ("13:20", "13:50", "14:20", "14:50"))
        lines.append(f"| {day['date']} | {sequence} | {wind_sector(day)} |")
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=DEFAULT_ARCHIVE)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--months", type=int, nargs="+", help="Optional local calendar months to include, for example: --months 9 10 11")
    args = parser.parse_args()
    days = load_days(args.archive)
    if args.months:
        invalid = sorted(set(args.months).difference(range(1, 13)))
        if invalid:
            parser.error(f"months must be in 1..12: {invalid}")
        included = set(args.months)
        days = [day for day in days if int(day["date"][5:7]) in included]
        period_label = "、".join(f"{month}月" for month in sorted(included))
    else:
        period_label = "全年"
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(render(days, args.archive, period_label), encoding="utf-8")
    print(f"wrote {args.output} from {len(days)} complete days")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
