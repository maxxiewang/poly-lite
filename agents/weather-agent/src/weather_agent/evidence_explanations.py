"""Human-readable source facts; never substitute a model's causal explanation."""

from __future__ import annotations

import json

from weather_agent.models import EvidenceItem
from weather_agent.research_models import EvidenceFact


def explain_evidence(item: EvidenceItem) -> list[EvidenceFact]:
    facts: list[EvidenceFact] = []

    def add(label, value):
        if value is None or value == [] or value == {}:
            return
        text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
        facts.append(EvidenceFact(label=label, value=text))

    values = item.values
    if item.source_group in {"satellite_scene", "radar_scene"}:
        add("识别状态", values.get("semantic_status"))
        if values.get("semantic_status") == "SUCCEEDED":
            semantic = values.get("semantic_interpretation") or {}
            for key, label in (
                ("focus_obstruction", "机场上空遮蔽"), ("temporal_evolution", "连续场景演变"),
                ("field_morphology", "云场形态"), ("directional_observations", "分方向观测"),
                ("uncertainties", "识别限制"),
            ):
                add(label, semantic.get(key))
        add("资料限制", values.get("limitations"))
        add("识别校验提示", values.get("semantic_validation_warnings"))
    elif item.source_group == "heating_chain_features":
        for key, label in (
            ("latest_temperature_c", "最新报告温度 ℃"),
            ("maximum_temperature_c_so_far", "已观测最高温 ℃"),
            ("latest_observation_at", "最新报告时间"),
            ("recent_temperature_slope_c_per_hour", "近期已观测斜率 ℃/h（不能外推）"),
            ("plateau_minutes", "相同整数报告跨度 分钟"),
            ("recent_dewpoint_change_c", "同期露点变化 ℃"),
            ("recent_wind_speed_change", "同期风速变化 kt"),
            ("recent_wind_direction_change_degrees", "同期风向变化 °"),
            ("maximum_observation_gap_minutes", "最大报文间隔 分钟"),
        ):
            add(label, values.get(key))
    elif item.source_group == "forecast_context":
        add("TAF最高温及预报时刻（不是物理上限）", values.get("temperature_highs"))
        add("预报有效期起点", values.get("valid_from"))
        add("预报有效期终点", values.get("valid_to"))
        add("预报变化时段", values.get("forecast_periods"))
    elif item.source_group in {"surface_radiation", "nwp_background"}:
        for key in ("product", "qualifies_as_scalar_swr", "latest_swr_w_m2", "run_at",
                    "provider", "grid_resolution_degrees", "point_series", "limitations"):
            add(key, values.get(key))
    return facts
