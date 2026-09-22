#!/usr/bin/env python3
"""Mine descriptive pre-14:00 METAR rule candidates for Qingdao autumn days.

This script uses the committed local archive only.  Its target is whether the
final observed daily high first occurs at 15:00 Asia/Shanghai time.  It is a
full-sample descriptive study, not a forecasting or trading system.
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import re
from collections import defaultdict
from datetime import datetime
from itertools import combinations
from pathlib import Path
from zoneinfo import ZoneInfo


DEFAULT_ARCHIVE = Path("output/weather/metar-history/qingdao.metar.jsonl.gz")
DEFAULT_OUTPUT = Path("output/weather/metar-studies/qingdao.autumn-1500-rule-matrix.json")
QINGDAO_ZONE = ZoneInfo("Asia/Shanghai")
WIND_RE = re.compile(r"\b(?P<direction>VRB|\d{3})(?P<speed>\d{2,3})(?:G\d{2,3})?(?P<unit>MPS|KT)\b")
TEMP_DEW_RE = re.compile(r"\b(?P<temp>M?\d{2})/(?P<dew>M?\d{2})\b")
PRESSURE_RE = re.compile(r"\bQ(?P<pressure>\d{4})\b")
FEATURE_LABELS = {
    "12_to_13_trend": "12→13 温度趋势",
    "13_to_14_trend": "13→14 温度趋势",
    "12_to_14_shape": "12→14 温度形态",
    "10_to_14_warming": "10→14 净升温",
    "14_is_max_so_far": "14 点为截至当时日高",
    "14_wind_sector": "14 点风向象限",
    "14_wind_speed": "14 点风速",
    "14_cloud": "14 点云况",
    "14_present_weather": "14 点天气现象",
    "14_dewpoint_spread": "14 点温露差",
    "12_to_14_dewpoint_spread_trend": "12→14 温露差趋势",
    "12_to_14_pressure": "12→14 气压变化",
}


def metar_integer(token: str) -> int:
    return -int(token[1:]) if token.startswith("M") else int(token)


def wind_sector(direction: str | None) -> str:
    if direction is None:
        return "missing"
    if direction == "VRB":
        return "variable"
    degrees = int(direction)
    if degrees >= 315 or degrees <= 45:
        return "north"
    if degrees <= 135:
        return "east"
    if degrees <= 225:
        return "south"
    return "west"


def cloud_group(raw_text: str) -> str:
    if "CAVOK" in raw_text:
        return "cavok"
    if re.search(r"\b(?:BKN|OVC)\d{3}", raw_text):
        return "broken_or_overcast"
    if re.search(r"\b(?:FEW|SCT)\d{3}", raw_text):
        return "few_or_scattered"
    if re.search(r"\b(?:SKC|NSC|NCD)\b", raw_text):
        return "clear"
    return "other_or_missing"


def parse_metar(raw_text: str) -> dict[str, object]:
    wind = WIND_RE.search(raw_text)
    temperature_dewpoint = TEMP_DEW_RE.search(raw_text)
    pressure = PRESSURE_RE.search(raw_text)
    dewpoint_spread = None
    if temperature_dewpoint:
        dewpoint_spread = metar_integer(temperature_dewpoint.group("temp")) - metar_integer(temperature_dewpoint.group("dew"))
    speed_mps = None
    direction = None
    if wind:
        direction = wind.group("direction")
        raw_speed = int(wind.group("speed"))
        speed_mps = raw_speed if wind.group("unit") == "MPS" else raw_speed * 0.514444
    return {
        "wind_sector": wind_sector(direction),
        "wind_speed_mps": speed_mps,
        "dewpoint_spread_c": dewpoint_spread,
        "pressure_hpa": int(pressure.group("pressure")) if pressure else None,
        "cloud_group": cloud_group(raw_text),
        "present_weather": "yes" if re.search(r"\b(?:[+-]?(?:RA|DZ|SN|SG|IC|PL|GR|GS|UP)|TS|SH|FZ|FG|BR|HZ|FU|DU|SA|SQ|FC|VA)\w*\b", raw_text) else "no",
    }


def range_group(value: float, boundaries: tuple[float, ...], labels: tuple[str, ...]) -> str:
    for boundary, label in zip(boundaries, labels):
        if value <= boundary:
            return label
    return labels[-1]


def add_pre_1400_features(day: dict) -> None:
    """Attach only observations available no later than the 14:00 report."""
    hourly = day["hourly"]
    temperatures = {hour: hourly[f"{hour:02}:00"]["temp_c"] for hour in (10, 12, 13, 14)}
    at_12 = parse_metar(hourly["12:00"]["raw_text"])
    at_13 = parse_metar(hourly["13:00"]["raw_text"])
    at_14 = parse_metar(hourly["14:00"]["raw_text"])
    if temperatures[12] < temperatures[13] < temperatures[14]:
        temperature_shape = "strict_rise"
    elif temperatures[12] < temperatures[13] == temperatures[14]:
        temperature_shape = "rise_then_plateau"
    elif temperatures[12] == temperatures[13] < temperatures[14]:
        temperature_shape = "plateau_then_rise"
    elif temperatures[12] == temperatures[13] == temperatures[14]:
        temperature_shape = "three_hour_plateau"
    else:
        temperature_shape = "other"
    pressure_change = None
    if isinstance(at_12["pressure_hpa"], int) and isinstance(at_14["pressure_hpa"], int):
        pressure_change = at_14["pressure_hpa"] - at_12["pressure_hpa"]
    wind_speed = at_14["wind_speed_mps"]
    dewpoint_spread = at_14["dewpoint_spread_c"]
    spreads = [at_12["dewpoint_spread_c"], at_13["dewpoint_spread_c"], at_14["dewpoint_spread_c"]]
    if any(value is None for value in spreads):
        spread_trend = "missing"
    elif spreads[0] < spreads[1] < spreads[2]:
        spread_trend = "strictly_widening"
    elif spreads[0] <= spreads[1] <= spreads[2] and spreads[0] < spreads[2]:
        spread_trend = "nondecreasing_with_widening"
    elif spreads[0] == spreads[1] == spreads[2]:
        spread_trend = "flat"
    else:
        spread_trend = "other"
    day["features"] = {
        "12_to_13_trend": "rising" if temperatures[13] > temperatures[12] else "flat" if temperatures[13] == temperatures[12] else "falling",
        "13_to_14_trend": "rising" if temperatures[14] > temperatures[13] else "flat" if temperatures[14] == temperatures[13] else "falling",
        "12_to_14_shape": temperature_shape,
        "10_to_14_warming": range_group(temperatures[14] - temperatures[10], (0, 2, 4), ("at_or_below_0c", "plus_1_to_2c", "plus_3_to_4c", "plus_5c_or_more")),
        "14_is_max_so_far": "yes" if temperatures[14] >= max(hourly[f"{hour:02}:00"]["temp_c"] for hour in range(15)) else "no",
        "14_wind_sector": at_14["wind_sector"],
        "14_wind_speed": "missing" if wind_speed is None else range_group(wind_speed, (2, 5), ("up_to_2mps", "3_to_5mps", "6mps_or_more")),
        "14_cloud": at_14["cloud_group"],
        "14_present_weather": at_14["present_weather"],
        "14_dewpoint_spread": "missing" if dewpoint_spread is None else range_group(dewpoint_spread, (3, 8, 14), ("up_to_3c", "4_to_8c", "9_to_14c", "15c_or_more")),
        "12_to_14_dewpoint_spread_trend": spread_trend,
        "12_to_14_pressure": "missing" if pressure_change is None else range_group(pressure_change, (-1, 0, 1), ("falling_1hpa_or_more", "flat", "rising_1hpa", "rising_2hpa_or_more")),
    }


def load_complete_autumn_days(archive_path: Path) -> list[dict]:
    """Return local autumn days with every scheduled hourly temperature present."""
    grouped: dict = defaultdict(list)
    with gzip.open(archive_path, "rt", encoding="utf-8") as handle:
        for line_number, line in enumerate(handle, start=1):
            raw = json.loads(line)
            observed = datetime.fromisoformat(raw["observed_at_utc"].replace("Z", "+00:00")).astimezone(QINGDAO_ZONE)
            temperature = raw.get("temp_c")
            if not isinstance(temperature, (int, float)):
                continue
            grouped[observed.date()].append({
                "observed": observed,
                "temp_c": float(temperature),
                "raw_text": str(raw.get("raw_text") or ""),
                "source_line": line_number,
            })

    complete_days: list[dict] = []
    for local_day, rows in sorted(grouped.items()):
        if local_day.month not in {9, 10, 11}:
            continue
        scheduled: dict[str, list[dict]] = defaultdict(list)
        for row in rows:
            scheduled[row["observed"].strftime("%H:%M")].append(row)
        if not all(f"{hour:02}:00" in scheduled for hour in range(24)):
            continue
        # The source may retain both a routine report and a special at the same
        # timestamp.  Use its first retained row for an as-of-hour feature,
        # while daily-high detection continues to use every observation.
        hourly = {slot: sorted(slot_rows, key=lambda item: item["source_line"])[0] for slot, slot_rows in scheduled.items()}
        daily_high = max(row["temp_c"] for row in rows)
        first_daily_high = min(
            (row for row in rows if row["temp_c"] == daily_high),
            key=lambda item: item["observed"],
        )
        complete_days.append({
            "date": local_day.isoformat(),
            "hourly": hourly,
            "daily_high_c": daily_high,
            "first_daily_high_local": first_daily_high["observed"].strftime("%H:%M"),
            "target_first_daily_high_at_1500": first_daily_high["observed"].strftime("%H:%M") == "15:00",
        })
        add_pre_1400_features(complete_days[-1])
    return complete_days


def wilson_interval(successes: int, trials: int, z: float = 1.96) -> tuple[float, float]:
    """Return a two-sided Wilson interval for a binomial proportion."""
    if trials == 0:
        return (0.0, 0.0)
    proportion = successes / trials
    denominator = 1 + z * z / trials
    center = (proportion + z * z / (2 * trials)) / denominator
    margin = z * math.sqrt((proportion * (1 - proportion) + z * z / (4 * trials)) / trials) / denominator
    return (center - margin, center + margin)


def describe_conditions(conditions: tuple[tuple[str, str], ...]) -> str:
    if not conditions:
        return "全体秋日（基线）"
    return " 且 ".join(f"{FEATURE_LABELS[feature]}={value}" for feature, value in conditions)


def evaluate_rule(days: list[dict], conditions: tuple[tuple[str, str], ...], total_targets: int) -> dict:
    matched = [day for day in days if all(day["features"][feature] == value for feature, value in conditions)]
    hits = [day for day in matched if day["target_first_daily_high_at_1500"]]
    support = len(matched)
    precision = len(hits) / support if support else 0.0
    lower, upper = wilson_interval(len(hits), support)
    return {
        "rule": describe_conditions(conditions),
        "conditions": [{"feature": feature, "label": FEATURE_LABELS[feature], "value": value} for feature, value in conditions],
        "feature_count": len(conditions),
        "trigger_days": support,
        "target_hits": len(hits),
        "false_positives": support - len(hits),
        "recall": round(len(hits) / total_targets, 6) if total_targets else None,
        "precision": round(precision, 6),
        "precision_wilson_95": {"lower": round(lower, 6), "upper": round(upper, 6)},
        "matched_dates": [day["date"] for day in matched],
        "target_dates": [day["date"] for day in hits],
    }


def enumerate_rules(days: list[dict], minimum_trigger_days: int) -> list[dict]:
    """Enumerate all single features and cross-family pairs with adequate support."""
    total_targets = sum(day["target_first_daily_high_at_1500"] for day in days)
    values_by_feature = {
        feature: sorted({str(day["features"][feature]) for day in days})
        for feature in FEATURE_LABELS
    }
    candidates: set[tuple[tuple[str, str], ...]] = {()}
    for feature, values in values_by_feature.items():
        for value in values:
            candidates.add(((feature, value),))
    for first_feature, second_feature in combinations(FEATURE_LABELS, 2):
        for first_value in values_by_feature[first_feature]:
            for second_value in values_by_feature[second_feature]:
                candidates.add(((first_feature, first_value), (second_feature, second_value)))
    results = [evaluate_rule(days, conditions, total_targets) for conditions in candidates]
    results = [result for result in results if result["trigger_days"] >= minimum_trigger_days]
    return sorted(
        results,
        key=lambda result: (
            result["precision_wilson_95"]["lower"],
            result["precision"],
            result["recall"],
            -result["trigger_days"],
        ),
        reverse=True,
    )


def pareto_frontier(results: list[dict]) -> list[dict]:
    """Keep rules not beaten on both historical precision and target recall."""
    frontier: list[dict] = []
    for candidate in results:
        dominated = any(
            other is not candidate
            and other["precision"] >= candidate["precision"]
            and other["recall"] >= candidate["recall"]
            and (other["precision"] > candidate["precision"] or other["recall"] > candidate["recall"])
            for other in results
        )
        if not dominated:
            frontier.append(candidate)
    return sorted(frontier, key=lambda result: (result["recall"], result["precision"]), reverse=True)


def evaluate_intercept_policy(days: list[dict], name: str, rule: str, predicate) -> dict:
    """Describe an explicit pre-14:00 skip policy, including all skipped dates."""
    blocked = [day for day in days if predicate(day)]
    blocked_targets = [day for day in blocked if day["target_first_daily_high_at_1500"]]
    total_targets = sum(day["target_first_daily_high_at_1500"] for day in days)
    return {
        "name": name,
        "rule": rule,
        "blocked_days": len(blocked),
        "kept_days": len(days) - len(blocked),
        "blocked_target_days": len(blocked_targets),
        "kept_target_days": total_targets - len(blocked_targets),
        "blocked_dates": [day["date"] for day in blocked],
        "blocked_target_dates": [day["date"] for day in blocked_targets],
    }


def best_two_rule_full_coverage_selector(rules: list[dict], target_dates: list[str], population_days: int) -> dict | None:
    """Find the smallest union of two pre-14:00 rules covering every target day."""
    target_set = set(target_dates)
    candidates = [rule for rule in rules if rule["conditions"] and rule["target_hits"]]
    best: tuple[int, int, dict, dict] | None = None
    for first, second in combinations(candidates, 2):
        if set(first["target_dates"]).union(second["target_dates"]) != target_set:
            continue
        watched_dates = set(first["matched_dates"]).union(second["matched_dates"])
        score = (len(watched_dates), first["feature_count"] + second["feature_count"])
        if best is None or score < best[:2]:
            best = (*score, first, second)
    if best is None:
        return None
    watched_days, _, first, second = best
    return {
        "status": "full historical target coverage found with two rules",
        "logic": "At 14:00, keep the day if rule A OR rule B matches; otherwise skip the 15:00 watch.",
        "watched_days": watched_days,
        "skipped_days": population_days - watched_days,
        "target_hits": len(target_set),
        "target_misses": 0,
        "rules": [first, second],
    }


def percent(value: float | None) -> str:
    return "--" if value is None else f"{value * 100:.1f}%"


def render_markdown(study: dict) -> str:
    baseline = next(rule for rule in study["rules_ranked_by_precision_stability"] if not rule["conditions"])
    lines = [
        "# 青岛秋季 15:00 首次日高：14:00 前规则矩阵",
        "",
        "## 口径",
        "",
        f"- 数据：本地 ZSQD METAR 档案；青岛当地时区 `Asia/Shanghai`；完整秋日 {study['population_days']} 个。",
        "- 目标：当日最终观测日高第一次出现在当地 15:00。日高使用当天所有归档报文判定；规则特征严格截在 14:00 及以前。",
        f"- 基线：{baseline['target_hits']}/{baseline['trigger_days']}，历史精确率 {percent(baseline['precision'])}。",
        "- 搜索范围：单特征及不同特征族的两两组合；每条至少触发 " + str(study["rule_search"]["minimum_trigger_days"]) + " 天。不存在训练/样本外划分；结果是全样本描述，不能视为预测或交易验证。",
        "",
        "## 精确率稳定性排名前 15",
        "",
        "排序先看精确率的 Wilson 95% 区间下界，以避免只按少量命中排序。",
        "",
        "| 规则 | 触发日 | 命中 15:00 首次日高 | 精确率 | 召回率 | 精确率 95% 区间 |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
    ]
    for rule in study["rules_ranked_by_precision_stability"][:15]:
        interval = rule["precision_wilson_95"]
        lines.append(f"| {rule['rule']} | {rule['trigger_days']} | {rule['target_hits']} | {percent(rule['precision'])} | {percent(rule['recall'])} | {percent(interval['lower'])}–{percent(interval['upper'])} |")
    lines.extend([
        "",
        "## 精确率—召回率帕累托前沿",
        "",
        "表中的任一规则都不能被另一条规则同时以更高（或相等）精确率和更高（或相等）召回率严格取代。",
        "",
        "| 规则 | 触发日 | 命中 | 精确率 | 召回率 |",
        "| --- | ---: | ---: | ---: | ---: |",
    ])
    for rule in study["precision_recall_pareto_frontier"]:
        lines.append(f"| {rule['rule']} | {rule['trigger_days']} | {rule['target_hits']} | {percent(rule['precision'])} | {percent(rule['recall'])} |")
    lines.extend([
        "",
        "## 明确的 14:00 拦截方案",
        "",
        "这些是反向的跳过条件：命中条件即跳过当天的“15:00 首次日高”观察。它们同样是全样本历史描述。",
        "",
        "| 方案 | 拦截规则 | 跳过日 | 保留日 | 被拦目标日 | 保留目标日 |",
        "| --- | --- | ---: | ---: | ---: | ---: |",
    ])
    for policy in study["intercept_policies"]:
        lines.append(f"| {policy['name']} | {policy['rule']} | {policy['blocked_days']} | {policy['kept_days']} | {policy['blocked_target_days']} | {policy['kept_target_days']} |")
    selector = study.get("best_two_rule_full_coverage_selector")
    if selector:
        lines.extend([
            "",
            "## 两规则全覆盖候选筛选器",
            "",
            "14:00 时命中规则 A 或规则 B 就继续观察 15:00；两者都不命中则跳过。此处按所有两规则组合中最少的历史观察日选择。",
            "",
            f"- 继续观察：{selector['watched_days']} 天；跳过：{selector['skipped_days']} 天。",
            f"- 历史目标覆盖：{selector['target_hits']}/{study['target_days']}；遗漏：{selector['target_misses']}。",
            f"- 规则 A：{selector['rules'][0]['rule']}。",
            f"- 规则 B：{selector['rules'][1]['rule']}。",
        ])
    dates = ", ".join(study["target_dates"])
    lines.extend([
        "",
        "## 22 个目标日",
        "",
        dates,
        "",
        "## 限制",
        "",
        "- 温度为 METAR 的整点、通常整摄氏度读数；短时升温及海陆风转换可能被小时采样掩盖。",
        "- 22 个目标日不足以支持复杂模型或三层以上的规则挖掘；所有候选及逐日触发清单保存在同名 JSON，便于复核而非挑选单条漂亮结果。",
        "- 本研究不含市场价格、订单簿、成交、费用或任何可执行收益计算。",
    ])
    return "\n".join(lines) + "\n"


def build_population_audit(days: list[dict], archive_path: Path) -> dict:
    targets = [day for day in days if day["target_first_daily_high_at_1500"]]
    return {
        "study": "Qingdao autumn 15:00 first-daily-high rule matrix",
        "status": "full-sample descriptive rule enumeration; not a forecasting or trading validation",
        "source": {"archive": str(archive_path.resolve()), "timezone": "Asia/Shanghai"},
        "definitions": {
            "population": "Complete local September-November days with a usable temperature at every scheduled local whole-hour report.",
            "target": "The final observed daily high, using all local-day archived reports, first occurred at 15:00 local time.",
        },
        "population_days": len(days),
        "target_days": len(targets),
        "target_dates": [day["date"] for day in targets],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=DEFAULT_ARCHIVE)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--markdown-output", type=Path, help="Optional readable Markdown report; defaults to --output with a .md suffix.")
    parser.add_argument("--minimum-trigger-days", type=int, default=10, help="Exclude rules that trigger on fewer days (default: 10).")
    args = parser.parse_args()
    if args.minimum_trigger_days < 1:
        parser.error("--minimum-trigger-days must be positive")
    days = load_complete_autumn_days(args.archive)
    audit = build_population_audit(days, args.archive)
    rules = enumerate_rules(days, args.minimum_trigger_days)
    audit["rule_search"] = {
        "feature_cutoff": "Every feature uses archived observations at or before local 14:00 only.",
        "candidate_family": "Each listed rule is either one feature value or a pair of values from two different feature families; no three-way combinations were searched.",
        "minimum_trigger_days": args.minimum_trigger_days,
        "rules_retained": len(rules),
        "ranking": "Descending 95% Wilson lower bound of historical precision, then precision, recall, and fewer trigger days.",
    }
    audit["rules_ranked_by_precision_stability"] = rules
    audit["precision_recall_pareto_frontier"] = pareto_frontier(rules)
    audit["best_two_rule_full_coverage_selector"] = best_two_rule_full_coverage_selector(rules, audit["target_dates"], audit["population_days"])
    audit["intercept_policies"] = [
        evaluate_intercept_policy(
            days,
            "推荐：保守拦截",
            "14 点风速 ≥6 m/s，或 14 点温度低于当天截至当时最高温。",
            lambda day: day["features"]["14_wind_speed"] == "6mps_or_more" or day["features"]["14_is_max_so_far"] == "no",
        ),
        evaluate_intercept_policy(
            days,
            "可选：激进拦截",
            "保守拦截，或 12<13<14 连续升温。",
            lambda day: (
                day["features"]["14_wind_speed"] == "6mps_or_more"
                or day["features"]["14_is_max_so_far"] == "no"
                or day["features"]["12_to_14_shape"] == "strict_rise"
            ),
        ),
    ]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(audit, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    markdown_output = args.markdown_output or args.output.with_suffix(".md")
    markdown_output.parent.mkdir(parents=True, exist_ok=True)
    markdown_output.write_text(render_markdown(audit), encoding="utf-8")
    print(json.dumps({"output": str(args.output), "markdown_output": str(markdown_output), "population_days": audit["population_days"], "target_days": audit["target_days"], "rules_retained": len(rules)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
