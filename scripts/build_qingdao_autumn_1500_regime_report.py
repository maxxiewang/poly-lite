#!/usr/bin/env python3
"""Describe pre-14:00 weather regimes around Qingdao autumn 15:00 daily highs.

The report is an all-sample descriptive comparison of local ZSQD METAR days.
It never uses the 15:00 report as a feature; the 15:00 outcome is used only
as the historical label.
"""

from __future__ import annotations

import argparse
from collections import Counter
from pathlib import Path
import sys


sys.path.insert(0, str(Path(__file__).resolve().parent))
from mine_qingdao_autumn_1500_rules import DEFAULT_ARCHIVE, load_complete_autumn_days, parse_metar  # noqa: E402


DEFAULT_OUTPUT = Path("output/weather/metar-studies/qingdao.autumn-1500-regime-deep-dive.md")


def metar_value(day: dict, hour: int, key: str):
    return parse_metar(day["hourly"][f"{hour:02}:00"]["raw_text"])[key]


def wind_regime(day: dict) -> str:
    sectors = [metar_value(day, hour, "wind_sector") for hour in (12, 13, 14)]
    if sectors == ["north", "north", "north"]:
        return "持续北风"
    if sectors[-1] == "north" and sectors[0] != "north":
        return "转北风"
    if sectors[0] == "north" and sectors[-1] != "north":
        return "离开北风"
    if len(set(sectors)) == 1:
        return "稳定其他风向"
    return "其他转换"


def wind_speed_change(day: dict) -> str:
    start = metar_value(day, 12, "wind_speed_mps")
    end = metar_value(day, 14, "wind_speed_mps")
    if start is None or end is None:
        return "缺失"
    delta = end - start
    if delta >= 2:
        return "增强 ≥2 m/s"
    if delta <= -2:
        return "减弱 ≥2 m/s"
    return "变化小（±1 m/s）"


def pressure_change(day: dict) -> str:
    start = metar_value(day, 12, "pressure_hpa")
    end = metar_value(day, 14, "pressure_hpa")
    if start is None or end is None:
        return "缺失"
    delta = end - start
    if delta <= -1:
        return "下降 ≥1 hPa"
    if delta >= 1:
        return "上升 ≥1 hPa"
    return "持平"


def cloud_transition(day: dict) -> str:
    start = metar_value(day, 12, "cloud_group")
    end = metar_value(day, 14, "cloud_group")
    if start == end == "cavok":
        return "持续 CAVOK"
    if start == end == "broken_or_overcast":
        return "持续多云/阴"
    if start == end == "few_or_scattered":
        return "持续少云/疏云"
    return "云况变化或其他"


def percent(numerator: int, denominator: int) -> str:
    return f"{numerator / denominator * 100:.1f}%" if denominator else "--"


def summary_rows(days: list[dict], classifier) -> list[tuple[str, int, int, int]]:
    groups: dict[str, list[dict]] = {}
    for day in days:
        groups.setdefault(classifier(day), []).append(day)
    result = []
    for label, group in groups.items():
        first_peak = sum(day["target_first_daily_high_at_1500"] for day in group)
        fifteen_rise = sum(day["hourly"]["15:00"]["temp_c"] > day["hourly"]["14:00"]["temp_c"] for day in group)
        result.append((label, len(group), first_peak, fifteen_rise))
    return sorted(result, key=lambda row: row[0])


def table(title: str, rows: list[tuple[str, int, int, int]]) -> list[str]:
    lines = [f"## {title}", "", "| 天气型 | 天数 | 15:00 首次日高 | 15:00 比 14:00 升温 |", "| --- | ---: | ---: | ---: |"]
    for label, days, first_peak, fifteen_rise in rows:
        lines.append(f"| {label} | {days} | {first_peak}/{days}（{percent(first_peak, days)}） | {fifteen_rise}/{days}（{percent(fifteen_rise, days)}） |")
    return lines


def render(days: list[dict], archive_path: Path) -> str:
    target_days = [day for day in days if day["target_first_daily_high_at_1500"]]
    lines = [
        "# 青岛胶东机场秋季 15:00 首次日高：天气型深挖",
        "",
        "## 口径",
        "",
        f"- 输入：本地 ZSQD METAR 档案 `{archive_path}`；青岛当地时区。",
        f"- 样本：完整秋日 {len(days)} 天，其中历史目标日 {len(target_days)} 天。",
        "- 特征：仅使用 12:00、13:00、14:00 及以前报文；15:00 仅用于事后标签。",
        "- 这份报告是相关性描述，不能证明风向或任何单项观测导致升温。",
        "",
    ]
    for title, classifier in [
        ("12→14 风向天气型", wind_regime),
        ("12→14 风速变化", wind_speed_change),
        ("12→14 气压变化", pressure_change),
        ("12→14 云况", cloud_transition),
    ]:
        lines.extend(table(title, summary_rows(days, classifier)))
        lines.append("")
    lines.extend([
        "## 读法",
        "",
        "- 持续北风与 15:00 首次日高有弱正关联，但只覆盖部分目标日，不能单独当作原因或充分条件。",
        "- 风速在 12→14 明显增强时，目标日比例较低；这更像午后输送/混合改变后温度不易继续爬升的候选解释，仍需更高频观测验证。",
        "- 气压下降几乎覆盖绝大多数秋日，区分度很弱；持续 CAVOK 也不构成单独信号。",
        "- ZSQD 位于胶州，不能把青岛中心城区的海风时间表直接套用到机场。要验证海陆风机制，应补充周边站点、海温或再分析风场。",
        "",
        "## 22 个目标日：12→14 天气型",
        "",
        "| 日期 | 温度 12/13/14°C | 风向型 | 风速变化 | 气压变化 | 云况 |",
        "| --- | --- | --- | --- | --- | --- |",
    ])
    for day in target_days:
        temperatures = "/".join(str(int(day["hourly"][f"{hour:02}:00"]["temp_c"])) for hour in (12, 13, 14))
        lines.append(f"| {day['date']} | {temperatures} | {wind_regime(day)} | {wind_speed_change(day)} | {pressure_change(day)} | {cloud_transition(day)} |")
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=DEFAULT_ARCHIVE)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    days = load_complete_autumn_days(args.archive)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(render(days, args.archive), encoding="utf-8")
    print(f"wrote {args.output} from {len(days)} complete autumn days")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
