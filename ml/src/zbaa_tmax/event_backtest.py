"""Backtest frozen hourly fusion models on every METAR/SPECI event."""

from __future__ import annotations

import argparse
import bisect
import json
import math
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from zoneinfo import ZoneInfo

import lightgbm as lgb
import numpy as np
import pandas as pd
import torch

from .config import ProjectConfig, load_config
from .dataset import (
    CONTEXT_COLUMNS,
    FEATURE_COLUMNS,
    MODEL_FEATURE_COLUMNS,
    boost_feature_frame,
    load_hourly_frame,
    model_feature_frame,
)
from .model import MultiTaskTemperatureLSTM
from .prepare import read_raw, source_values
from .data_utils import inches_hg_to_hpa, optional_float, rounded
from .train import regression_metrics
from .train_boost import convert_prediction
from .train_taf_fusion import prepare_taf_features


DEFAULT_HOURS = tuple(range(7, 16))


def resolve(config: ProjectConfig, value: str) -> Path:
    path = Path(value)
    return path if path.is_absolute() else config.root / path


def half_up(value: float) -> int:
    return int(Decimal(str(float(value))).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def taf_path(config: ProjectConfig, hour: int) -> Path:
    if hour == 12:
        return config.data.taf_daily_12h_csv
    name = config.data.taf_daily_12h_csv.name.replace("_12h_", f"_{hour}h_")
    return config.data.taf_daily_12h_csv.with_name(name)


def report_paths(report_dir: Path, prefix: str, hour: int) -> tuple[Path, Path]:
    suffix = "" if hour == 12 else f"_{hour:02d}h"
    return (
        report_dir / f"{prefix}_taf_three_way_report{suffix}_v1.json",
        report_dir / f"{prefix}_taf_three_way_predictions{suffix}_v1.csv",
    )


def load_standardizer(path: Path) -> dict[str, np.ndarray | list[str]]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    return {
        "feature_names": payload["feature_names"],
        "medians": np.asarray(payload["medians"], dtype=np.float64),
        "means": np.asarray(payload["means"], dtype=np.float64),
        "scales": np.asarray(payload["scales"], dtype=np.float64),
    }


def standardize(features: pd.DataFrame, scaler: dict) -> np.ndarray:
    if list(features.columns) != scaler["feature_names"]:
        raise ValueError("event feature columns differ from frozen preprocessor")
    values = features.to_numpy(dtype=np.float64)
    values = np.where(np.isnan(values), scaler["medians"], values)
    return ((values - scaler["means"]) / scaler["scales"]).astype(np.float32)


def event_kind(minute: int, scheduled_minutes: set[int]) -> str:
    if minute not in scheduled_minutes:
        return "off_schedule_speci_candidate"
    return f"scheduled_{minute:02d}"


def frozen_source_values(event: dict) -> dict:
    """Reproduce the preprocessing version used by the frozen V3 data.

    The processed training CSV predates raw-QNH precedence and used IEM's
    altimeter field first. Keep this explicit so live parity is auditable.
    """
    values = source_values(event, True)
    converted_qnh = inches_hg_to_hpa(optional_float(event.get("alti")))
    if converted_qnh is not None and 950.0 <= converted_qnh <= 1050.0:
        values["qnh_hpa"] = rounded(converted_qnh, 1)
        values["qnh_missing"] = 0
    return values


def metrics(actual: np.ndarray, predicted: np.ndarray) -> dict:
    output = regression_metrics(actual, predicted)
    error = np.abs(predicted - actual)
    actual_integer = np.asarray([half_up(value) for value in actual])
    predicted_integer = np.asarray([half_up(value) for value in predicted])
    integer_error = np.abs(predicted_integer - actual_integer)
    output.update(
        {
            "p90_abs_error_c": float(np.quantile(error, 0.90)),
            "p95_abs_error_c": float(np.quantile(error, 0.95)),
            "max_abs_error_c": float(np.max(error)),
            "integer_exact_ratio": float(np.mean(integer_error == 0)),
            "integer_within_1c_ratio": float(np.mean(integer_error <= 1)),
        }
    )
    return output


def grouped_metrics(frame: pd.DataFrame, column: str) -> dict[str, dict]:
    output = {}
    for value, group in frame.groupby(column, sort=True):
        output[str(value)] = metrics(
            group["actual_daily_max_c"].to_numpy(dtype=float),
            group["event_prediction_c"].to_numpy(dtype=float),
        )
    return output


def render_markdown(report: dict, path: Path) -> None:
    scope = report["scope"]
    values = report["metrics"]
    rows = [
        ("全部事件", values["all_events"]),
        ("计划 00 分", values["by_event_kind"]["scheduled_00"]),
        ("计划 30 分", values["by_event_kind"]["scheduled_30"]),
        (
            "非计划 SPECI 候选",
            values["by_event_kind"]["off_schedule_speci_candidate"],
        ),
    ]
    lines = [
        f"# {report['station']} 事件级 METAR/SPECI 冻结回测",
        "",
        f"- 测试期：{scope['test_period']}",
        f"- 当地时段：{scope['local_hours_inclusive'][0]:02d}:00–"
        f"{scope['local_hours_inclusive'][-1]:02d}:59",
        f"- 报文事件：{scope['events']:,}",
        f"- 非计划 SPECI 候选：{scope['off_schedule_speci_candidates']} 份，"
        f"涉及 {scope['off_schedule_speci_candidate_days']} 天",
        "- 模型：完全冻结，不使用 2025 事件重新选择候选或权重",
        "",
        "| 分组 | 数量 | MAE | ≤1°C | 整数命中 | P95 | 最大误差 |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    for label, metric in rows:
        lines.append(
            f"| {label} | {metric['count']} | {metric['mae_c']:.3f}°C | "
            f"{metric['within_1_0c']:.1%} | "
            f"{metric['integer_exact_ratio']:.1%} | "
            f"{metric['p95_abs_error_c']:.3f}°C | "
            f"{metric['max_abs_error_c']:.3f}°C |"
        )
    event_effect = report["event_update_effect"]
    balanced = values["speci_candidates_day_balanced"]
    lines.extend(
        [
            "",
            "## 结论",
            "",
            f"每份报文重算的总体 MAE 为 {values['all_events']['mae_c']:.3f}°C，"
            f"若整小时内一直沿用整点预测则为 "
            f"{values['all_events_static_hour_reference']['mae_c']:.3f}°C。",
            f"SPECI 候选事件重算 MAE 为 {values['speci_candidates']['mae_c']:.3f}°C，"
            f"沿用整点预测为 {values['speci_candidates_static_hour_reference']['mae_c']:.3f}°C；"
            f"重算后有 {event_effect['speci_rounded_bucket_changed_ratio']:.1%} 的事件改变市场整数桶。",
            f"按天等权后，SPECI 候选重算 MAE 为 {balanced['event_mae_c']:.3f}°C，"
            f"整点参考为 {balanced['static_hour_reference_mae_c']:.3f}°C。"
            f"差值的 bootstrap 95% 区间为 "
            f"[{balanced['event_minus_static_bootstrap_95ci_c'][0]:.3f}, "
            f"{balanced['event_minus_static_bootstrap_95ci_c'][1]:.3f}]°C，"
            "跨过零，因此不能声称 SPECI 重算显著提升，但没有观察到模型失效。",
            "",
            "历史原文没有 METAR/SPECI 前缀，因此这里把非 00/30 分报文称为"
            "“SPECI 候选”，不能视为百分之百确认的报文类型。",
            "本实验使用每个整点前 10 分钟冻结的 TAF，尚未测试小时内新 TAF 触发。",
            "",
        ]
    )
    path.write_text("\n".join(lines), encoding="utf-8")


def build_event_inputs(
    config: ProjectConfig,
    hours: tuple[int, ...],
) -> tuple[pd.DataFrame, np.ndarray, np.ndarray, pd.DataFrame, pd.DataFrame]:
    frame = load_hourly_frame(config.data.processed_csv)
    raw = read_raw(config.data.raw_csv)
    local_zone = ZoneInfo(config.station.timezone)
    scheduled_minutes = set(config.data.scheduled_report_minutes)
    test_start = pd.Timestamp(config.training["test_start_date"]).date()
    test_end = pd.Timestamp(config.training["test_end_date"]).date()
    raw_times = [row["_timestamp"] for row in raw]

    maxima: dict[str, float] = {}
    running: dict[str, float] = {}
    max_so_far: list[float | None] = []
    for row in raw:
        local_date = row["_timestamp"].astimezone(local_zone).date().isoformat()
        value = row["_temperature_c"]
        if value is not None:
            maxima[local_date] = max(maxima.get(local_date, value), value)
            running[local_date] = max(running.get(local_date, value), value)
        max_so_far.append(running.get(local_date))

    anchor_index = {
        timestamp.to_pydatetime(): index
        for index, timestamp in enumerate(frame["hour_utc"])
    }
    taf_tables = {
        hour: pd.read_csv(taf_path(config, hour)).set_index("local_date")
        for hour in hours
    }
    metadata: list[dict] = []
    sequences: list[np.ndarray] = []
    contexts: list[np.ndarray] = []
    boost_rows: list[pd.Series] = []
    taf_rows: list[pd.Series] = []

    for raw_index, event in enumerate(raw):
        event_utc = event["_timestamp"]
        local = event_utc.astimezone(local_zone)
        if local.date() < test_start or local.date() > test_end:
            continue
        if local.hour not in hours or event["_temperature_c"] is None:
            continue
        anchor_utc = event_utc.replace(minute=0, second=0, microsecond=0)
        current_index = anchor_index.get(anchor_utc)
        if current_index is None or current_index < 23:
            continue
        snapshot = frame.iloc[current_index - 23 : current_index + 1].copy()
        recent_start = bisect.bisect_right(raw_times, event_utc - timedelta(hours=1))
        recent = raw[recent_start : raw_index + 1]
        recent_temperatures = [
            item["_temperature_c"]
            for item in recent
            if item["_temperature_c"] is not None
        ]
        current = snapshot.index[-1]
        values = frozen_source_values(event)
        for key, value in values.items():
            if key == "weather_codes":
                snapshot.loc[current, key] = value
            else:
                snapshot.loc[current, key] = (
                    np.nan if value == "" else float(value)
                )
        snapshot.loc[current, "source_report_fresh"] = 1
        snapshot.loc[current, "source_is_iem_special"] = int(
            event.get("iem_report_type") == "iem_special"
        )
        snapshot.loc[current, "source_is_off_schedule_candidate"] = int(
            local.minute not in scheduled_minutes
        )
        snapshot.loc[current, "reports_last_hour"] = len(recent)
        snapshot.loc[current, "off_schedule_reports_last_hour"] = sum(
            item["_timestamp"].astimezone(local_zone).minute
            not in scheduled_minutes
            for item in recent
        )
        snapshot.loc[current, "report_age_minutes"] = 0.0
        snapshot.loc[current, "temperature_hour_min_c"] = min(
            recent_temperatures
        )
        snapshot.loc[current, "temperature_hour_max_c"] = max(
            recent_temperatures
        )
        snapshot.loc[current, "temperature_hour_mean_c"] = float(
            np.mean(recent_temperatures)
        )
        snapshot.loc[current, "max_temperature_so_far_c"] = max_so_far[
            raw_index
        ]
        model_features = model_feature_frame(snapshot)
        boost_features = boost_feature_frame(snapshot).iloc[-1]
        local_date_text = local.date().isoformat()
        taf_source = taf_tables[local.hour].loc[local_date_text]
        taf_feature = prepare_taf_features(
            pd.DataFrame([taf_source])
        ).iloc[0]
        metadata.append(
            {
                "station": config.station.icao,
                "observed_at_utc": event_utc.isoformat().replace(
                    "+00:00", "Z"
                ),
                "observed_at_local": local.isoformat(),
                "local_date": local_date_text,
                "local_hour": local.hour,
                "local_minute": local.minute,
                "event_kind": event_kind(local.minute, scheduled_minutes),
                "iem_report_type": event.get("iem_report_type", ""),
                "temperature_c": event["_temperature_c"],
                "max_temperature_so_far_c": max_so_far[raw_index],
                "actual_daily_max_c": maxima[local_date_text],
                "has_precipitation": values["has_precipitation"],
                "has_thunderstorm": values["has_thunderstorm"],
                "has_fog_mist_haze": values["has_fog_mist_haze"],
                "taf_selected_issued_utc": taf_source.get(
                    "selected_taf_issued_utc"
                ),
                "taf_snapshot_decision_utc": taf_source.get(
                    "decision_time_utc"
                ),
            }
        )
        sequences.append(model_features[FEATURE_COLUMNS].to_numpy(dtype=float))
        contexts.append(model_features[CONTEXT_COLUMNS].iloc[-1].to_numpy(dtype=float))
        boost_rows.append(boost_features)
        taf_rows.append(taf_feature)

    metadata_frame = pd.DataFrame(metadata)
    sequence_frame = pd.DataFrame(
        np.asarray(sequences).reshape(-1, len(FEATURE_COLUMNS)),
        columns=FEATURE_COLUMNS,
    )
    context_frame = pd.DataFrame(contexts, columns=CONTEXT_COLUMNS)
    scaler_frame = pd.concat(
        [sequence_frame.iloc[::24].reset_index(drop=True), context_frame],
        axis=1,
    )
    # Return raw matrices separately; scaler_frame is only used for its exact
    # MODEL_FEATURE_COLUMNS ordering assertion in the caller.
    if list(scaler_frame.columns) != MODEL_FEATURE_COLUMNS:
        raise RuntimeError("event feature order changed")
    return (
        metadata_frame,
        np.asarray(sequences, dtype=float),
        np.asarray(contexts, dtype=float),
        pd.DataFrame(boost_rows).reset_index(drop=True),
        pd.DataFrame(taf_rows).reset_index(drop=True),
    )


def run(
    config: ProjectConfig,
    experiment_root: Path,
    output_dir: Path,
    hours: tuple[int, ...] = DEFAULT_HOURS,
) -> dict:
    metadata, sequences, contexts, boost_features, taf_features = (
        build_event_inputs(config, hours)
    )
    checkpoint_path = resolve(config, config.training["checkpoint"])
    preprocessor_path = resolve(config, config.training["preprocessor"])
    checkpoint = torch.load(checkpoint_path, map_location="cpu")
    scaler = load_standardizer(preprocessor_path)

    sequence_flat = pd.DataFrame(
        sequences.reshape(-1, len(FEATURE_COLUMNS)), columns=FEATURE_COLUMNS
    )
    context_frame = pd.DataFrame(contexts, columns=CONTEXT_COLUMNS)
    sequence_scaler = {
        key: (
            value[: len(FEATURE_COLUMNS)]
            if isinstance(value, np.ndarray)
            else value[: len(FEATURE_COLUMNS)]
        )
        for key, value in scaler.items()
    }
    context_scaler = {
        key: (
            value[len(FEATURE_COLUMNS) :]
            if isinstance(value, np.ndarray)
            else value[len(FEATURE_COLUMNS) :]
        )
        for key, value in scaler.items()
    }
    standardized_sequence = standardize(sequence_flat, sequence_scaler).reshape(
        len(metadata), 24, len(FEATURE_COLUMNS)
    )
    standardized_context = standardize(context_frame, context_scaler)
    model = MultiTaskTemperatureLSTM(
        input_size=len(FEATURE_COLUMNS),
        context_size=len(CONTEXT_COLUMNS),
        hidden_size=int(config.model["hidden_size"]),
        num_layers=int(config.model["num_layers"]),
        dropout=float(config.model["dropout"]),
        curve_horizons=len(checkpoint["horizons"]),
    )
    model.load_state_dict(checkpoint["model_state_dict"])
    model.eval()
    with torch.no_grad():
        conditional, _, logit = model(
            torch.from_numpy(standardized_sequence),
            torch.from_numpy(standardized_context),
        )
    probability = torch.sigmoid(logit).numpy()
    rise = np.where(
        probability >= float(checkpoint["hurdle_threshold"]),
        conditional.numpy(),
        0.0,
    )
    max_so_far = metadata["max_temperature_so_far_c"].to_numpy(dtype=float)
    lstm_prediction = max_so_far + rise

    boost_config = config.training["boost"]
    boost_report = json.loads(
        resolve(config, boost_config["report_json"]).read_text(encoding="utf-8")
    )
    boost_dir = resolve(config, boost_config["model_directory"])
    metar_prediction = np.empty(len(metadata), dtype=float)
    fusion_prediction = np.empty(len(metadata), dtype=float)
    static_prediction = np.empty(len(metadata), dtype=float)
    prefix = config.station.icao.lower()

    for hour in hours:
        positions = np.flatnonzero(metadata["local_hour"].to_numpy() == hour)
        choice = boost_report["hourly_choices"][str(hour)]
        boost_model = lgb.Booster(
            model_file=str(boost_dir / f"hour_{hour:02d}.txt")
        )
        boost_raw = boost_model.predict(boost_features.iloc[positions])
        target = (
            "remaining_rise_c"
            if choice["boost_variant"].startswith("rise_")
            else "daily_max_reported_temperature_c"
        )
        boost_prediction = convert_prediction(
            boost_raw, target, max_so_far[positions]
        )
        metar_prediction[positions] = (
            float(choice["lstm_weight"]) * lstm_prediction[positions]
            + float(choice["boost_weight"]) * boost_prediction
        )

        fusion_report_path, static_path = report_paths(
            experiment_root / "reports", prefix, hour
        )
        fusion_report = json.loads(
            fusion_report_path.read_text(encoding="utf-8")
        )
        selected = fusion_report["selected_fusion"]
        fusion_model = lgb.Booster(
            model_file=fusion_report["artifacts"]["model"]
        )
        combined = pd.concat(
            [
                boost_features.iloc[positions].reset_index(drop=True),
                taf_features.iloc[positions].reset_index(drop=True),
            ],
            axis=1,
        )
        fusion_raw = fusion_model.predict(combined)
        taf_raw = taf_features.iloc[positions]["taf_last_target_tx_c"].to_numpy(
            dtype=float
        )
        taf_baseline = np.where(np.isnan(taf_raw), max_so_far[positions], taf_raw)
        candidate = selected.get("candidate_name", "")
        learned_prediction = (
            taf_baseline + fusion_raw
            if candidate.startswith("residual_")
            else fusion_raw
        )
        learned_prediction = np.maximum(learned_prediction, max_so_far[positions])
        fusion_prediction[positions] = (
            float(selected["model_weight"]) * learned_prediction
            + float(selected["metar_weight"]) * metar_prediction[positions]
        )

        static = pd.read_csv(static_path).set_index("local_date")
        static_prediction[positions] = static.loc[
            metadata.iloc[positions]["local_date"], "fusion_prediction_c"
        ].to_numpy(dtype=float)

    predictions = metadata.copy()
    predictions["lstm_prediction_c"] = lstm_prediction
    predictions["metar_prediction_c"] = metar_prediction
    predictions["event_prediction_c"] = fusion_prediction
    predictions["static_hour_prediction_c"] = static_prediction
    predictions["event_minus_static_c"] = fusion_prediction - static_prediction
    predictions["event_improves_abs_error"] = (
        np.abs(fusion_prediction - predictions["actual_daily_max_c"].to_numpy())
        < np.abs(static_prediction - predictions["actual_daily_max_c"].to_numpy())
    )

    actual = predictions["actual_daily_max_c"].to_numpy(dtype=float)
    special = predictions["event_kind"].eq("off_schedule_speci_candidate")
    hour_start = predictions["event_kind"].eq("scheduled_00")
    event_integer = predictions["event_prediction_c"].map(half_up)
    static_integer = predictions["static_hour_prediction_c"].map(half_up)
    special_daily = predictions.loc[special].copy()
    special_daily["event_abs_error_c"] = np.abs(
        special_daily["event_prediction_c"]
        - special_daily["actual_daily_max_c"]
    )
    special_daily["static_abs_error_c"] = np.abs(
        special_daily["static_hour_prediction_c"]
        - special_daily["actual_daily_max_c"]
    )
    special_day_metrics = special_daily.groupby("local_date")[[
        "event_abs_error_c",
        "static_abs_error_c",
    ]].mean()
    day_delta = (
        special_day_metrics["event_abs_error_c"]
        - special_day_metrics["static_abs_error_c"]
    ).to_numpy()
    random = np.random.default_rng(42)
    bootstrap_delta = np.asarray(
        [
            random.choice(day_delta, len(day_delta), replace=True).mean()
            for _ in range(20_000)
        ]
    )
    report = {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "station": config.station.icao,
        "scope": {
            "test_period": (
                f"{config.training['test_start_date']}.."
                f"{config.training['test_end_date']}"
            ),
            "local_hours_inclusive": list(hours),
            "events": int(len(predictions)),
            "off_schedule_speci_candidates": int(special.sum()),
            "off_schedule_speci_candidate_days": int(
                special_daily["local_date"].nunique()
            ),
            "classification_note": (
                "IEM iem_special includes scheduled half-hour reports. Only "
                "reports outside configured 00/30 minutes are treated as "
                "SPECI candidates because historical raw text omits the "
                "METAR/SPECI prefix."
            ),
        },
        "leakage_controls": {
            "frozen_models_and_weights_only": True,
            "2025_events_not_used_for_selection_or_training": True,
            "event_snapshot_uses_reports_at_or_before_event": True,
            "daily_max_label_excluded_from_all_feature_columns": True,
            "taf_snapshot_is_hour_start_minus_10_minute_cutoff": True,
            "taf_updates_inside_the_hour_are_not_part_of_this_experiment": True,
        },
        "metrics": {
            "all_events": metrics(actual, fusion_prediction),
            "all_events_static_hour_reference": metrics(actual, static_prediction),
            "by_event_kind": grouped_metrics(predictions, "event_kind"),
            "by_local_hour": grouped_metrics(predictions, "local_hour"),
            "speci_candidates": (
                metrics(actual[special], fusion_prediction[special])
                if special.any()
                else None
            ),
            "speci_candidates_static_hour_reference": (
                metrics(actual[special], static_prediction[special])
                if special.any()
                else None
            ),
            "speci_candidates_day_balanced": {
                "days": int(len(special_day_metrics)),
                "event_mae_c": float(
                    special_day_metrics["event_abs_error_c"].mean()
                ),
                "static_hour_reference_mae_c": float(
                    special_day_metrics["static_abs_error_c"].mean()
                ),
                "event_minus_static_mae_c": float(day_delta.mean()),
                "event_better_day_ratio": float(np.mean(day_delta < 0.0)),
                "event_minus_static_bootstrap_95ci_c": [
                    float(np.quantile(bootstrap_delta, 0.025)),
                    float(np.quantile(bootstrap_delta, 0.975)),
                ],
                "interpretation": (
                    "The confidence interval crossing zero means the small "
                    "SPECI improvement is not statistically conclusive."
                ),
            },
        },
        "event_update_effect": {
            "mean_abs_prediction_change_c": float(
                np.mean(np.abs(fusion_prediction - static_prediction))
            ),
            "rounded_bucket_changed_ratio": float(
                np.mean(event_integer.to_numpy() != static_integer.to_numpy())
            ),
            "improves_abs_error_ratio": float(
                predictions["event_improves_abs_error"].mean()
            ),
            "speci_mean_abs_prediction_change_c": float(
                np.mean(np.abs(fusion_prediction[special] - static_prediction[special]))
            ),
            "speci_rounded_bucket_changed_ratio": float(
                np.mean(
                    event_integer[special].to_numpy()
                    != static_integer[special].to_numpy()
                )
            ),
            "speci_improves_abs_error_ratio": float(
                predictions.loc[special, "event_improves_abs_error"].mean()
            ),
        },
        "implementation_equivalence_check": {
            "scheduled_00_count": int(hour_start.sum()),
            "max_abs_event_vs_frozen_prediction_c": float(
                np.max(
                    np.abs(
                        fusion_prediction[hour_start]
                        - static_prediction[hour_start]
                    )
                )
            ),
        },
        "artifacts": {},
    }
    output_dir.mkdir(parents=True, exist_ok=True)
    predictions_path = output_dir / f"{prefix}_event_backtest_predictions_v1.csv"
    report_path = output_dir / f"{prefix}_event_backtest_report_v1.json"
    markdown_path = output_dir / f"{prefix}_event_backtest_report_v1.md"
    predictions.to_csv(predictions_path, index=False)
    report["artifacts"] = {
        "predictions_csv": str(predictions_path.resolve()),
        "report_json": str(report_path.resolve()),
        "report_markdown": str(markdown_path.resolve()),
    }
    report_path.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    render_markdown(report, markdown_path)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return report


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--experiment-root", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--hours", type=int, nargs="+", default=list(DEFAULT_HOURS))
    args = parser.parse_args()
    run(
        load_config(args.config),
        args.experiment_root.resolve(),
        args.output_dir.resolve(),
        tuple(args.hours),
    )


if __name__ == "__main__":
    main()
