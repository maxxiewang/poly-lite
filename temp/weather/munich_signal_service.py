import argparse
import json
import math
import os
import sys
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from typing import Dict, List

import requests


CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

from munich_polymarket_probe import build_probe as build_market_probe
from munich_v2 import build_result as build_oracle_result
from munich_v2 import sanitize_for_json
from munich_v2 import TZ


MARKET_EVENT_SLUG = "highest-temperature-in-munich-on-april-8-2026"


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def safe_num(value, default=0.0):
    if value is None:
        return default
    try:
        if isinstance(value, float) and math.isnan(value):
            return default
        return float(value)
    except (TypeError, ValueError):
        return default


def settlement_round_c(value: float) -> int:
    """Round to the whole-degree settlement bucket using half-up semantics."""
    return int(Decimal(str(value)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def compute_model_trust(alignment: Dict[str, object], model_state: Dict[str, object]) -> float:
    if not model_state:
        return 0.3
    trust = 0.7
    temp_bias = abs(safe_num(alignment.get("temp_model_minus_obs"), 0.0))
    wind_bias = safe_num(alignment.get("wind_dir_model_vs_obs_diff"), 0.0)
    cloud_bias = abs(safe_num(alignment.get("cloud_model_minus_obs"), 0.0))
    trust -= clamp(temp_bias / 12.0, 0.0, 0.20)
    trust -= clamp(wind_bias / 180.0, 0.0, 0.12)
    trust -= clamp(cloud_bias / 100.0, 0.0, 0.10)
    return clamp(trust, 0.3, 0.85)


def compute_weather_scores(oracle: Dict[str, object]) -> Dict[str, float]:
    context = oracle["analysisContext"]
    suff = oracle["dataSufficiency"]
    station = oracle["facts"]["stationState"]
    neighbors = oracle["facts"]["neighborStates"]
    core = neighbors["coreNeighborState"]
    foehn = neighbors["foehnSignalState"]
    model = oracle["facts"]["modelState"] or {}
    alignment = oracle["facts"]["modelObservationAlignment"] or {}

    continuation = 0.0
    exhaustion = 0.0

    warming_1h = safe_num(station.get("warming_rate_1h"))
    warming_2h = safe_num(station.get("warming_rate_2h"))
    accel = safe_num(station.get("warming_acceleration"))
    spread_now = safe_num(station.get("spread_now"))
    spread_change = safe_num(station.get("spread_change_60m"))
    core_temp_delta = safe_num(core.get("temp_delta_mean_vs_city"))
    core_trend = safe_num(core.get("temp_trend_60m_mean"))
    remaining_model = safe_num(model.get("remaining_model_warming"))
    time_to_peak = safe_num(model.get("time_to_model_peak"))
    cloud_now = safe_num(station.get("cloud_code_now"))
    model_trust = compute_model_trust(alignment, model)

    if warming_1h > 0:
        continuation += clamp(warming_1h / 3.0, 0.0, 1.0) * 0.30
    else:
        exhaustion += clamp(abs(warming_1h) / 1.5, 0.0, 1.0) * 0.35

    if warming_2h > 0:
        continuation += clamp(warming_2h / 2.0, 0.0, 1.0) * 0.10
    if accel > 0:
        continuation += clamp(accel / 1.5, 0.0, 1.0) * 0.08
    elif accel < 0:
        exhaustion += clamp(abs(accel) / 1.5, 0.0, 1.0) * 0.08

    if spread_now >= 5:
        continuation += clamp((spread_now - 4.0) / 5.0, 0.0, 1.0) * 0.15
    else:
        exhaustion += clamp((5.0 - spread_now) / 5.0, 0.0, 1.0) * 0.12

    if spread_change > 0:
        continuation += clamp(spread_change / 2.0, 0.0, 1.0) * 0.08
    elif spread_change < 0:
        exhaustion += clamp(abs(spread_change) / 2.0, 0.0, 1.0) * 0.10

    if core_temp_delta >= -1.0:
        continuation += clamp((core_temp_delta + 1.0) / 2.0, 0.0, 1.0) * 0.08
    else:
        exhaustion += clamp(abs(core_temp_delta + 1.0) / 3.0, 0.0, 1.0) * 0.12

    if core_trend > 0:
        continuation += clamp(core_trend / 2.0, 0.0, 1.0) * 0.10
    elif core_trend < 0:
        exhaustion += clamp(abs(core_trend) / 1.5, 0.0, 1.0) * 0.14

    if foehn.get("signal") == "supportive" and oracle["dataSufficiency"].get("foehn_analysis_allowed"):
        continuation += 0.10
    elif foehn.get("signal") == "disruptive":
        exhaustion += 0.08

    if cloud_now >= 2:
        exhaustion += 0.15

    if context["window_status"] == "optimal":
        continuation += 0.08
    elif context["window_status"] == "pre_window":
        continuation += 0.03
    elif context["window_status"] == "degraded":
        exhaustion += 0.12
    elif context["window_status"] == "expired":
        exhaustion += 0.25

    if remaining_model > 0 and time_to_peak > 0:
        continuation += clamp(remaining_model / 4.0, 0.0, 1.0) * 0.20 * model_trust
    else:
        exhaustion += 0.05

    if not suff["analysis_allowed"]:
        exhaustion = max(exhaustion, 0.9)
    if not suff["foehn_analysis_allowed"]:
        continuation -= 0.03

    continuation = clamp(continuation, 0.0, 1.0)
    exhaustion = clamp(exhaustion, 0.0, 1.0)
    net = clamp(continuation - exhaustion, -1.0, 1.0)

    return {
        "continuation_score": round(continuation, 4),
        "exhaustion_score": round(exhaustion, 4),
        "net_edge_score": round(net, 4),
        "model_trust_score": round(model_trust, 4),
    }


def estimate_peak_window_projection(oracle: Dict[str, object], scores: Dict[str, float]) -> Dict[str, float]:
    station = oracle["facts"]["stationState"]
    core = oracle["facts"]["neighborStates"]["coreNeighborState"]
    model = oracle["facts"]["modelState"] or {}
    current_max = safe_num(station.get("current_max_so_far"))
    current_temp = safe_num(station.get("temp_now"))
    remaining_model = max(0.0, safe_num(model.get("remaining_model_warming")))
    model_trust = scores["model_trust_score"]
    continuation = scores["continuation_score"]
    exhaustion = scores["exhaustion_score"]
    context = oracle["analysisContext"]

    obs_gain = 0.0
    obs_gain += clamp(safe_num(station.get("warming_rate_1h")) / 2.5, 0.0, 1.6)
    obs_gain += clamp(safe_num(station.get("spread_change_60m")) / 2.0, 0.0, 0.5)
    obs_gain += clamp(safe_num(core.get("temp_trend_60m_mean")) / 2.0, 0.0, 0.8)
    obs_gain *= max(0.2, continuation)
    obs_gain *= (1.0 - 0.55 * exhaustion)

    window_multiplier = {
        "pre_window": 0.95,
        "optimal": 1.0,
        "degraded": 0.55,
        "expired": 0.2,
    }.get(context["window_status"], 0.8)

    model_gain = remaining_model * (0.45 + 0.55 * model_trust) * max(0.25, continuation) * window_multiplier
    raw_gain = obs_gain + model_gain
    raw_gain = clamp(raw_gain, 0.0, 11.0)

    low_gain = clamp(raw_gain * (0.35 + 0.20 * continuation) * (1.0 - 0.55 * exhaustion), 0.0, 6.0)
    high_gain = clamp(raw_gain * (0.70 + 0.25 * continuation) * (1.0 - 0.20 * exhaustion), low_gain, 9.0)
    peak_time = model.get("model_peak_time")
    hours_to_peak = safe_num(model.get("time_to_model_peak"), None)
    if hours_to_peak is None:
        hours_to_peak = safe_num(oracle["analysisContext"].get("hours_to_model_peak"), 999.0)
    within_peak_window_3h = hours_to_peak is not None and 0 <= hours_to_peak <= 3.0
    current_bucket = settlement_round_c(current_max)
    low_target_bucket = settlement_round_c(current_max + low_gain)
    high_target_bucket = settlement_round_c(current_max + high_gain)

    return {
        "current_temp_c": round(current_temp, 2),
        "current_max_so_far_c": round(current_max, 2),
        "projected_additional_warming_low_c": round(low_gain, 2),
        "projected_additional_warming_high_c": round(high_gain, 2),
        "projected_target_bucket_low": int(low_target_bucket),
        "projected_target_bucket_high": int(high_target_bucket),
        "current_settlement_bucket_floor": int(current_bucket),
        "peak_anchor_time": peak_time,
        "hours_to_peak_anchor": None if hours_to_peak is None else round(hours_to_peak, 2),
        "within_peak_window_3h": within_peak_window_3h,
        "peak_window_start": oracle["analysisContext"].get("model_peak_window_start"),
        "peak_window_end": oracle["analysisContext"].get("model_peak_window_end"),
        "peak_timing_label": oracle["analysisContext"].get("model_peak_timing_label"),
        "model_consensus_score": oracle["analysisContext"].get("model_consensus_score"),
        "ensemble_members": oracle["facts"].get("modelEnsembleMembers", []),
    }


def projected_bucket_weight(bucket: int, peak_projection: Dict[str, float], scores: Dict[str, float]) -> float:
    current_bucket = peak_projection["current_settlement_bucket_floor"]
    low_bucket = peak_projection["projected_target_bucket_low"]
    high_bucket = peak_projection["projected_target_bucket_high"]
    continuation = scores["continuation_score"]
    exhaustion = scores["exhaustion_score"]
    net = scores["net_edge_score"]
    within_peak = peak_projection["within_peak_window_3h"]

    if bucket < current_bucket - 1:
        return 0.0
    if bucket < current_bucket:
        return 0.02 if exhaustion > 0.45 else 0.0
    if bucket == current_bucket:
        base = 0.22 + 0.20 * max(0.0, exhaustion - continuation * 0.4)
        if within_peak:
            base -= 0.05
        return clamp(base, 0.05, 0.55)
    if bucket == current_bucket + 1:
        base = 0.28 + 0.22 * max(0.0, net) + (0.08 if within_peak else 0.0)
        return clamp(base, 0.10, 0.70)
    if bucket == low_bucket:
        base = 0.26 + 0.18 * max(0.0, net)
        return clamp(base, 0.08, 0.60)
    if bucket == high_bucket:
        base = 0.15 + 0.20 * max(0.0, continuation - exhaustion) + (0.08 if within_peak else 0.0)
        return clamp(base, 0.04, 0.50)
    if current_bucket < bucket < high_bucket:
        return clamp(0.10 + 0.10 * max(0.0, net), 0.03, 0.30)
    if bucket == high_bucket + 1:
        return clamp(0.04 + 0.08 * max(0.0, continuation - exhaustion), 0.01, 0.18)
    return 0.01 if bucket <= high_bucket + 2 else 0.0


def build_thesis(oracle: Dict[str, object], market: Dict[str, object], scores: Dict[str, float]) -> List[str]:
    station = oracle["facts"]["stationState"]
    core = oracle["facts"]["neighborStates"]["coreNeighborState"]
    thesis = []
    if safe_num(station.get("warming_rate_1h")) > 0:
        thesis.append("EDDM 近 1 小时仍在升温")
    if safe_num(station.get("spread_now")) >= 5:
        thesis.append("EDDM 当前温差结构仍支持继续干绝热混合")
    if safe_num(core.get("temp_trend_60m_mean")) > 0:
        thesis.append("周边 DWD 平原站点整体仍在升温")
    if oracle["facts"]["neighborStates"]["foehnSignalState"]["signal"] == "supportive":
        thesis.append("阿尔卑斯/焚风层面提供了额外顺风支持")
    if market["bracket_kind"] == "exact":
        thesis.append(f"这个信号针对精确的 {market['bracket_value_c']}C 结算桶")
    elif market["bracket_kind"] == "le":
        thesis.append("这是下界桶，更适合作为升温衰竭时的对冲")
    elif market["bracket_kind"] == "ge":
        thesis.append("这是上尾桶，只有在升温延续性特别强时才更有吸引力")
    if not thesis:
        thesis.append("当前缺少明显的物理支撑，这个市场更适合先观察")
    return thesis[:4]


def build_invalidations(oracle: Dict[str, object]) -> List[str]:
    station = oracle["facts"]["stationState"]
    invalidations = []
    if safe_num(station.get("warming_rate_1h")) > 0:
        invalidations.append("如果 EDDM 的近 1 小时升温转为 0 或负值，信号失效")
    if safe_num(station.get("spread_change_60m")) >= 0:
        invalidations.append("如果 EDDM 的近 60 分钟温差变化转负，信号失效")
    invalidations.append("如果周边 DWD 平原站点近 60 分钟温度趋势转负，信号失效")
    invalidations.append("如果分析窗口恶化，但下一个目标桶仍未达到，信号失效")
    return invalidations[:4]


def exact_bucket_value(market: Dict[str, object]) -> int:
    return int(market["bracket_label"].replace("C", ""))


def build_market_context(market_probe: Dict[str, object], peak_projection: Dict[str, float]) -> Dict[str, object]:
    exact_markets = [market for market in market_probe["markets"] if market["bracket_kind"] == "exact"]
    ranked = sorted(exact_markets, key=lambda item: safe_num(item.get("yes_price")), reverse=True)
    market_peak_bucket = ranked[0]["bracket_value_c"] if ranked else None
    market_secondary_bucket = ranked[1]["bracket_value_c"] if len(ranked) > 1 else None
    current_bucket = peak_projection["current_settlement_bucket_floor"]
    core_low_bucket = None if market_peak_bucket is None else max(current_bucket + 1, market_peak_bucket - 1)
    core_high_bucket = None if market_peak_bucket is None else market_peak_bucket + 1
    return {
        "market_peak_bucket": market_peak_bucket,
        "market_secondary_bucket": market_secondary_bucket,
        "core_low_bucket": core_low_bucket,
        "core_high_bucket": core_high_bucket,
        "top_exact_markets": ranked[:3],
    }


def describe_bucket_state(
    market: Dict[str, object],
    current_max: float,
    current_temp: float,
    peak_projection: Dict[str, float],
    market_context: Dict[str, object],
) -> str:
    if market["bracket_kind"] != "exact":
        return "boundary_bucket"
    bucket = market["bracket_value_c"]
    current_bucket = peak_projection["current_settlement_bucket_floor"]
    low_bucket = peak_projection["projected_target_bucket_low"]
    high_bucket = peak_projection["projected_target_bucket_high"]
    core_low_bucket = market_context.get("core_low_bucket")
    core_high_bucket = market_context.get("core_high_bucket")
    market_peak_bucket = market_context.get("market_peak_bucket")
    if bucket <= current_bucket - 1:
        return "dead_bucket"
    if core_low_bucket is not None and bucket < core_low_bucket:
        return "lottery_bucket"
    if bucket == current_bucket:
        return "current_settlement_bucket"
    if market_peak_bucket is not None and bucket == market_peak_bucket:
        return "market_peak_bucket"
    if bucket == low_bucket:
        return "base_migration_bucket"
    if bucket == high_bucket:
        return "upside_bucket"
    if core_high_bucket is not None and bucket > core_high_bucket:
        return "tail_bucket"
    if bucket > high_bucket:
        return "tail_bucket"
    return "live_core_bucket"


def classify_signal(edge: float, strength: float) -> str:
    if strength < 0.30:
        return "avoid"
    if edge >= 0.12:
        return "actionable_long_yes"
    if edge >= 0.05:
        return "watch_long_yes"
    if edge <= -0.12:
        return "actionable_long_no"
    if edge <= -0.05:
        return "watch_long_no"
    return "no_edge"


def build_candidate_signals(oracle: Dict[str, object], market_probe: Dict[str, object]) -> List[Dict[str, object]]:
    scores = compute_weather_scores(oracle)
    peak_projection = estimate_peak_window_projection(oracle, scores)
    market_context = build_market_context(market_probe, peak_projection)
    current_max = peak_projection["current_max_so_far_c"]
    current_temp = peak_projection["current_temp_c"]
    invalidations = build_invalidations(oracle)

    candidates = []
    for market in market_probe["markets"]:
        entry_price = market["bestAsk"] if market["bestAsk"] is not None else market["yes_price"]
        market_price = safe_num(entry_price, market["yes_price"])
        if market["bracket_kind"] == "exact":
            fair_prob = projected_bucket_weight(market["bracket_value_c"], peak_projection, scores)
        elif market["bracket_kind"] == "le":
            threshold = market["bracket_high_c"]
            fair_prob = 1.0 if threshold >= peak_projection["projected_target_bucket_high"] else 0.0
            fair_prob = 0.15 if threshold == peak_projection["current_settlement_bucket_floor"] else fair_prob
        else:
            threshold = market["bracket_low_c"]
            fair_prob = 0.0 if threshold > peak_projection["projected_target_bucket_high"] + 1 else 0.06
        if market["bracket_kind"] == "exact":
            bucket = market["bracket_value_c"]
            core_low_bucket = market_context.get("core_low_bucket")
            core_high_bucket = market_context.get("core_high_bucket")
            market_peak_bucket = market_context.get("market_peak_bucket")
            if core_low_bucket is not None and bucket < core_low_bucket:
                fair_prob *= 0.10
            elif core_high_bucket is not None and bucket > core_high_bucket:
                fair_prob *= 0.25
            elif market_peak_bucket is not None and bucket == market_peak_bucket:
                fair_prob *= 1.05
        edge = fair_prob - market_price
        migration_bias = max(0.0, scores["continuation_score"] - scores["exhaustion_score"])
        signal_strength = clamp(abs(edge) * 2.0 + migration_bias * 0.65, 0.0, 1.0)
        candidates.append(
            {
                "bracket_label": market["bracket_label"],
                "market_slug": market["slug"],
                "bracket_kind": market["bracket_kind"],
                "yes_price": round(safe_num(market["yes_price"]), 4),
                "best_ask": None if market["bestAsk"] is None else round(safe_num(market["bestAsk"]), 4),
                "last_trade_price": None if market["lastTradePrice"] is None else round(safe_num(market["lastTradePrice"]), 4),
                "fair_probability": round(fair_prob, 4),
                "edge_vs_best_ask": round(edge, 4),
                "signal_strength": round(signal_strength, 4),
                "signal_action": classify_signal(edge, signal_strength),
                "bucket_state": describe_bucket_state(market, current_max, current_temp, peak_projection, market_context),
                "thesis": build_thesis(oracle, market, scores),
                "invalidations": invalidations,
            }
        )

    candidates.sort(key=lambda item: (item["signal_strength"], abs(item["edge_vs_best_ask"])), reverse=True)
    return candidates


def build_bucket_views(candidates: List[Dict[str, object]]) -> Dict[str, List[Dict[str, object]]]:
    exact = [item for item in candidates if item["bracket_kind"] == "exact"]
    dead = [item for item in exact if item["bucket_state"] in {"dead_bucket"}]
    lottery = [item for item in exact if item["bucket_state"] in {"lottery_bucket"}]
    live = [item for item in exact if item["bucket_state"] in {"current_settlement_bucket", "market_peak_bucket", "base_migration_bucket", "live_core_bucket", "upside_bucket"}]
    live.sort(key=exact_bucket_value)
    return {
        "dead_buckets": dead,
        "lottery_buckets": lottery,
        "live_buckets": live,
    }


def choose_base_and_upside(live_buckets: List[Dict[str, object]], peak_projection: Dict[str, float], market_context: Dict[str, object]) -> Dict[str, Dict[str, object]]:
    if not live_buckets:
        return {"base_case": None, "upside_case": None, "overpriced_case": None}

    base_target = peak_projection["projected_target_bucket_low"]
    base_candidates = [item for item in live_buckets if exact_bucket_value(item) == base_target]
    if not base_candidates and market_context.get("core_low_bucket") is not None:
        base_candidates = [item for item in live_buckets if exact_bucket_value(item) == market_context["core_low_bucket"]]
    base_case = base_candidates[0] if base_candidates else max(live_buckets, key=lambda item: item["fair_probability"])

    upside_candidates = [
        item
        for item in live_buckets
        if exact_bucket_value(item) > exact_bucket_value(base_case)
        and item["signal_action"] in {"watch_long_yes", "actionable_long_yes", "no_edge"}
    ]
    upside_case = min(upside_candidates, key=exact_bucket_value) if upside_candidates else None

    overpriced_candidates = [
        item for item in live_buckets if exact_bucket_value(item) >= exact_bucket_value(base_case) and item["signal_action"] in {"watch_long_no", "actionable_long_no"}
    ]
    overpriced_case = overpriced_candidates[0] if overpriced_candidates else None
    return {
        "base_case": base_case,
        "upside_case": upside_case,
        "overpriced_case": overpriced_case,
    }


def describe_signal_action(action: str) -> str:
    return {
        "avoid": "回避，优势太弱，不建议碰",
        "actionable_long_yes": "可执行，偏向买 Yes",
        "watch_long_yes": "继续观察，偏向 Yes",
        "actionable_long_no": "可执行，偏向买 No",
        "watch_long_no": "继续观察，偏向 No",
        "no_edge": "暂无明显优势，先观望",
    }.get(action, action)


def describe_bucket_state_label(state: str) -> str:
    return {
        "boundary_bucket": "边界桶，主要用于上下界对冲",
        "dead_bucket": "失效温度桶，达到概率很低",
        "lottery_bucket": "彩票桶，赔率可能高，但命中率偏低",
        "current_settlement_bucket": "当前结算桶，温度暂时落在这里",
        "market_peak_bucket": "市场主峰桶，市场最看好的主区间",
        "base_migration_bucket": "基础迁移桶，模型更偏向的下一目标区间",
        "upside_bucket": "上行桶，需要更强升温才有机会到达",
        "tail_bucket": "尾部桶，属于更极端的高温尾部",
        "live_core_bucket": "活跃核心桶，仍在重点观察范围内",
    }.get(state, state)


def describe_peak_timing_label(label: str) -> str:
    return {
        "peak_likely_passed": "多数模型认为峰值大概率已过",
        "near_peak": "多数模型认为已接近峰值",
        "late_rising_window": "多数模型认为仍处于升温后段",
        "still_rising_window": "多数模型认为仍有较明显升温窗口",
        "unknown": "模型峰值时段暂不明确",
    }.get(label, label)


def format_local_timestamp(value: object) -> str:
    if not value:
        return "--"
    text = str(value)
    return text.replace("T", " ")[:16]


def build_probability_comparison(result: Dict[str, object]) -> List[Dict[str, object]]:
    rows = []
    for item in result["all_markets"]:
        if item["bracket_kind"] != "exact":
            continue
        market_yes = item["yes_price"]
        edge_vs_yes = round(item["fair_probability"] - market_yes, 4)
        rows.append(
            {
                "bracket_label": item["bracket_label"],
                "bucket_state_label": describe_bucket_state_label(item["bucket_state"]),
                "model_probability": item["fair_probability"],
                "market_yes_price": market_yes,
                "edge_vs_market_yes": edge_vs_yes,
            }
        )
    rows.sort(
        key=lambda row: (
            abs(row["edge_vs_market_yes"]),
            row["model_probability"],
        ),
        reverse=True,
    )
    return rows


def build_signal_service(slug: str) -> Dict[str, object]:
    oracle = sanitize_for_json(build_oracle_result())
    market_probe = build_market_probe(slug)
    scores = compute_weather_scores(oracle)
    peak_projection = estimate_peak_window_projection(oracle, scores)
    market_context = build_market_context(market_probe, peak_projection)
    candidates = build_candidate_signals(oracle, market_probe)
    bucket_views = build_bucket_views(candidates)
    bucket_selection = choose_base_and_upside(bucket_views["live_buckets"], peak_projection, market_context)

    return {
        "generated_at_local": datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S %Z"),
        "market_event_slug": slug,
        "anchor_station": oracle["stationId"],
        "analysis_allowed": oracle["dataSufficiency"]["analysis_allowed"],
        "foehn_analysis_allowed": oracle["dataSufficiency"]["foehn_analysis_allowed"],
        "time_window_status": oracle["analysisContext"]["window_status"],
        "weather_scores": scores,
        "peak_window_projection": peak_projection,
        "market_context": market_context,
        "base_case_bucket": bucket_selection["base_case"],
        "upside_bucket": bucket_selection["upside_case"],
        "overpriced_bucket": bucket_selection["overpriced_case"],
        "live_buckets": bucket_views["live_buckets"],
        "dead_buckets": bucket_views["dead_buckets"],
        "lottery_buckets": bucket_views["lottery_buckets"],
        "top_signals": bucket_views["live_buckets"][:5],
        "all_markets": candidates,
        "probability_comparison": build_probability_comparison({"all_markets": candidates}),
        "market_shape": market_probe["market_shape"],
    }


def print_human_report(result: Dict[str, object]) -> None:
    print("=" * 76)
    print("慕尼黑天气信号报告")
    print(f"生成时间(当地): {result['generated_at_local']}")
    print(
        f"锚点站={result['anchor_station']} | 是否允许分析={result['analysis_allowed']} | "
        f"是否允许焚风分析={result['foehn_analysis_allowed']} | 时间窗口状态={result['time_window_status']}"
    )
    proj = result["peak_window_projection"]
    print(
        "峰值窗口判断: "
        f"当前温度={proj['current_temp_c']}C | 当前最高={proj['current_max_so_far_c']}C | "
        f"预计还能升温={proj['projected_additional_warming_low_c']}C 到 {proj['projected_additional_warming_high_c']}C"
    )
    print(
        "多模型峰值时段: "
        f"{format_local_timestamp(proj['peak_window_start'])} 到 {format_local_timestamp(proj['peak_window_end'])} | "
        f"中位剩余时间={proj['hours_to_peak_anchor']}小时 | "
        f"一致性={proj['model_consensus_score']} | "
        f"{describe_peak_timing_label(proj['peak_timing_label'])}"
    )
    if proj["ensemble_members"]:
        for member in proj["ensemble_members"]:
            print(
                f"  {member['model_label']}: 峰值时间={format_local_timestamp(member['model_peak_time'])} | "
                f"剩余={round(safe_num(member['time_to_model_peak']), 2)}小时 | "
                f"剩余升温={round(safe_num(member['remaining_model_warming']), 2)}C"
            )
    scores = result["weather_scores"]
    print(
        "天气评分: "
        f"延续分={scores['continuation_score']} | 衰竭分={scores['exhaustion_score']} | "
        f"净优势={scores['net_edge_score']} | 模型可信度={scores['model_trust_score']}"
    )
    print(
        "温度桶路径: "
        f"当前结算桶={proj['current_settlement_bucket_floor']}C | "
        f"基础目标桶={proj['projected_target_bucket_low']}C | "
        f"上行目标桶={proj['projected_target_bucket_high']}C | "
        f"3小时内是否接近峰值={proj['within_peak_window_3h']}"
    )
    market = result["market_context"]
    print(
        "市场核心区: "
        f"市场主峰={market['market_peak_bucket']}C | "
        f"次高关注={market['market_secondary_bucket']}C | "
        f"核心范围={market['core_low_bucket']}C 到 {market['core_high_bucket']}C"
    )
    print("=" * 76)
    print("说明: 以下只展示模型概率与市场 Yes 价格的对比，不直接给出买卖建议。")
    dead_labels = [item["bracket_label"] for item in result["dead_buckets"]]
    if dead_labels:
        print(f"失效温度桶: {', '.join(dead_labels)}")
    lottery_labels = [item["bracket_label"] for item in result["lottery_buckets"]]
    if lottery_labels:
        print(f"彩票温度桶: {', '.join(lottery_labels)}")
    print("-" * 76)
    print("概率桶对比")
    printed_rows = 0
    for row in result["probability_comparison"]:
        if abs(row["edge_vs_market_yes"]) < 0.0001:
            continue
        printed_rows += 1
        print(
            f"{row['bracket_label']:>6} | 状态={row['bucket_state_label']} | "
            f"模型概率={row['model_probability']:.4f} | 市场Yes={row['market_yes_price']:.4f} | "
            f"Edge={row['edge_vs_market_yes']:+.4f}"
        )
    if printed_rows == 0:
        print("当前没有明显 edge 的温度桶。")
    print("-" * 76)
    print("解读提示")
    print("模型概率: 这套天气模型给该温度桶的估计概率。")
    print("市场Yes: 来自 Polymarket 的 Yes 价格。")
    print("Edge: 用 模型概率 - 市场Yes 计算；为正表示模型认为仍有价值，为负表示市场更乐观。")


def main():
    parser = argparse.ArgumentParser(description="Munich weather market signal service prototype.")
    parser.add_argument("--slug", default=MARKET_EVENT_SLUG)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    try:
        result = build_signal_service(args.slug)
    except requests.exceptions.RequestException as exc:
        error_payload = {
            "error": "network_error",
            "message": "抓取外部天气或市场数据失败，请检查当前网络、代理或目标站点是否可访问。",
            "details": str(exc),
        }
        if args.json:
            print(json.dumps(error_payload, ensure_ascii=False))
            return
        print("运行失败：抓取外部天气或市场数据失败。")
        print("请检查当前网络、代理配置，或稍后重试。")
        print(f"详细信息: {exc}")
        return
    except Exception as exc:
        error_payload = {
            "error": "runtime_error",
            "message": "脚本运行过程中出现未处理异常。",
            "details": str(exc),
        }
        if args.json:
            print(json.dumps(error_payload, ensure_ascii=False))
            return
        print("运行失败：脚本执行过程中出现异常。")
        print(f"详细信息: {exc}")
        raise

    if args.json:
        print(json.dumps(result, ensure_ascii=False))
        return
    print_human_report(result)


if __name__ == "__main__":
    main()
