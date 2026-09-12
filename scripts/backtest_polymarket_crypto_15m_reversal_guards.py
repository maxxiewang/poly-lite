#!/usr/bin/env python3
"""Offline replay for guarded ETH 15m bidirectional reversals.

This is an experiment only.  It models a normal first entry and a stricter
second (reversal) entry.  The local input is one-minute CLOB price history:
it can test a 60-second-or-longer confirmation proxy, but cannot establish a
five-second quote hold, executable BBO, depth, latency or actual FAK fills.
"""

from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import backtest_polymarket_crypto_15m_threshold_grid as fixed


ACTION_FIELDS = [
    "asset", "event_slug", "window_start_utc", "initial_threshold_cents", "reverse_threshold_cents",
    "reversal_delay_seconds", "reversal_cutoff_minute", "outcome", "entry_kind", "entry_time_utc",
    "entry_elapsed_minutes", "entry_observed_price_cents", "assumed_entry_price_cents",
    "opposite_outcome_closed", "exit_time_utc", "exit_observed_price_cents", "status", "won",
    "settlement_only_net_pnl_cents", "observed_exit_net_pnl_cents", "haircut_20c_exit_net_pnl_cents",
]
SUMMARY_FIELDS = [
    "asset", "initial_threshold_cents", "reverse_threshold_cents", "reversal_delay_seconds",
    "reversal_cutoff_minute", "total_markets", "markets_with_entry", "buy_count", "reverse_buy_count",
    "sell_count", "ambiguous_initial_ties", "settlement_only_net_pnl_usd", "observed_exit_net_pnl_usd",
    "haircut_20c_exit_net_pnl_usd", "observed_exit_net_pnl_usd_per_day",
    "haircut_20c_exit_net_pnl_usd_per_day", "negative_observed_exit_markets",
    "worst_observed_exit_market_pnl_usd", "p05_observed_exit_market_pnl_usd",
    "negative_haircut_20c_exit_markets", "worst_haircut_20c_exit_market_pnl_usd",
    "p05_haircut_20c_exit_market_pnl_usd",
]


def fee(price: float, fees_enabled: bool) -> float:
    return fixed.fee_cents(price, fees_enabled) / 100


def fresh_market_points(
    event: dict[str, str], histories: dict[tuple[str, str, str], list[tuple[int, float]]],
    window_start: int, max_staleness_seconds: int,
) -> tuple[dict[str, tuple[int, float]], dict[str, list[tuple[int, float]]]] | None:
    current: dict[str, tuple[int, float]] = {}
    points_by_outcome: dict[str, list[tuple[int, float]]] = {}
    for outcome, field in (("Up", "up_token_id"), ("Down", "down_token_id")):
        points = histories.get((event["asset"], event["event_slug"], event.get(field, "")), [])
        point = fixed.latest_point(points, window_start, max_staleness_seconds)
        if point is None:
            return None
        current[outcome] = point
        points_by_outcome[outcome] = points
    return current, points_by_outcome


def replay_event(
    event: dict[str, str], histories: dict[tuple[str, str, str], list[tuple[int, float]]], *,
    start_minute: float, end_minute: float, initial_threshold_cents: int,
    reverse_threshold_cents: int, reversal_delay_seconds: int, reversal_cutoff_minute: float,
    max_staleness_seconds: int,
) -> tuple[list[dict[str, Any]], Counter[str]]:
    """Replay one market with threshold-filled buys and two marked exit models."""
    metrics: Counter[str] = Counter()
    if event.get("status") != "ready" or not event.get("winning_outcome"):
        metrics["invalid_event"] += 1
        return [], metrics
    try:
        event_start = int(datetime.fromisoformat(event["window_start_utc"]).timestamp())
    except (KeyError, ValueError):
        metrics["invalid_event"] += 1
        return [], metrics
    window_start = event_start + round(start_minute * 60)
    window_end = event_start + round(end_minute * 60)
    reverse_cutoff = event_start + round(reversal_cutoff_minute * 60)
    loaded = fresh_market_points(event, histories, window_start, max_staleness_seconds)
    if loaded is None:
        metrics["missing_fresh_price"] += 1
        return [], metrics
    current, points_by_outcome = loaded
    initial_threshold = initial_threshold_cents / 100
    reverse_threshold = reverse_threshold_cents / 100
    fees_enabled = fixed.truthy(event.get("fees_enabled"))
    initial_armed = {outcome for outcome, (_, price) in current.items() if price < initial_threshold}
    used: set[str] = set()
    active: dict[str, Any] | None = None
    reverse_armed = False
    reverse_pending_since: int | None = None
    actions: list[dict[str, Any]] = []
    updates: dict[int, list[tuple[str, float]]] = defaultdict(list)
    for outcome, points in points_by_outcome.items():
        for timestamp, price in points:
            if window_start < timestamp < window_end:
                updates[timestamp].append((outcome, price))

    def add_entry(outcome: str, timestamp: int, observed: float, entry_kind: str, assumed_price: float) -> dict[str, Any]:
        entry = {
            "asset": event["asset"], "event_slug": event["event_slug"], "window_start_utc": event["window_start_utc"],
            "initial_threshold_cents": initial_threshold_cents, "reverse_threshold_cents": reverse_threshold_cents,
            "reversal_delay_seconds": reversal_delay_seconds, "reversal_cutoff_minute": reversal_cutoff_minute,
            "outcome": outcome, "entry_kind": entry_kind,
            "entry_time_utc": datetime.fromtimestamp(timestamp, timezone.utc).isoformat(),
            "entry_elapsed_minutes": round((timestamp - event_start) / 60, 4),
            "entry_observed_price_cents": round(observed * 100, 4),
            "assumed_entry_price_cents": round(assumed_price * 100, 4),
            "opposite_outcome_closed": "", "exit_time_utc": "", "exit_observed_price_cents": "",
            "status": "open", "won": str(outcome == event["winning_outcome"]).lower(),
            "settlement_only_net_pnl_cents": "", "observed_exit_net_pnl_cents": "",
            "haircut_20c_exit_net_pnl_cents": "", "_entry_timestamp": timestamp,
            "_assumed_price": assumed_price,
        }
        actions.append(entry)
        return entry

    for timestamp in sorted(updates):
        if any(timestamp - point[0] > max_staleness_seconds for point in current.values()):
            continue
        if active is None:
            candidates: list[tuple[str, float]] = []
            for outcome, price in updates[timestamp]:
                previous = current[outcome][1]
                if outcome not in used and outcome in initial_armed and previous < initial_threshold <= price:
                    candidates.append((outcome, price))
                if outcome not in used and price < initial_threshold:
                    initial_armed.add(outcome)
                current[outcome] = (timestamp, price)
            if len(candidates) > 1:
                metrics["ambiguous_initial_ties"] += 1
                continue
            if not candidates:
                continue
            outcome, observed = candidates[0]
            used.add(outcome)
            active = add_entry(outcome, timestamp, observed, "initial", initial_threshold)
            metrics["buy_count"] += 1
            opposite = "Down" if outcome == "Up" else "Up"
            reverse_armed = current[opposite][1] < reverse_threshold
            reverse_pending_since = None
            continue

        opposite = "Down" if active["outcome"] == "Up" else "Up"
        if opposite in used:
            for outcome, price in updates[timestamp]:
                current[outcome] = (timestamp, price)
            continue
        for outcome, price in updates[timestamp]:
            previous = current[outcome][1]
            current[outcome] = (timestamp, price)
            if outcome != opposite:
                continue
            if price < reverse_threshold:
                reverse_armed = True
                reverse_pending_since = None
            elif reverse_armed and previous < reverse_threshold <= price:
                reverse_pending_since = timestamp

        reverse_price = current[opposite][1]
        ready = (
            reverse_pending_since is not None
            and reverse_price >= reverse_threshold
            and timestamp >= active["_entry_timestamp"] + reversal_delay_seconds
            and timestamp <= reverse_cutoff
        )
        if not ready:
            continue

        old = active
        exit_timestamp, exit_observed = current[old["outcome"]]
        old["opposite_outcome_closed"] = opposite
        old["exit_time_utc"] = datetime.fromtimestamp(exit_timestamp, timezone.utc).isoformat()
        old["exit_observed_price_cents"] = round(exit_observed * 100, 4)
        old["status"] = "closed_by_guarded_reversal"
        entry_price = old["_assumed_price"]
        old["observed_exit_net_pnl_cents"] = round(
            (exit_observed - entry_price - fee(entry_price, fees_enabled) - fee(exit_observed, fees_enabled)) * 100, 4,
        )
        haircut_exit = max(.01, exit_observed - .20)
        old["haircut_20c_exit_net_pnl_cents"] = round(
            (haircut_exit - entry_price - fee(entry_price, fees_enabled) - fee(haircut_exit, fees_enabled)) * 100, 4,
        )
        old["settlement_only_net_pnl_cents"] = ""
        used.add(opposite)
        active = add_entry(opposite, timestamp, reverse_price, "reversal", reverse_threshold)
        metrics["buy_count"] += 1
        metrics["reverse_buy_count"] += 1
        metrics["sell_count"] += 1
        reverse_pending_since = None

    if active is not None:
        price = active["_assumed_price"]
        payout = 1 if active["outcome"] == event["winning_outcome"] else 0
        pnl = round((payout - price - fee(price, fees_enabled)) * 100, 4)
        active["status"] = "settled"
        active["settlement_only_net_pnl_cents"] = pnl
        active["observed_exit_net_pnl_cents"] = pnl
        active["haircut_20c_exit_net_pnl_cents"] = pnl
    if actions:
        metrics["markets_with_entry"] += 1
    for action in actions:
        action.pop("_entry_timestamp", None)
        action.pop("_assumed_price", None)
    return actions, metrics


def number(row: dict[str, Any], name: str) -> float:
    value = row.get(name)
    return 0.0 if value in (None, "") else float(value)


def summarize(rows: list[dict[str, Any]], metrics: Counter[str], *, asset: str, total_markets: int,
              initial_threshold_cents: int, reverse_threshold_cents: int, reversal_delay_seconds: int,
              reversal_cutoff_minute: float, days: int) -> dict[str, Any]:
    settlement = sum(number(row, "settlement_only_net_pnl_cents") for row in rows) / 100
    observed = sum(number(row, "observed_exit_net_pnl_cents") for row in rows) / 100
    haircut = sum(number(row, "haircut_20c_exit_net_pnl_cents") for row in rows) / 100
    by_market: dict[str, dict[str, float]] = defaultdict(lambda: {"observed": 0.0, "haircut": 0.0})
    for row in rows:
        by_market[row["event_slug"]]["observed"] += number(row, "observed_exit_net_pnl_cents") / 100
        by_market[row["event_slug"]]["haircut"] += number(row, "haircut_20c_exit_net_pnl_cents") / 100
    observed_market_pnls = sorted(value["observed"] for value in by_market.values())
    haircut_market_pnls = sorted(value["haircut"] for value in by_market.values())
    def p05(values: list[float]) -> float:
        return values[max(0, (len(values) - 1) // 20)] if values else 0.0
    return {
        "asset": asset, "initial_threshold_cents": initial_threshold_cents,
        "reverse_threshold_cents": reverse_threshold_cents, "reversal_delay_seconds": reversal_delay_seconds,
        "reversal_cutoff_minute": reversal_cutoff_minute, "total_markets": total_markets,
        "markets_with_entry": metrics["markets_with_entry"], "buy_count": metrics["buy_count"],
        "reverse_buy_count": metrics["reverse_buy_count"], "sell_count": metrics["sell_count"],
        "ambiguous_initial_ties": metrics["ambiguous_initial_ties"],
        "settlement_only_net_pnl_usd": round(settlement, 4), "observed_exit_net_pnl_usd": round(observed, 4),
        "haircut_20c_exit_net_pnl_usd": round(haircut, 4),
        "observed_exit_net_pnl_usd_per_day": round(observed / days, 4),
        "haircut_20c_exit_net_pnl_usd_per_day": round(haircut / days, 4),
        "negative_observed_exit_markets": sum(value < 0 for value in observed_market_pnls),
        "worst_observed_exit_market_pnl_usd": round(min(observed_market_pnls, default=0.0), 4),
        "p05_observed_exit_market_pnl_usd": round(p05(observed_market_pnls), 4),
        "negative_haircut_20c_exit_markets": sum(value < 0 for value in haircut_market_pnls),
        "worst_haircut_20c_exit_market_pnl_usd": round(min(haircut_market_pnls, default=0.0), 4),
        "p05_haircut_20c_exit_market_pnl_usd": round(p05(haircut_market_pnls), 4),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("output/crypto/15m/raw"))
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--experiment-key", required=True)
    parser.add_argument("--days", type=int, default=60)
    parser.add_argument("--assets", type=fixed.parse_assets, default=["ETH"])
    parser.add_argument("--start-minute", type=float, default=13)
    parser.add_argument("--end-minute", type=float, default=15)
    parser.add_argument("--initial-threshold-cents", type=int, default=75)
    parser.add_argument("--reverse-threshold-cents", type=int, default=75)
    parser.add_argument("--reversal-delay-seconds", type=int, default=0)
    parser.add_argument("--reversal-cutoff-minute", type=float, default=15)
    parser.add_argument("--max-staleness-seconds", type=int, default=90)
    parser.add_argument("--event-start-utc", help="inclusive ISO-8601 event-start filter")
    parser.add_argument("--event-end-utc", help="exclusive ISO-8601 event-start filter")
    args = parser.parse_args()
    if args.days < 1 or not 1 <= args.start_minute < args.end_minute <= 15:
        parser.error("invalid window")
    if not 1 <= args.initial_threshold_cents <= 99 or not 1 <= args.reverse_threshold_cents <= 99:
        parser.error("invalid threshold")
    if args.reversal_delay_seconds < 0 or not args.start_minute <= args.reversal_cutoff_minute <= args.end_minute:
        parser.error("invalid reversal guard")
    try:
        event_start_filter = datetime.fromisoformat(args.event_start_utc).timestamp() if args.event_start_utc else None
        event_end_filter = datetime.fromisoformat(args.event_end_utc).timestamp() if args.event_end_utc else None
    except ValueError as exc:
        parser.error(f"invalid event time filter: {exc}")
    if event_start_filter is not None and event_end_filter is not None and event_start_filter >= event_end_filter:
        parser.error("event-start-utc must be before event-end-utc")
    events_path, prices_path, metadata_path = fixed.input_paths(args.data_dir, args.days)
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    assets = set(args.assets)
    events = [event for event in fixed.read_rows(events_path) if event.get("asset") in assets]
    if event_start_filter is not None or event_end_filter is not None:
        def selected(event: dict[str, str]) -> bool:
            try:
                timestamp = datetime.fromisoformat(event["window_start_utc"]).timestamp()
            except (KeyError, ValueError):
                return False
            return (event_start_filter is None or timestamp >= event_start_filter) and (event_end_filter is None or timestamp < event_end_filter)
        events = [event for event in events if selected(event)]
    histories = fixed.load_histories(prices_path, assets)
    rows: list[dict[str, Any]] = []
    metrics_by_asset: dict[str, Counter[str]] = defaultdict(Counter)
    total_by_asset = Counter(event["asset"] for event in events)
    for event in events:
        event_rows, metrics = replay_event(
            event, histories, start_minute=args.start_minute, end_minute=args.end_minute,
            initial_threshold_cents=args.initial_threshold_cents, reverse_threshold_cents=args.reverse_threshold_cents,
            reversal_delay_seconds=args.reversal_delay_seconds, reversal_cutoff_minute=args.reversal_cutoff_minute,
            max_staleness_seconds=args.max_staleness_seconds,
        )
        rows.extend(event_rows)
        metrics_by_asset[event["asset"]].update(metrics)
    summary = [summarize(
        [row for row in rows if row["asset"] == asset], metrics_by_asset[asset], asset=asset,
        total_markets=total_by_asset[asset], initial_threshold_cents=args.initial_threshold_cents,
        reverse_threshold_cents=args.reverse_threshold_cents, reversal_delay_seconds=args.reversal_delay_seconds,
        reversal_cutoff_minute=args.reversal_cutoff_minute, days=args.days,
    ) for asset in args.assets]
    if len(args.assets) > 1:
        summary.append(summarize(
            rows, sum((metrics_by_asset[asset] for asset in args.assets), Counter()), asset="ALL", total_markets=len(events),
            initial_threshold_cents=args.initial_threshold_cents, reverse_threshold_cents=args.reverse_threshold_cents,
            reversal_delay_seconds=args.reversal_delay_seconds, reversal_cutoff_minute=args.reversal_cutoff_minute,
            days=args.days,
        ))
    label = f"assets{'-'.join(args.assets).lower()}_i{args.initial_threshold_cents}_r{args.reverse_threshold_cents}_d{args.reversal_delay_seconds}_c{args.reversal_cutoff_minute:g}_last_{args.days}_days"
    args.output_dir.mkdir(parents=True, exist_ok=True)
    actions_path = args.output_dir / f"guarded_reversal_actions_{label}.csv"
    summary_path = args.output_dir / f"guarded_reversal_summary_{label}.csv"
    report_path = args.output_dir / f"guarded_reversal_metadata_{label}.json"
    fixed.write_csv(actions_path, ACTION_FIELDS, rows)
    fixed.write_csv(summary_path, SUMMARY_FIELDS, summary)
    report_path.write_text(json.dumps({
        "study": "ETH 15m guarded bidirectional reversal sensitivity replay",
        "experiment_key": args.experiment_key, "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "input_window": metadata.get("window"), "assets": args.assets,
        "rule": "First entry: arm below initial H, then first up-cross. Reversal: after that actual-model entry timestamp, the opposite direction must first be below reversal H, cross it, remain at/above it until delay expires, and be no later than the cutoff. One entry per direction.",
        "entry_model": "Every BUY fills exactly at its applicable threshold for one share; fees follow 0.07*p*(1-p) when enabled.",
        "exit_models": {"observed": "Close at the observed historical price (optimistic mark only).", "haircut_20c": "Close at max(1c, observed price - 20c); sensitivity only, assumes a full fill."},
        "historical_data_limit": "One-minute price history; cannot validate a sub-minute delay, BBO/spread/depth, latency, actual FAK fills or partial fills.",
        "parameters": {"start_minute": args.start_minute, "end_minute": args.end_minute,
                       "initial_threshold_cents": args.initial_threshold_cents,
                       "reverse_threshold_cents": args.reverse_threshold_cents,
                       "reversal_delay_seconds": args.reversal_delay_seconds,
                       "reversal_cutoff_minute": args.reversal_cutoff_minute,
                       "max_staleness_seconds": args.max_staleness_seconds,
                       "event_start_utc": args.event_start_utc, "event_end_utc": args.event_end_utc},
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"actions_output": str(actions_path.resolve()), "summary_output": str(summary_path.resolve()),
                      "metadata_output": str(report_path.resolve()), "actions": len(rows)}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
