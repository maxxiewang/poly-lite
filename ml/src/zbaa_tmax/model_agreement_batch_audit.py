"""Batch orchestration for frozen model-agreement strategy audits."""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd

from .model_agreement_audit import (
    WEATHER_REGIME_COLUMNS,
    attach_weather_to_signals,
    first_tradable_signals,
    regime_hit_summary,
    replay_station_files,
    summarize_replay,
    wilson_interval,
)


CITY_NAMES_CN = {
    "FACT": "开普敦",
    "LEMD": "马德里",
    "LLBG": "特拉维夫",
    "MMMX": "墨西哥城",
    "RKPK": "釜山",
    "RKSI": "首尔",
    "RPLL": "马尼拉",
    "SAEZ": "布宜诺斯艾利斯",
    "SBGR": "圣保罗",
    "UUWW": "莫斯科",
    "ZBAA": "北京",
    "ZGGG": "广州",
    "ZGSZ": "深圳",
    "ZHCC": "郑州",
    "ZHHH": "武汉",
    "ZSJN": "济南",
    "ZSPD": "上海",
    "ZSQD": "青岛",
    "ZUCK": "重庆",
    "ZUUU": "成都",
}


def latest_deployment(station_root: Path) -> Path:
    """Return the sole/current deployment bundle for a station."""

    bundles = sorted(
        path.parent
        for path in station_root.glob("deployment/*/manifest.json")
    )
    if not bundles:
        raise FileNotFoundError(f"deployment manifest missing: {station_root}")
    if len(bundles) == 1:
        return bundles[0]
    return max(bundles, key=lambda path: path.stat().st_mtime_ns)


def experiment_candidates(station_root: Path, bundle_name: str) -> list[Path]:
    """Order experiment directories by their relationship to the bundle."""

    station = station_root.name.lower()
    stripped = (
        bundle_name[len(station) + 1 :]
        if bundle_name.startswith(f"{station}_")
        else bundle_name
    )
    experiments = [
        path for path in (station_root / "experiments").glob("*") if path.is_dir()
    ]
    return sorted(
        experiments,
        key=lambda path: (
            0
            if path.name == bundle_name
            else 1
            if path.name == stripped
            else 2,
            path.name,
        ),
    )


def prediction_path(
    station_root: Path,
    bundle_name: str,
    station: str,
    hour: int,
) -> Path:
    """Resolve an hour-specific frozen prediction CSV without stale paths."""

    prefix = station.lower()
    names = [f"{prefix}_taf_three_way_predictions_{hour:02d}h_v1.csv"]
    if hour == 12:
        names.append(f"{prefix}_taf_three_way_predictions_v1.csv")
    for experiment in experiment_candidates(station_root, bundle_name):
        for name in names:
            path = experiment / "reports" / name
            if path.is_file():
                return path
    raise FileNotFoundError(
        f"frozen prediction missing: station={station} hour={hour}"
    )


def station_inputs(
    project_root: Path,
    station: str,
    open_start_hour: int,
    open_end_hour: int,
) -> dict[str, Any]:
    """Discover all frozen inputs needed for one production station."""

    code = station.lower()
    station_root = project_root / "artifacts" / "stations" / code
    bundle = latest_deployment(station_root)
    manifest = json.loads((bundle / "manifest.json").read_text(encoding="utf-8"))
    if str(manifest.get("station", "")).upper() != station.upper():
        raise ValueError(f"deployment station mismatch: {bundle}")
    hours = [
        int(hour)
        for hour in manifest["decision_hours_local"]
        if open_start_hour <= int(hour) < open_end_hour
    ]
    if not hours:
        raise ValueError(f"no decision hours inside trading window: {station}")
    prediction_files = {
        hour: prediction_path(station_root, bundle.name, station, hour)
        for hour in hours
    }
    processed = project_root / "data" / "stations" / code / "processed"
    hourly_candidates = sorted(processed.glob(f"{code}_hourly_training_*.csv"))
    if len(hourly_candidates) != 1:
        raise ValueError(
            f"expected one hourly training CSV for {station}, "
            f"found {len(hourly_candidates)}"
        )
    taf_files = {}
    for hour in hours:
        candidates = sorted(processed.glob(f"{code}_taf_{hour}h_daily_*.csv"))
        if len(candidates) != 1:
            raise ValueError(
                f"expected one TAF CSV for {station} hour {hour}, "
                f"found {len(candidates)}"
            )
        taf_files[hour] = candidates[0]
    return {
        "station": station.upper(),
        "bundle": bundle,
        "manifest": manifest,
        "hours": hours,
        "prediction_files": prediction_files,
        "hourly_file": hourly_candidates[0],
        "taf_files": taf_files,
    }


def audit_station(
    project_root: Path,
    station: str,
    output_root: Path,
    market_unit: str = "C",
    open_start_hour: int = 9,
    open_end_hour: int = 19,
) -> dict[str, Any]:
    """Run and persist one station's frozen strategy/weather audit."""

    inputs = station_inputs(
        project_root, station, open_start_hour, open_end_hour
    )
    events = replay_station_files(
        inputs["prediction_files"],
        station=station,
        market_unit=market_unit,  # type: ignore[arg-type]
        open_start_hour=open_start_hour,
        open_end_hour=open_end_hour,
    )
    first = first_tradable_signals(events)
    hourly = pd.read_csv(inputs["hourly_file"], low_memory=False)
    weather = attach_weather_to_signals(first, hourly, inputs["taf_files"])
    regimes = regime_hit_summary(weather)
    if len(weather) != weather["local_date"].nunique():
        raise ValueError(f"duplicate first station-day signals: {station}")
    if weather[WEATHER_REGIME_COLUMNS].isna().any().any():
        raise ValueError(f"weather regime contains missing values: {station}")

    station_output = output_root / station.lower()
    station_output.mkdir(parents=True, exist_ok=True)
    events.to_csv(station_output / "signal_events.csv", index=False)
    first.to_csv(station_output / "first_tradable_signals.csv", index=False)
    weather.to_csv(
        station_output / "first_tradable_signals_weather.csv", index=False
    )
    regimes.to_csv(station_output / "weather_regime_summary.csv", index=False)

    replay = summarize_replay(events)
    first_metrics = replay["first_tradable_signal_per_station_day"]
    hits = int(first_metrics["market_hits"])
    total = int(first_metrics["signals"])
    lower, upper = wilson_interval(hits, total)
    summary: dict[str, Any] = {
        "station": station.upper(),
        "city_name_cn": CITY_NAMES_CN.get(station.upper(), station.upper()),
        "bundle": inputs["bundle"].name,
        "frozen_test": inputs["manifest"]["splits"]["frozen_test_only"],
        "audited_hours": inputs["hours"],
        "market_unit": market_unit,
        **first_metrics,
        "wilson_95_lower": lower,
        "wilson_95_upper": upper,
        "all_event_signals": replay["all_signals"]["signals"],
        "all_event_hit_ratio": replay["all_signals"]["market_hit_ratio"],
    }
    (station_output / "summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return summary


def run_batch(
    project_root: Path,
    stations: list[str],
    output_root: Path,
    open_start_hour: int = 9,
    open_end_hour: int = 19,
) -> dict[str, Any]:
    """Run a bounded list of stations and write a combined audit index."""

    normalized = list(dict.fromkeys(station.strip().upper() for station in stations))
    if not normalized:
        raise ValueError("at least one station is required")
    summaries = []
    for station in normalized:
        print(f"auditing {station}...", flush=True)
        summaries.append(
            audit_station(
                project_root,
                station,
                output_root,
                open_start_hour=open_start_hour,
                open_end_hour=open_end_hour,
            )
        )
        print(
            f"{station}: {summaries[-1]['market_hits']}/"
            f"{summaries[-1]['signals']} "
            f"({summaries[-1]['market_hit_ratio']:.2%})",
            flush=True,
        )
    frame = pd.DataFrame(summaries).sort_values("station")
    output_root.mkdir(parents=True, exist_ok=True)
    frame.to_csv(output_root / "station_summary.csv", index=False)
    report = {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "protocol": {
            "primary_unit": "first tradable signal per station-local-day",
            "open_local_hours": [open_start_hour, open_end_hour],
            "weather_is_causal_at_decision": True,
        },
        "station_count": len(summaries),
        "stations": summaries,
    }
    (output_root / "batch_summary.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    (output_root / "batch_summary.md").write_text(
        render_batch_markdown(report), encoding="utf-8"
    )
    return report


def render_batch_markdown(report: dict[str, Any]) -> str:
    """Render the combined station audit as a human-readable report."""

    stations = sorted(
        report["stations"], key=lambda item: item["market_hit_ratio"]
    )
    total = sum(int(item["signals"]) for item in stations)
    hits = sum(int(item["market_hits"]) for item in stations)
    lines = [
        "# 2025 模型一致策略冻结回测",
        "",
        (
            "主口径：当地 09:00–18:59 每个机场日第一次出现的"
            "双路一致整度信号。天气信息只使用决策时及此前已知数据。"
        ),
        "",
        f"- 机场：{len(stations)}",
        f"- 首次信号：{total:,}",
        f"- 完全命中：{hits:,}",
        f"- 合并命中率：{hits / total:.2%}",
        "",
        "| 城市 | 机场 | 冻结测试区间 | 信号 | 命中 | 命中率 | Wilson 95%区间 | 全事件命中率 |",
        "|:---:|:---:|:---:|---:|---:|---:|:---:|---:|",
    ]
    for item in stations:
        lines.append(
            f"| {item.get('city_name_cn', CITY_NAMES_CN.get(item['station'], item['station']))} | "
            f"{item['station']} | {item['frozen_test']} | "
            f"{item['signals']} | {item['market_hits']} | "
            f"{item['market_hit_ratio']:.2%} | "
            f"{item['wilson_95_lower']:.2%}–{item['wilson_95_upper']:.2%} | "
            f"{item['all_event_hit_ratio']:.2%} |"
        )
    lines.extend(
        [
            "",
            "## 解释限制",
            "",
            "- 全事件命中率包含同日后续信号，会因最高温逐渐确定而虚高，不作为主结论。",
            "- ZSJN 的冻结测试只到 2025-08-24，不能与完整年度机场直接等量比较。",
            "- 本报告用于发现候选风险因素；使用2025数据选出的过滤规则仍需未来样本验证。",
            "",
        ]
    )
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--project-root", type=Path, default=Path.cwd())
    parser.add_argument("--stations", nargs="+", required=True)
    parser.add_argument("--output-root", type=Path, required=True)
    parser.add_argument("--open-start-hour", type=int, default=9)
    parser.add_argument("--open-end-hour", type=int, default=19)
    args = parser.parse_args()
    report = run_batch(
        args.project_root.resolve(),
        args.stations,
        args.output_root.resolve(),
        args.open_start_hour,
        args.open_end_hour,
    )
    print(f"batch complete: {report['station_count']} stations")


if __name__ == "__main__":
    main()
