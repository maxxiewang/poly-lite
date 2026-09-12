#!/usr/bin/env python3
"""Offline BTC/ETH 15m contrarian-rebound experiment.

When the normal high-side signal crosses its production threshold (BTC 12m/
70c; ETH 13m/75c), this experiment buys the opposite, low-priced outcome
instead.  It then sells on a rebound target or a lower stop, otherwise it
settles.  This is research-only and never shares production claims or state.

The data is minute-level price history, not historical BBO/depth/fill data.
Barrier fills are therefore idealized and the 20c haircut is only a severe
SELL sensitivity, not a claim about executable FAK fills.
"""

from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import backtest_polymarket_crypto_15m_threshold_grid as fixed


CONFIG = {
    "BTC": {"start_minute": 12.0, "high_threshold_cents": 70, "max_low_entry_cents": 30},
    "ETH": {"start_minute": 13.0, "high_threshold_cents": 75, "max_low_entry_cents": 25},
}
ACTION_FIELDS = [
    "asset", "event_slug", "window_start_utc", "high_threshold_cents", "max_low_entry_cents",
    "take_profit_multiple", "stop_multiple", "high_signal_outcome", "entry_outcome", "entry_time_utc",
    "entry_elapsed_minutes", "entry_observed_price_cents", "exit_kind", "exit_time_utc",
    "exit_trigger_price_cents", "winning_outcome", "won", "net_pnl_cents", "haircut_20c_net_pnl_cents",
]
SUMMARY_FIELDS = [
    "asset", "high_threshold_cents", "max_low_entry_cents", "take_profit_multiple", "stop_multiple",
    "total_markets", "high_crosses", "eligible_low_entries", "take_profit_exits", "stop_exits", "settled",
    "win_count", "net_pnl_usd", "haircut_20c_net_pnl_usd", "net_pnl_usd_per_day",
    "haircut_20c_net_pnl_usd_per_day", "negative_markets", "worst_market_pnl_usd",
]


def parse_float_grid(value: str, *, allow_zero: bool) -> list[float]:
    try:
        items = [float(item.strip()) for item in value.split(",") if item.strip()]
    except ValueError as exc:
        raise argparse.ArgumentTypeError("must be comma-separated numbers") from exc
    lower = 0 if allow_zero else 1
    if not items or any(item < lower or item > 10 for item in items):
        raise argparse.ArgumentTypeError("contains an invalid value")
    return sorted(set(items))


def fee(price: float, fees_enabled: bool) -> float:
    return fixed.fee_cents(price, fees_enabled) / 100


def event_points(event: dict[str, str], histories: dict[tuple[str, str, str], list[tuple[int, float]]],
                 start: int, max_staleness_seconds: int) -> tuple[dict[str, tuple[int, float]], dict[str, list[tuple[int, float]]]] | None:
    current: dict[str, tuple[int, float]] = {}
    all_points: dict[str, list[tuple[int, float]]] = {}
    for outcome, field in (("Up", "up_token_id"), ("Down", "down_token_id")):
        points = histories.get((event["asset"], event["event_slug"], event.get(field, "")), [])
        latest = fixed.latest_point(points, start, max_staleness_seconds)
        if latest is None:
            return None
        current[outcome] = latest
        all_points[outcome] = points
    return current, all_points


def replay_event(event: dict[str, str], histories: dict[tuple[str, str, str], list[tuple[int, float]]], *,
                 take_profit_multiple: float, stop_multiple: float, max_staleness_seconds: int,
                 ignore_fees: bool = False) -> tuple[dict[str, Any] | None, Counter[str]]:
    metrics: Counter[str] = Counter()
    asset = event.get("asset", "")
    config = CONFIG.get(asset)
    if config is None or event.get("status") != "ready" or not event.get("winning_outcome"):
        metrics["invalid_event"] += 1
        return None, metrics
    try:
        event_start = int(datetime.fromisoformat(event["window_start_utc"]).timestamp())
    except (KeyError, ValueError):
        metrics["invalid_event"] += 1
        return None, metrics
    start = event_start + round(config["start_minute"] * 60)
    end = event_start + 900
    loaded = event_points(event, histories, start, max_staleness_seconds)
    if loaded is None:
        metrics["missing_fresh_price"] += 1
        return None, metrics
    current, points_by_outcome = loaded
    threshold = config["high_threshold_cents"] / 100
    max_low_entry = config["max_low_entry_cents"] / 100
    fees_enabled = fixed.truthy(event.get("fees_enabled")) and not ignore_fees
    armed = {outcome for outcome, (_, price) in current.items() if price < threshold}
    updates: dict[int, list[tuple[str, float]]] = defaultdict(list)
    for outcome, points in points_by_outcome.items():
        for timestamp, price in points:
            if start < timestamp < end:
                updates[timestamp].append((outcome, price))
    entry: dict[str, Any] | None = None
    for timestamp in sorted(updates):
        if any(timestamp - point[0] > max_staleness_seconds for point in current.values()):
            continue
        candidates: list[tuple[str, float]] = []
        for outcome, price in updates[timestamp]:
            previous = current[outcome][1]
            if outcome in armed and previous < threshold <= price:
                candidates.append((outcome, price))
            if price < threshold:
                armed.add(outcome)
            current[outcome] = (timestamp, price)
        if entry is None:
            if len(candidates) > 1:
                metrics["ambiguous_high_cross"] += 1
                continue
            if not candidates:
                continue
            high_outcome, _ = candidates[0]
            metrics["high_crosses"] += 1
            low_outcome = "Down" if high_outcome == "Up" else "Up"
            low_price = current[low_outcome][1]
            if low_price > max_low_entry:
                metrics["low_price_above_cap"] += 1
                continue
            entry = {
                "asset": asset, "event_slug": event["event_slug"], "window_start_utc": event["window_start_utc"],
                "high_threshold_cents": config["high_threshold_cents"], "max_low_entry_cents": config["max_low_entry_cents"],
                "take_profit_multiple": take_profit_multiple, "stop_multiple": stop_multiple,
                "high_signal_outcome": high_outcome, "entry_outcome": low_outcome,
                "entry_time_utc": datetime.fromtimestamp(timestamp, timezone.utc).isoformat(),
                "entry_elapsed_minutes": round((timestamp - event_start) / 60, 4),
                "entry_observed_price_cents": round(low_price * 100, 4), "exit_kind": "",
                "exit_time_utc": "", "exit_trigger_price_cents": "", "winning_outcome": event["winning_outcome"],
                "won": str(low_outcome == event["winning_outcome"]).lower(), "net_pnl_cents": "",
                "haircut_20c_net_pnl_cents": "", "_entry_price": low_price,
            }
            metrics["eligible_low_entries"] += 1
            continue
        low_price = current[entry["entry_outcome"]][1]
        entry_price = entry["_entry_price"]
        target_price = min(.99, entry_price * take_profit_multiple) if take_profit_multiple > 0 else None
        stop_price = entry_price * stop_multiple if stop_multiple > 0 else None
        exit_kind = ""
        exit_price = 0.0
        if target_price is not None and low_price >= target_price:
            exit_kind, exit_price = "take_profit", target_price
            metrics["take_profit_exits"] += 1
        elif stop_price is not None and low_price <= stop_price:
            exit_kind, exit_price = "stop", stop_price
            metrics["stop_exits"] += 1
        if exit_kind:
            entry["exit_kind"] = exit_kind
            entry["exit_time_utc"] = datetime.fromtimestamp(timestamp, timezone.utc).isoformat()
            entry["exit_trigger_price_cents"] = round(exit_price * 100, 4)
            entry["net_pnl_cents"] = round((exit_price - entry_price - fee(entry_price, fees_enabled) - fee(exit_price, fees_enabled)) * 100, 4)
            haircut_exit = max(.01, exit_price - .20)
            entry["haircut_20c_net_pnl_cents"] = round((haircut_exit - entry_price - fee(entry_price, fees_enabled) - fee(haircut_exit, fees_enabled)) * 100, 4)
            entry.pop("_entry_price", None)
            return entry, metrics

    if entry is None:
        return None, metrics
    entry_price = entry["_entry_price"]
    payout = 1 if entry["entry_outcome"] == event["winning_outcome"] else 0
    pnl = round((payout - entry_price - fee(entry_price, fees_enabled)) * 100, 4)
    entry["exit_kind"] = "settlement"
    entry["net_pnl_cents"] = pnl
    entry["haircut_20c_net_pnl_cents"] = pnl
    entry.pop("_entry_price", None)
    metrics["settled"] += 1
    return entry, metrics


def number(row: dict[str, Any], name: str) -> float:
    return float(row[name]) if row.get(name) not in (None, "") else 0.0


def summarize(rows: list[dict[str, Any]], metrics: Counter[str], *, asset: str, total_markets: int,
              take_profit_multiple: float, stop_multiple: float, days: int) -> dict[str, Any]:
    pnl = sum(number(row, "net_pnl_cents") for row in rows) / 100
    haircut = sum(number(row, "haircut_20c_net_pnl_cents") for row in rows) / 100
    values = [number(row, "net_pnl_cents") / 100 for row in rows]
    config = CONFIG[asset]
    return {
        "asset": asset, "high_threshold_cents": config["high_threshold_cents"], "max_low_entry_cents": config["max_low_entry_cents"],
        "take_profit_multiple": take_profit_multiple, "stop_multiple": stop_multiple,
        "total_markets": total_markets, "high_crosses": metrics["high_crosses"],
        "eligible_low_entries": metrics["eligible_low_entries"], "take_profit_exits": metrics["take_profit_exits"],
        "stop_exits": metrics["stop_exits"], "settled": metrics["settled"],
        "win_count": sum(row["won"] == "true" for row in rows), "net_pnl_usd": round(pnl, 4),
        "haircut_20c_net_pnl_usd": round(haircut, 4), "net_pnl_usd_per_day": round(pnl / days, 4),
        "haircut_20c_net_pnl_usd_per_day": round(haircut / days, 4),
        "negative_markets": sum(value < 0 for value in values), "worst_market_pnl_usd": round(min(values, default=0), 4),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("output/crypto/15m/raw"))
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--experiment-key", required=True)
    parser.add_argument("--days", type=int, default=60)
    parser.add_argument("--assets", type=fixed.parse_assets, default=["BTC", "ETH"])
    parser.add_argument("--take-profit-multiples", type=lambda value: parse_float_grid(value, allow_zero=True), default=[1.25, 1.5, 2.0, 2.5])
    parser.add_argument("--stop-multiples", type=lambda value: parse_float_grid(value, allow_zero=True), default=[0.0, 0.5, 0.7, 0.8])
    parser.add_argument("--max-staleness-seconds", type=int, default=90)
    parser.add_argument("--ignore-fees", action="store_true", help="research-only gross price PnL; omit all exchange fees")
    parser.add_argument("--event-start-utc", help="inclusive ISO-8601 event-start filter")
    parser.add_argument("--event-end-utc", help="exclusive ISO-8601 event-start filter")
    args = parser.parse_args()
    if args.days < 1 or args.max_staleness_seconds < 0:
        parser.error("invalid days or staleness")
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
    summary: list[dict[str, Any]] = []
    totals = Counter(event["asset"] for event in events)
    for take_profit in args.take_profit_multiples:
        for stop in args.stop_multiples:
            for asset in args.assets:
                asset_rows: list[dict[str, Any]] = []
                metrics: Counter[str] = Counter()
                for event in events:
                    if event["asset"] != asset:
                        continue
                    row, event_metrics = replay_event(event, histories, take_profit_multiple=take_profit,
                        stop_multiple=stop, max_staleness_seconds=args.max_staleness_seconds, ignore_fees=args.ignore_fees)
                    metrics.update(event_metrics)
                    if row is not None:
                        asset_rows.append(row)
                rows.extend(asset_rows)
                summary.append(summarize(asset_rows, metrics, asset=asset, total_markets=totals[asset],
                    take_profit_multiple=take_profit, stop_multiple=stop, days=args.days))
    args.output_dir.mkdir(parents=True, exist_ok=True)
    label = f"assets{'-'.join(args.assets).lower()}_tp{'-'.join(f'{value:g}' for value in args.take_profit_multiples)}_stop{'-'.join(f'{value:g}' for value in args.stop_multiples)}_last_{args.days}_days"
    actions_path = args.output_dir / f"contrarian_rebound_actions_{label}.csv"
    summary_path = args.output_dir / f"contrarian_rebound_summary_{label}.csv"
    report_path = args.output_dir / f"contrarian_rebound_metadata_{label}.json"
    fixed.write_csv(actions_path, ACTION_FIELDS, rows)
    fixed.write_csv(summary_path, SUMMARY_FIELDS, summary)
    report_path.write_text(json.dumps({
        "study": "BTC/ETH 15m contrarian low-side rebound grid", "experiment_key": args.experiment_key,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(), "input_window": metadata.get("window"),
        "assets": args.assets, "asset_rules": CONFIG,
        "rule": "On the normal high-side first up-cross, buy its opposite only if it is no more than the configured low-price cap. Sell at the first rebound target or stop; otherwise settle. A take-profit multiple of 0 disables profit-taking and holds to settlement unless a stop is configured.",
        "entry_model": "BUY fills at the observed one-minute low-side price for one share.",
        "exit_models": {"barrier": "Target or stop barrier is filled exactly when observed; settlement pays 0 or 1.", "haircut_20c": "SELL receives max(1c, barrier - 20c); sensitivity only."},
        "historical_data_limit": "One-minute price history; no BBO, depth, latency, order queue, FAK fill, or partial-fill reconstruction.",
        "parameters": {"take_profit_multiples": args.take_profit_multiples, "stop_multiples": args.stop_multiples,
                       "max_staleness_seconds": args.max_staleness_seconds,
                       "event_start_utc": args.event_start_utc, "event_end_utc": args.event_end_utc,
                       "ignore_fees": args.ignore_fees},
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"actions_output": str(actions_path.resolve()), "summary_output": str(summary_path.resolve()),
                      "metadata_output": str(report_path.resolve()), "actions": len(rows)}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
