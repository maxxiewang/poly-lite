"""Statistical comparisons for causal model-agreement weather regimes."""

from __future__ import annotations

import argparse
import json
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd

from .model_agreement_audit import WEATHER_REGIME_COLUMNS, wilson_interval
from .model_agreement_batch_audit import CITY_NAMES_CN


REGIME_NAMES_CN = {
    "observed_precipitation_6h": "过去6小时实况降水",
    "observed_thunderstorm_24h": "过去24小时实况雷暴",
    "fog_mist_haze_6h": "过去6小时雾霾",
    "snow_6h": "过去6小时降雪",
    "humid_80pct": "决策时湿度≥80%",
    "low_cloud_2000ft": "决策时云底≤2000英尺",
    "low_visibility_5000m": "决策时能见度≤5000米",
    "windy_6mps": "决策时风速≥6m/s",
    "gusty_10mps": "决策时阵风≥10m/s",
    "falling_pressure_2hpa_6h": "过去6小时气压下降≥2hPa",
    "taf_precipitation": "TAF预报降水",
    "taf_thunderstorm": "TAF预报雷暴",
    "taf_fog_mist_haze": "TAF预报雾霾",
    "taf_amended_or_corrected": "TAF修正或更正",
    "complex_weather": "任一复杂天气条件",
    "clear_dry": "晴朗干燥",
}


ORDER_FILTERS = {
    "observed_precipitation_6h": "过去6小时实况降水",
    "observed_thunderstorm_24h": "截至决策时过去24小时实况雷暴",
    "taf_precipitation": "TAF预报降水",
    "taf_thunderstorm": "TAF预报雷暴",
    "humid_80pct": "决策时湿度≥80%",
}


def fisher_exact_two_sided(a: int, b: int, c: int, d: int) -> float:
    """Dependency-free two-sided Fisher exact p-value for a 2x2 table."""

    if min(a, b, c, d) < 0:
        raise ValueError("contingency counts must be non-negative")
    row_one = a + b
    row_two = c + d
    column_one = a + c
    total = row_one + row_two
    if total == 0:
        return 1.0

    def probability(value: int) -> float:
        return math.exp(
            math.lgamma(column_one + 1)
            - math.lgamma(value + 1)
            - math.lgamma(column_one - value + 1)
            + math.lgamma(total - column_one + 1)
            - math.lgamma(row_one - value + 1)
            - math.lgamma(total - column_one - row_one + value + 1)
            - (
                math.lgamma(total + 1)
                - math.lgamma(row_one + 1)
                - math.lgamma(total - row_one + 1)
            )
        )

    minimum = max(0, row_one - (total - column_one))
    maximum = min(row_one, column_one)
    observed = probability(a)
    tolerance = observed * 1e-12 + 1e-15
    return min(
        1.0,
        sum(
            probability(value)
            for value in range(minimum, maximum + 1)
            if probability(value) <= observed + tolerance
        ),
    )


def benjamini_hochberg(p_values: list[float]) -> list[float]:
    """Adjust p-values while controlling false discovery rate."""

    count = len(p_values)
    if count == 0:
        return []
    order = sorted(range(count), key=lambda index: p_values[index])
    adjusted = [1.0] * count
    running = 1.0
    for rank_index in range(count - 1, -1, -1):
        original_index = order[rank_index]
        rank = rank_index + 1
        running = min(running, p_values[original_index] * count / rank)
        adjusted[original_index] = min(1.0, running)
    return adjusted


def compare_station_regimes(
    station: str,
    signals: pd.DataFrame,
    minimum_group_size: int = 30,
) -> pd.DataFrame:
    """Compare condition-present and condition-absent hit rates."""

    rows: list[dict[str, Any]] = []
    for regime in WEATHER_REGIME_COLUMNS:
        if regime not in signals.columns:
            raise ValueError(f"regime column missing: {regime}")
        present = signals.loc[signals[regime].fillna(False).astype(bool)]
        absent = signals.loc[~signals[regime].fillna(False).astype(bool)]
        present_n = len(present)
        absent_n = len(absent)
        present_hits = int(present["market_hit"].sum())
        absent_hits = int(absent["market_hit"].sum())
        eligible = present_n >= minimum_group_size and absent_n >= minimum_group_size
        p_value = (
            fisher_exact_two_sided(
                present_hits,
                present_n - present_hits,
                absent_hits,
                absent_n - absent_hits,
            )
            if eligible
            else None
        )
        present_rate = present_hits / present_n if present_n else None
        absent_rate = absent_hits / absent_n if absent_n else None
        present_lower, present_upper = wilson_interval(present_hits, present_n)
        rows.append(
            {
                "city_name_cn": CITY_NAMES_CN.get(station, station),
                "station": station,
                "regime": regime,
                "regime_name_cn": REGIME_NAMES_CN[regime],
                "condition_signals": present_n,
                "condition_sample_ratio": (
                    present_n / (present_n + absent_n)
                    if present_n + absent_n
                    else None
                ),
                "condition_hits": present_hits,
                "condition_hit_ratio": present_rate,
                "condition_wilson_95_lower": present_lower,
                "condition_wilson_95_upper": present_upper,
                "control_signals": absent_n,
                "control_hits": absent_hits,
                "control_hit_ratio": absent_rate,
                "hit_ratio_difference": (
                    present_rate - absent_rate
                    if present_rate is not None and absent_rate is not None
                    else None
                ),
                "minimum_group_size": minimum_group_size,
                "eligible_for_test": eligible,
                "fisher_p_value": p_value,
            }
        )
    return pd.DataFrame(rows)


def classify_result(row: pd.Series) -> str:
    if not bool(row["eligible_for_test"]):
        return "证据不足"
    difference = float(row["hit_ratio_difference"])
    adjusted = float(row["bh_adjusted_p_value"])
    if adjusted <= 0.05 and difference <= -0.05:
        return "候选排除"
    if difference <= -0.05 and (
        adjusted <= 0.10 or float(row["fisher_p_value"]) <= 0.05
    ):
        return "重点观察"
    if difference <= -0.05:
        return "观察"
    return "未发现负面证据"


def compare_stations(audit_root: Path) -> pd.DataFrame:
    """Compare each station's first-signal hit rate with all other stations."""

    station_frames: dict[str, pd.DataFrame] = {}
    for station_dir in sorted(path for path in audit_root.iterdir() if path.is_dir()):
        path = station_dir / "first_tradable_signals_weather.csv"
        if path.is_file():
            station_frames[station_dir.name.upper()] = pd.read_csv(path)
    rows: list[dict[str, Any]] = []
    for station, frame in station_frames.items():
        others = pd.concat(
            [value for key, value in station_frames.items() if key != station],
            ignore_index=True,
        )
        signals = len(frame)
        hits = int(frame["market_hit"].sum())
        other_signals = len(others)
        other_hits = int(others["market_hit"].sum())
        rate = hits / signals
        other_rate = other_hits / other_signals
        lower, upper = wilson_interval(hits, signals)
        rows.append(
            {
                "city_name_cn": CITY_NAMES_CN.get(station, station),
                "station": station,
                "signals": signals,
                "hits": hits,
                "hit_ratio": rate,
                "wilson_95_lower": lower,
                "wilson_95_upper": upper,
                "other_station_signals": other_signals,
                "other_station_hits": other_hits,
                "other_station_hit_ratio": other_rate,
                "hit_ratio_difference": rate - other_rate,
                "fisher_p_value": fisher_exact_two_sided(
                    hits,
                    signals - hits,
                    other_hits,
                    other_signals - other_hits,
                ),
            }
        )
    result = pd.DataFrame(rows)
    result["bh_adjusted_p_value"] = benjamini_hochberg(
        result["fisher_p_value"].astype(float).tolist()
    )
    result["classification"] = result.apply(classify_station, axis=1)
    return result.sort_values("hit_ratio")


def simulate_order_filters(
    station: str,
    signals: pd.DataFrame,
) -> pd.DataFrame:
    """Simulate hard-veto filters on the first signal of each station-day."""

    baseline_signals = len(signals)
    baseline_hits = int(signals["market_hit"].sum())
    baseline_rate = baseline_hits / baseline_signals
    masks = {
        name: signals[name].fillna(False).astype(bool)
        for name in ORDER_FILTERS
    }
    masks["metar_precip_or_thunder"] = (
        masks["observed_precipitation_6h"]
        | masks["observed_thunderstorm_24h"]
    )
    masks["any_of_five"] = pd.concat(masks, axis=1).any(axis=1)
    labels = {
        **ORDER_FILTERS,
        "metar_precip_or_thunder": "METAR降水或雷暴",
        "any_of_five": "五项任一条件",
    }
    rows: list[dict[str, Any]] = []
    for filter_name, rejected in masks.items():
        kept = signals.loc[~rejected]
        removed = signals.loc[rejected]
        kept_signals = len(kept)
        kept_hits = int(kept["market_hit"].sum())
        kept_rate = kept_hits / kept_signals if kept_signals else None
        removed_hits = int(removed["market_hit"].sum())
        removed_misses = len(removed) - removed_hits
        rows.append(
            {
                "city_name_cn": CITY_NAMES_CN.get(station, station),
                "station": station,
                "filter": filter_name,
                "filter_name_cn": labels[filter_name],
                "baseline_signals": baseline_signals,
                "baseline_hits": baseline_hits,
                "baseline_hit_ratio": baseline_rate,
                "removed_signals": int(len(removed)),
                "removed_signal_ratio": len(removed) / baseline_signals,
                "removed_hits": removed_hits,
                "removed_misses": removed_misses,
                "filtered_signals": kept_signals,
                "filtered_hits": kept_hits,
                "filtered_hit_ratio": kept_rate,
                "hit_ratio_change": (
                    kept_rate - baseline_rate if kept_rate is not None else None
                ),
            }
        )
    return pd.DataFrame(rows)


def analyze_order_filters(audit_root: Path, output_root: Path) -> pd.DataFrame:
    """Run the five requested order filters independently for every city."""

    frames = []
    for station_dir in sorted(path for path in audit_root.iterdir() if path.is_dir()):
        path = station_dir / "first_tradable_signals_weather.csv"
        if path.is_file():
            frames.append(
                simulate_order_filters(
                    station_dir.name.upper(), pd.read_csv(path)
                )
            )
    if not frames:
        raise FileNotFoundError(f"no station weather audit files: {audit_root}")
    result = pd.concat(frames, ignore_index=True)
    result.to_csv(output_root / "order_filter_simulation.csv", index=False)
    combined = result.loc[result["filter"].eq("any_of_five")].sort_values(
        "hit_ratio_change", ascending=False
    )
    combined.to_csv(output_root / "order_filter_combined_by_city.csv", index=False)
    (output_root / "order_filter_simulation.md").write_text(
        render_order_filter_markdown(result), encoding="utf-8"
    )
    return result


def metar_window_filter_rows(
    station: str,
    signals: pd.DataFrame,
    hourly: pd.DataFrame,
) -> pd.DataFrame:
    """Compare current/3h/6h METAR precipitation and thunder filters."""

    grid = hourly.copy()
    grid["local_date"] = grid["local_date"].astype(str)
    for column in ("has_precipitation", "has_thunderstorm"):
        values = pd.to_numeric(grid[column], errors="coerce").fillna(0)
        for hours in (1, 3, 6):
            grid[f"{column}_{hours}h"] = (
                values.rolling(hours, min_periods=1).max().gt(0)
            )
    columns = ["local_date", "local_hour"] + [
        f"{weather}_{hours}h"
        for weather in ("has_precipitation", "has_thunderstorm")
        for hours in (1, 3, 6)
    ]
    signal_keys = signals[["local_date", "decision_hour"]].rename(
        columns={"decision_hour": "local_hour"}
    )
    relevant_grid = grid[columns].merge(
        signal_keys.drop_duplicates(),
        on=["local_date", "local_hour"],
        how="inner",
    )
    duplicate_keys = relevant_grid.duplicated(
        ["local_date", "local_hour"], keep=False
    )
    if duplicate_keys.any():
        examples = relevant_grid.loc[
            duplicate_keys, ["local_date", "local_hour"]
        ].drop_duplicates().head(3)
        raise ValueError(
            f"ambiguous repeated local hour for signal: {station} "
            f"{examples.to_dict(orient='records')}"
        )
    joined = signals.merge(
        relevant_grid,
        left_on=["local_date", "decision_hour"],
        right_on=["local_date", "local_hour"],
        how="left",
        validate="one_to_one",
    )
    if joined[columns[2:]].isna().any().any():
        raise ValueError(f"missing METAR window flags: {station}")

    baseline_n = len(joined)
    baseline_hits = int(joined["market_hit"].sum())
    baseline_rate = baseline_hits / baseline_n
    rows = []
    for hours in (1, 3, 6):
        precip = joined[f"has_precipitation_{hours}h"].astype(bool)
        thunder = joined[f"has_thunderstorm_{hours}h"].astype(bool)
        for kind, mask in (
            ("precipitation", precip),
            ("thunderstorm", thunder),
            ("precip_or_thunder", precip | thunder),
        ):
            removed = joined.loc[mask]
            kept = joined.loc[~mask]
            kept_hits = int(kept["market_hit"].sum())
            rows.append(
                {
                    "city_name_cn": CITY_NAMES_CN.get(station, station),
                    "station": station,
                    "window_hours": hours,
                    "weather_kind": kind,
                    "baseline_signals": baseline_n,
                    "baseline_hits": baseline_hits,
                    "baseline_hit_ratio": baseline_rate,
                    "removed_signals": int(len(removed)),
                    "removed_signal_ratio": len(removed) / baseline_n,
                    "removed_hits": int(removed["market_hit"].sum()),
                    "removed_misses": int((~removed["market_hit"].astype(bool)).sum()),
                    "filtered_signals": int(len(kept)),
                    "filtered_hits": kept_hits,
                    "filtered_hit_ratio": kept_hits / len(kept) if len(kept) else None,
                    "hit_ratio_change": (
                        kept_hits / len(kept) - baseline_rate if len(kept) else None
                    ),
                }
            )
    return pd.DataFrame(rows)


def analyze_metar_windows(
    audit_root: Path,
    project_root: Path,
    output_root: Path,
) -> pd.DataFrame:
    """Run short-window METAR-only weather filter sensitivity analysis."""

    frames = []
    for station_dir in sorted(path for path in audit_root.iterdir() if path.is_dir()):
        station = station_dir.name.upper()
        signals_path = station_dir / "first_tradable_signals_weather.csv"
        processed = project_root / "data" / "stations" / station.lower() / "processed"
        hourly_paths = sorted(processed.glob(f"{station.lower()}_hourly_training_*.csv"))
        if signals_path.is_file() and len(hourly_paths) == 1:
            frames.append(
                metar_window_filter_rows(
                    station,
                    pd.read_csv(signals_path, dtype={"local_date": str}),
                    pd.read_csv(hourly_paths[0], low_memory=False),
                )
            )
    if not frames:
        raise FileNotFoundError("no station inputs for METAR window analysis")
    result = pd.concat(frames, ignore_index=True)
    result.to_csv(output_root / "metar_weather_window_simulation.csv", index=False)
    return result


def render_order_filter_markdown(result: pd.DataFrame) -> str:
    combined = result.loc[result["filter"].eq("any_of_five")].sort_values(
        "hit_ratio_change", ascending=False
    )
    lines = [
        "# 五项天气下单过滤模拟",
        "",
        "口径：2025冻结回测中，每个机场日第一次一致整度信号。如果首次信号触发过滤条件，则当天该笔不下单。",
        "",
        "五项条件：过去6小时实况降水、截至决策时过去24小时实况雷暴、TAF预报降水、TAF预报雷暴、决策时湿度≥80%。",
        "",
        "| 城市 | 机场 | 原信号 | 原命中率 | 过滤信号 | 减少比例 | 移除正确/错误 | 剩余信号 | 新命中率 | 变化 |",
        "|:---:|:---:|---:|---:|---:|---:|:---:|---:|---:|---:|",
    ]
    for row in combined.itertuples(index=False):
        lines.append(
            f"| {row.city_name_cn} | {row.station} | {row.baseline_signals} | "
            f"{row.baseline_hit_ratio:.2%} | {row.removed_signals} | "
            f"{row.removed_signal_ratio:.2%} | {row.removed_hits}/{row.removed_misses} | "
            f"{row.filtered_signals} | {row.filtered_hit_ratio:.2%} | "
            f"{row.hit_ratio_change:+.2%} |"
        )
    lines.extend(
        [
            "",
            "说明：这是首次信号硬过滤，不模拟当天稍后条件消失后的重新入场；也不包含盘口价格和真实成交率。",
            "",
        ]
    )
    return "\n".join(lines)


def classify_station(row: pd.Series) -> str:
    difference = float(row["hit_ratio_difference"])
    adjusted = float(row["bh_adjusted_p_value"])
    if adjusted <= 0.05 and difference <= -0.05:
        return "候选禁用城市"
    if difference <= -0.05 and (
        adjusted <= 0.10 or float(row["fisher_p_value"]) <= 0.05
    ):
        return "重点观察城市"
    if difference <= -0.05:
        return "观察城市"
    return "未发现整体负面证据"


def analyze_all(
    audit_root: Path,
    output_root: Path,
    minimum_group_size: int = 30,
    project_root: Path | None = None,
) -> dict[str, Any]:
    frames = []
    for station_dir in sorted(path for path in audit_root.iterdir() if path.is_dir()):
        weather_path = station_dir / "first_tradable_signals_weather.csv"
        if not weather_path.is_file():
            continue
        station = station_dir.name.upper()
        frames.append(
            compare_station_regimes(
                station, pd.read_csv(weather_path), minimum_group_size
            )
        )
    if not frames:
        raise FileNotFoundError(f"no station weather audit files: {audit_root}")
    comparisons = pd.concat(frames, ignore_index=True)
    eligible_indices = comparisons.index[comparisons["eligible_for_test"]].tolist()
    adjusted = benjamini_hochberg(
        [float(comparisons.at[index, "fisher_p_value"]) for index in eligible_indices]
    )
    comparisons["bh_adjusted_p_value"] = float("nan")
    for index, value in zip(eligible_indices, adjusted):
        comparisons.at[index, "bh_adjusted_p_value"] = value
    comparisons["classification"] = comparisons.apply(classify_result, axis=1)
    output_root.mkdir(parents=True, exist_ok=True)
    comparisons.to_csv(output_root / "weather_condition_tests.csv", index=False)

    actionable = comparisons.loc[
        comparisons["classification"].isin(["候选排除", "重点观察", "观察"])
    ].sort_values(["classification", "hit_ratio_difference"])
    actionable.to_csv(output_root / "weather_risk_candidates.csv", index=False)
    station_tests = compare_stations(audit_root)
    station_tests.to_csv(output_root / "station_performance_tests.csv", index=False)
    analyze_order_filters(audit_root, output_root)
    if project_root is not None:
        analyze_metar_windows(audit_root, project_root, output_root)
    report = {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "station_count": int(comparisons["station"].nunique()),
        "comparison_count": int(len(comparisons)),
        "eligible_comparison_count": int(comparisons["eligible_for_test"].sum()),
        "minimum_group_size": minimum_group_size,
        "multiple_testing": "Benjamini-Hochberg across all eligible station-condition comparisons",
        "classification_counts": comparisons["classification"].value_counts().to_dict(),
        "candidate_exclusions": actionable.loc[
            actionable["classification"].eq("候选排除")
        ].to_dict(orient="records"),
        "important_observations": actionable.loc[
            actionable["classification"].eq("重点观察")
        ].to_dict(orient="records"),
        "station_classification_counts": station_tests[
            "classification"
        ].value_counts().to_dict(),
        "candidate_disabled_stations": station_tests.loc[
            station_tests["classification"].eq("候选禁用城市")
        ].to_dict(orient="records"),
        "important_station_observations": station_tests.loc[
            station_tests["classification"].eq("重点观察城市")
        ].to_dict(orient="records"),
    }
    (output_root / "weather_statistics.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    (output_root / "weather_statistics.md").write_text(
        render_markdown(report, actionable, station_tests), encoding="utf-8"
    )
    return report


def render_markdown(
    report: dict[str, Any],
    actionable: pd.DataFrame,
    station_tests: pd.DataFrame,
) -> str:
    lines = [
        "# 模型一致策略天气条件统计检验",
        "",
        f"- 机场：{report['station_count']}",
        f"- 比较总数：{report['comparison_count']}",
        f"- 达到双组最少{report['minimum_group_size']}条的正式检验：{report['eligible_comparison_count']}",
        "- 检验：双侧Fisher精确检验；对全部合格比较统一进行Benjamini–Hochberg校正。",
        "- 候选排除：校正后 p≤0.05，且条件组命中率至少下降5个百分点。",
        "",
        "## 城市整体比较",
        "",
        "每个城市与其余19城合并样本比较，并对20次检验进行BH校正。",
        "",
        "| 城市 | 机场 | 样本 | 命中率 | 其余城市 | 差值 | 原始p | BH校正p | 结论 |",
        "|:---:|:---:|---:|---:|---:|---:|---:|---:|:---:|",
    ]
    for row in station_tests.itertuples(index=False):
        lines.append(
            f"| {row.city_name_cn} | {row.station} | {row.signals} | "
            f"{row.hit_ratio:.2%} | {row.other_station_hit_ratio:.2%} | "
            f"{row.hit_ratio_difference:+.2%} | {row.fisher_p_value:.4f} | "
            f"{row.bh_adjusted_p_value:.4f} | {row.classification} |"
        )
    lines.extend(
        [
            "",
            "## 天气条件比较",
            "",
            "| 城市 | 机场 | 条件 | 条件样本 | 样本占比 | 条件命中率 | 无条件命中率 | 差值 | 原始p | BH校正p | 结论 |",
        "|:---:|:---:|:---|---:|---:|---:|---:|---:|---:|---:|:---:|",
        ]
    )
    for row in actionable.itertuples(index=False):
        adjusted = "--" if pd.isna(row.bh_adjusted_p_value) else f"{row.bh_adjusted_p_value:.4f}"
        original = "--" if pd.isna(row.fisher_p_value) else f"{row.fisher_p_value:.4f}"
        lines.append(
            f"| {row.city_name_cn} | {row.station} | {row.regime_name_cn} | "
            f"{row.condition_signals} | {row.condition_sample_ratio:.2%} | "
            f"{row.condition_hit_ratio:.2%} | "
            f"{row.control_hit_ratio:.2%} | {row.hit_ratio_difference:+.2%} | "
            f"{original} | {adjusted} | {row.classification} |"
        )
    lines.extend(
        [
            "",
            "2025数据用于发现候选过滤条件；候选规则仍需2026或未来滚动样本确认后才能投产。",
            "",
        ]
    )
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--audit-root", type=Path, required=True)
    parser.add_argument("--output-root", type=Path, required=True)
    parser.add_argument("--minimum-group-size", type=int, default=30)
    parser.add_argument("--project-root", type=Path)
    args = parser.parse_args()
    report = analyze_all(
        args.audit_root.resolve(),
        args.output_root.resolve(),
        args.minimum_group_size,
        args.project_root.resolve() if args.project_root else None,
    )
    print(json.dumps(report["classification_counts"], ensure_ascii=False))


if __name__ == "__main__":
    main()
