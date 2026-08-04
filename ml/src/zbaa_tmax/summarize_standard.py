"""Summarize a frozen 07-15 station experiment for review and deployment."""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from .compare_decision_hours import round_half_up


def run(comparison_path: Path, output_json: Path, output_md: Path) -> dict:
    comparison = json.loads(comparison_path.read_text(encoding="utf-8"))
    hourly = []
    frames = []
    for hour_text, value in sorted(
        comparison["hours"].items(), key=lambda item: int(item[0])
    ):
        prediction_path = Path(value["artifacts"]["predictions"])
        frame = pd.read_csv(prediction_path)
        frame["decision_hour"] = int(hour_text)
        frames.append(frame)
        hourly.append(
            {
                "decision_hour": int(hour_text),
                "count": int(value["test"]["fusion"]["count"]),
                "fusion_mae_c": value["test"]["fusion"]["mae_c"],
                "metar_mae_c": value["test"]["metar_v3_lightgbm"]["mae_c"],
                "taf_mae_c": value["test"]["taf_direct"]["mae_c"],
                "fusion_exact_integer_ratio": value["test_integer_fusion"][
                    "exact_ratio"
                ],
                "fusion_within_1c_integer_ratio": value[
                    "test_integer_fusion"
                ]["within_1c_ratio"],
                "selected_candidate": value["selected_fusion"].get(
                    "candidate_name"
                ),
                "model_weight": value["selected_fusion"].get(
                    "model_weight"
                ),
                "metar_weight": value["selected_fusion"].get(
                    "metar_weight"
                ),
                "fusion_beats_metar": (
                    value["test"]["fusion"]["mae_c"]
                    < value["test"]["metar_v3_lightgbm"]["mae_c"]
                ),
            }
        )

    pooled = pd.concat(frames, ignore_index=True)
    actual = pooled["actual_daily_max_c"].to_numpy(dtype=float)
    predicted = pooled["fusion_prediction_c"].to_numpy(dtype=float)
    error = predicted - actual
    integer_error = np.abs(
        pooled["fusion_prediction_c"].map(round_half_up).to_numpy()
        - pooled["actual_daily_max_c"].map(round_half_up).to_numpy()
    )
    summary = {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "station": None,
        "protocol": {
            "local_decision_hours": [item["decision_hour"] for item in hourly],
            "train": "2016-01-02..2023-12-31",
            "validation_model_selection_only": "2024-01-01..2024-12-31",
            "frozen_test_only": "2025-01-01..2025-12-31",
            "primary_requires_learned_taf_metar_fusion": True,
        },
        "hourly": hourly,
        "macro_average_across_hours": {
            "fusion_mae_c": float(
                np.mean([item["fusion_mae_c"] for item in hourly])
            ),
            "metar_mae_c": float(
                np.mean([item["metar_mae_c"] for item in hourly])
            ),
            "taf_mae_c": float(
                np.mean([item["taf_mae_c"] for item in hourly])
            ),
        },
        "pooled_hour_day_predictions": {
            "count": int(len(pooled)),
            "mae_c": float(np.mean(np.abs(error))),
            "rmse_c": float(np.sqrt(np.mean(error**2))),
            "bias_c": float(np.mean(error)),
            "p90_abs_error_c": float(np.quantile(np.abs(error), 0.90)),
            "p95_abs_error_c": float(np.quantile(np.abs(error), 0.95)),
            "max_abs_error_c": float(np.max(np.abs(error))),
            "integer_exact_ratio": float(np.mean(integer_error == 0)),
            "integer_within_1c_ratio": float(np.mean(integer_error <= 1)),
            "integer_within_2c_ratio": float(np.mean(integer_error <= 2)),
        },
        "source_comparison": str(comparison_path.resolve()),
    }
    # The station code is present in every underlying report but not the older
    # comparison schema. Infer it from the prediction filename prefix.
    summary["station"] = Path(
        comparison["hours"][str(hourly[0]["decision_hour"])]["artifacts"][
            "report"
        ]
    ).name.split("_", 1)[0].upper()

    output_json.parent.mkdir(parents=True, exist_ok=True)
    output_json.write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    lines = [
        f"# {summary['station']} 07–15 标准实验",
        "",
        "数据隔离：2016–2023 训练，2024 仅选择候选与权重，2025 仅作冻结测试。",
        "生产主模型强制为读取 TAF＋METAR 特征的学习模型；METAR 单路仅作对照/回退。",
        "",
        "| 当地时次 | 融合 MAE | METAR MAE | TAF MAE | 取整命中 | 融合优于 METAR |",
        "|---:|---:|---:|---:|---:|:---:|",
    ]
    for item in hourly:
        lines.append(
            f"| {item['decision_hour']:02d}:00 | "
            f"{item['fusion_mae_c']:.3f}°C | "
            f"{item['metar_mae_c']:.3f}°C | "
            f"{item['taf_mae_c']:.3f}°C | "
            f"{item['fusion_exact_integer_ratio']:.1%} | "
            f"{'是' if item['fusion_beats_metar'] else '否'} |"
        )
    macro = summary["macro_average_across_hours"]
    pooled_metrics = summary["pooled_hour_day_predictions"]
    lines.extend(
        [
            "",
            f"九个时次宏平均 MAE：融合 {macro['fusion_mae_c']:.3f}°C，"
            f"METAR {macro['metar_mae_c']:.3f}°C，TAF {macro['taf_mae_c']:.3f}°C。",
            f"全部 {pooled_metrics['count']} 条时次×日期预测的 P95 绝对误差为 "
            f"{pooled_metrics['p95_abs_error_c']:.3f}°C，最大绝对误差为 "
            f"{pooled_metrics['max_abs_error_c']:.3f}°C。",
            "",
        ]
    )
    output_md.write_text("\n".join(lines), encoding="utf-8")
    return summary


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--comparison", type=Path, required=True)
    parser.add_argument("--output-json", type=Path, required=True)
    parser.add_argument("--output-md", type=Path, required=True)
    args = parser.parse_args()
    run(args.comparison, args.output_json, args.output_md)


if __name__ == "__main__":
    main()
