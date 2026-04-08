import argparse
import json
import math
import os
import sys
from datetime import datetime, timezone
from typing import Dict, List


CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

from munich_polymarket_probe import build_probe as build_market_probe
from munich_v2 import build_result as build_oracle_result
from munich_v2 import sanitize_for_json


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
    current_bucket = math.floor(current_max)
    low_target_bucket = math.floor(current_max + low_gain)
    high_target_bucket = math.floor(current_max + high_gain)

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
        thesis.append("EDDM recent 1h warming remains positive")
    if safe_num(station.get("spread_now")) >= 5:
        thesis.append("EDDM spread remains supportive of continued dry mixing")
    if safe_num(core.get("temp_trend_60m_mean")) > 0:
        thesis.append("Core DWD plain stations are still warming")
    if oracle["facts"]["neighborStates"]["foehnSignalState"]["signal"] == "supportive":
        thesis.append("Alpine/Foehn layer adds a secondary supportive tailwind")
    if market["bracket_kind"] == "exact":
        thesis.append(f"Signal is evaluated for the exact {market['bracket_value_c']}C settlement bucket")
    elif market["bracket_kind"] == "le":
        thesis.append("This is the lower-bound bucket, useful as an exhaustion hedge")
    elif market["bracket_kind"] == "ge":
        thesis.append("This is the upper-tail bucket, only attractive if continuation is unusually strong")
    if not thesis:
        thesis.append("No strong physical support is present, this market is mostly a monitoring candidate")
    return thesis[:4]


def build_invalidations(oracle: Dict[str, object]) -> List[str]:
    station = oracle["facts"]["stationState"]
    invalidations = []
    if safe_num(station.get("warming_rate_1h")) > 0:
        invalidations.append("EDDM warming_rate_1h flips to 0 or below")
    if safe_num(station.get("spread_change_60m")) >= 0:
        invalidations.append("EDDM spread_change_60m turns negative")
    invalidations.append("Core DWD plain station temp_trend_60m_mean turns negative")
    invalidations.append("analysisContext.window_status degrades while next bracket is still unmet")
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
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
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
        "market_shape": market_probe["market_shape"],
    }


def print_human_report(result: Dict[str, object]) -> None:
    print("=" * 76)
    print("Munich Signal Service")
    print(f"generated_at_utc: {result['generated_at_utc']}")
    print(
        f"anchor={result['anchor_station']} | analysis_allowed={result['analysis_allowed']} | "
        f"foehn_allowed={result['foehn_analysis_allowed']} | window={result['time_window_status']}"
    )
    proj = result["peak_window_projection"]
    print(
        "peak window: "
        f"current={proj['current_temp_c']}C | current_max={proj['current_max_so_far_c']}C | "
        f"add_warming={proj['projected_additional_warming_low_c']}C to {proj['projected_additional_warming_high_c']}C | "
        f"peak_in={proj['hours_to_peak_anchor']}h"
    )
    scores = result["weather_scores"]
    print(
        "scores: "
        f"continuation={scores['continuation_score']} | exhaustion={scores['exhaustion_score']} | "
        f"net={scores['net_edge_score']} | model_trust={scores['model_trust_score']}"
    )
    print(
        "bucket path: "
        f"current={proj['current_settlement_bucket_floor']}C | "
        f"base_migration={proj['projected_target_bucket_low']}C | "
        f"upside={proj['projected_target_bucket_high']}C | "
        f"within_peak_3h={proj['within_peak_window_3h']}"
    )
    market = result["market_context"]
    print(
        "market core: "
        f"peak={market['market_peak_bucket']}C | "
        f"secondary={market['market_secondary_bucket']}C | "
        f"core={market['core_low_bucket']}C to {market['core_high_bucket']}C"
    )
    print("=" * 76)
    if result["base_case_bucket"]:
        base = result["base_case_bucket"]
        print(
            f"Base migration bucket: {base['bracket_label']} | fair={base['fair_probability']:.3f} | "
            f"ask={base['best_ask']} | action={base['signal_action']}"
        )
    if result["upside_bucket"]:
        upside = result["upside_bucket"]
        print(
            f"Upside bucket   : {upside['bracket_label']} | fair={upside['fair_probability']:.3f} | "
            f"ask={upside['best_ask']} | action={upside['signal_action']}"
        )
    if result["overpriced_bucket"]:
        rich = result["overpriced_bucket"]
        print(
            f"Overpriced bucket: {rich['bracket_label']} | fair={rich['fair_probability']:.3f} | "
            f"ask={rich['best_ask']} | action={rich['signal_action']}"
        )
    dead_labels = [item["bracket_label"] for item in result["dead_buckets"]]
    if dead_labels:
        print(f"Dead buckets    : {', '.join(dead_labels)}")
    lottery_labels = [item["bracket_label"] for item in result["lottery_buckets"]]
    if lottery_labels:
        print(f"Lottery buckets : {', '.join(lottery_labels)}")
    print("-" * 76)
    print("Live bucket view")
    for signal in result["live_buckets"][:6]:
        print(
            f"{signal['bracket_label']:>6} | state={signal['bucket_state']} | action={signal['signal_action']} | "
            f"fair={signal['fair_probability']:.4f} | ask={signal['best_ask']} | "
            f"edge={signal['edge_vs_best_ask']:+.4f} | strength={signal['signal_strength']:.4f}"
        )
        if signal["thesis"]:
            print(f"  thesis: {signal['thesis'][0]}")


def main():
    parser = argparse.ArgumentParser(description="Munich weather market signal service prototype.")
    parser.add_argument("--slug", default=MARKET_EVENT_SLUG)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    result = build_signal_service(args.slug)
    if args.json:
        print(json.dumps(result, ensure_ascii=False))
        return
    print_human_report(result)


if __name__ == "__main__":
    main()
