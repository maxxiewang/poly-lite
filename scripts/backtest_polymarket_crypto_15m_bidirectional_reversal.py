#!/usr/bin/env python3
"""Offline replay of a two-direction, one-entry-per-direction 15m reversal candidate.

This candidate is deliberately separate from every production strategy.  From
the configured minute, each outcome arms when observed below H and may buy on
its first later up-cross.  An outcome is consumed after its first buy.  The
opposite outcome remains independently eligible once; its buy closes the
previous direction in the two marked-exit sensitivity models.

The source is one-minute price history, not executable bid/ask/depth history.
The two exit models are therefore explicitly sensitivity models, never fill
reconstruction:
* observed: exit at the historical observed price (optimistic mark);
* haircut_20c: exit at max(1c, observed price - 20c).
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
    "asset", "event_slug", "window_start_utc", "window_end_utc", "threshold_cents", "outcome",
    "entry_time_utc", "entry_elapsed_minutes", "entry_observed_price_cents", "entry_mode",
    "opposite_outcome_closed", "exit_time_utc", "exit_observed_price_cents",
    "settlement_entry_net_pnl_cents", "observed_exit_net_pnl_cents", "haircut_20c_exit_net_pnl_cents",
    "winning_outcome", "won", "status",
]
SUMMARY_FIELDS = [
    "asset", "window_start_minute", "window_end_minute", "threshold_cents", "total_markets",
    "markets_with_entry", "buy_count", "two_direction_markets", "sell_count", "ambiguous_ties",
    "unmarked_closes", "settlement_only_net_pnl_usd", "observed_exit_net_pnl_usd",
    "haircut_20c_exit_net_pnl_usd", "observed_exit_net_pnl_usd_per_day",
    "haircut_20c_exit_net_pnl_usd_per_day",
]


def fee(price: float, fees_enabled: bool) -> float:
    return fixed.fee_cents(price, fees_enabled) / 100


def replay_event(
    event: dict[str, str], histories: dict[tuple[str, str, str], list[tuple[int, float]]],
    start_minute: float, end_minute: float, threshold_cents: int, max_staleness_seconds: int,
) -> tuple[list[dict[str, Any]], Counter[str]]:
    metrics: Counter[str] = Counter()
    if event.get("status") != "ready" or not event.get("winning_outcome"):
        metrics["invalid_event"] += 1
        return [], metrics
    try:
        event_start = int(datetime.fromisoformat(event["window_start_utc"]).timestamp())
    except (KeyError, ValueError):
        metrics["invalid_event"] += 1
        return [], metrics
    window_start = event_start + start_minute * 60
    window_end = event_start + end_minute * 60
    threshold = threshold_cents / 100
    fees_enabled = fixed.truthy(event.get("fees_enabled"))
    current: dict[str, tuple[int, float]] = {}
    points_by_outcome: dict[str, list[tuple[int, float]]] = {}
    for outcome, field in (("Up", "up_token_id"), ("Down", "down_token_id")):
        points = histories.get((event["asset"], event["event_slug"], event.get(field, "")), [])
        point = fixed.latest_point(points, window_start, max_staleness_seconds)
        if point is None:
            metrics["missing_fresh_price"] += 1
            return [], metrics
        current[outcome] = point
        points_by_outcome[outcome] = points

    armed = {outcome for outcome, (_, price) in current.items() if price < threshold}
    used: set[str] = set()
    active: dict[str, dict[str, Any]] = {}
    actions: list[dict[str, Any]] = []
    updates: dict[int, list[tuple[str, float]]] = defaultdict(list)
    for outcome, points in points_by_outcome.items():
        for timestamp, price in points:
            if window_start < timestamp < window_end:
                updates[timestamp].append((outcome, price))

    for timestamp in sorted(updates):
        candidates: list[tuple[str, float, float]] = []
        for outcome, price in updates[timestamp]:
            previous = current[outcome][1]
            if outcome not in used and outcome in armed and previous < threshold <= price:
                candidates.append((outcome, price, previous))
            if outcome not in used and price < threshold:
                armed.add(outcome)
            current[outcome] = (timestamp, price)
        if any(timestamp - point[0] > max_staleness_seconds for point in current.values()):
            continue
        if len(candidates) > 1:
            # Minute data does not establish an order within one timestamp.  Do
            # not invent a direction with an alphabetical tie-break.
            metrics["ambiguous_ties"] += 1
            continue
        if not candidates:
            continue

        outcome, observed, previous = candidates[0]
        opposite = "Down" if outcome == "Up" else "Up"
        entry = {
            "asset": event["asset"], "event_slug": event["event_slug"],
            "window_start_utc": event["window_start_utc"], "window_end_utc": event["window_end_utc"],
            "threshold_cents": threshold_cents, "outcome": outcome,
            "entry_time_utc": datetime.fromtimestamp(timestamp, timezone.utc).isoformat(),
            "entry_elapsed_minutes": round((timestamp - event_start) / 60, 4),
            "entry_observed_price_cents": round(observed * 100, 4), "entry_mode": "up_cross",
            "opposite_outcome_closed": "", "exit_time_utc": "", "exit_observed_price_cents": "",
            "settlement_entry_net_pnl_cents": "", "observed_exit_net_pnl_cents": "",
            "haircut_20c_exit_net_pnl_cents": "", "winning_outcome": event["winning_outcome"],
            "won": str(outcome == event["winning_outcome"]).lower(), "status": "open",
        }
        used.add(outcome)
        armed.discard(outcome)
        metrics["buy_count"] += 1

        old = active.pop(opposite, None)
        if old is not None:
            exit_timestamp, exit_observed = current[opposite]
            entry["opposite_outcome_closed"] = opposite
            entry["exit_time_utc"] = datetime.fromtimestamp(exit_timestamp, timezone.utc).isoformat()
            entry["exit_observed_price_cents"] = round(exit_observed * 100, 4)
            old["status"] = "closed_by_opposite_entry"
            old["settlement_entry_net_pnl_cents"] = ""
            old["observed_exit_net_pnl_cents"] = round(
                (exit_observed - threshold - fee(threshold, fees_enabled) - fee(exit_observed, fees_enabled)) * 100, 4,
            )
            haircut_exit = max(.01, exit_observed - .20)
            old["haircut_20c_exit_net_pnl_cents"] = round(
                (haircut_exit - threshold - fee(threshold, fees_enabled) - fee(haircut_exit, fees_enabled)) * 100, 4,
            )
            metrics["sell_count"] += 1
        active[outcome] = entry
        actions.append(entry)

    for outcome, entry in active.items():
        entry["status"] = "settled"
        entry["settlement_entry_net_pnl_cents"] = round(
            ((1 if outcome == event["winning_outcome"] else 0) - threshold - fee(threshold, fees_enabled)) * 100, 4,
        )
        # In both reversal models the final active direction resolves normally.
        entry["observed_exit_net_pnl_cents"] = entry["settlement_entry_net_pnl_cents"]
        entry["haircut_20c_exit_net_pnl_cents"] = entry["settlement_entry_net_pnl_cents"]
    if actions:
        metrics["markets_with_entry"] += 1
    if len(used) == 2:
        metrics["two_direction_markets"] += 1
    return actions, metrics


def numeric(row: dict[str, Any], field: str) -> float:
    value = row.get(field)
    return float(value) if value not in (None, "") else 0.0


def summarize(rows: list[dict[str, Any]], metrics: Counter[str], *, asset: str, start_minute: float,
              end_minute: float, threshold_cents: int, total_markets: int, days: int) -> dict[str, Any]:
    settlement = sum(numeric(row, "settlement_entry_net_pnl_cents") for row in rows) / 100
    observed = sum(numeric(row, "observed_exit_net_pnl_cents") for row in rows) / 100
    haircut = sum(numeric(row, "haircut_20c_exit_net_pnl_cents") for row in rows) / 100
    return {
        "asset": asset, "window_start_minute": start_minute, "window_end_minute": end_minute,
        "threshold_cents": threshold_cents, "total_markets": total_markets,
        "markets_with_entry": metrics["markets_with_entry"], "buy_count": metrics["buy_count"],
        "two_direction_markets": metrics["two_direction_markets"], "sell_count": metrics["sell_count"],
        "ambiguous_ties": metrics["ambiguous_ties"], "unmarked_closes": metrics["unmarked_closes"],
        "settlement_only_net_pnl_usd": round(settlement, 4), "observed_exit_net_pnl_usd": round(observed, 4),
        "haircut_20c_exit_net_pnl_usd": round(haircut, 4),
        "observed_exit_net_pnl_usd_per_day": round(observed / days, 4),
        "haircut_20c_exit_net_pnl_usd_per_day": round(haircut / days, 4),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("output/crypto/15m/raw"))
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--experiment-key", required=True)
    parser.add_argument("--days", type=int, default=60)
    parser.add_argument("--assets", type=fixed.parse_assets, default=["BTC", "ETH"])
    parser.add_argument("--threshold-cents", type=int, default=70)
    parser.add_argument("--window-start-minute", type=float, default=12)
    parser.add_argument("--window-end-minute", type=float, default=15)
    parser.add_argument("--max-staleness-seconds", type=int, default=90)
    args = parser.parse_args()
    if args.days < 1 or not 1 <= args.window_start_minute < args.window_end_minute <= 15:
        parser.error("invalid window or day count")
    if not 1 <= args.threshold_cents <= 99 or args.max_staleness_seconds < 0:
        parser.error("invalid threshold or staleness")
    events_path, prices_path, metadata_path = fixed.input_paths(args.data_dir, args.days)
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    events = [event for event in fixed.read_rows(events_path) if event.get("asset") in set(args.assets)]
    histories = fixed.load_histories(prices_path, set(args.assets))
    actions: list[dict[str, Any]] = []
    metrics_by_asset: dict[str, Counter[str]] = defaultdict(Counter)
    total_by_asset = Counter(event["asset"] for event in events)
    for event in events:
        event_actions, event_metrics = replay_event(
            event, histories, args.window_start_minute, args.window_end_minute,
            args.threshold_cents, args.max_staleness_seconds,
        )
        actions.extend(event_actions)
        metrics_by_asset[event["asset"]].update(event_metrics)
    summary: list[dict[str, Any]] = []
    for asset in [*args.assets, "ALL"]:
        asset_rows = actions if asset == "ALL" else [row for row in actions if row["asset"] == asset]
        metrics = sum((metrics_by_asset[key] for key in args.assets), Counter()) if asset == "ALL" else metrics_by_asset[asset]
        total = len(events) if asset == "ALL" else total_by_asset[asset]
        summary.append(summarize(asset_rows, metrics, asset=asset, start_minute=args.window_start_minute,
                                 end_minute=args.window_end_minute, threshold_cents=args.threshold_cents,
                                 total_markets=total, days=args.days))
    args.output_dir.mkdir(parents=True, exist_ok=True)
    label = f"assets{'-'.join(args.assets).lower()}_h{args.threshold_cents}_w{args.window_start_minute:g}-{args.window_end_minute:g}_last_{args.days}_days"
    actions_path = args.output_dir / f"bidirectional_reversal_actions_{label}.csv"
    summary_path = args.output_dir / f"bidirectional_reversal_summary_{label}.csv"
    metadata_path = args.output_dir / f"bidirectional_reversal_metadata_{label}.json"
    fixed.write_csv(actions_path, ACTION_FIELDS, actions)
    fixed.write_csv(summary_path, SUMMARY_FIELDS, summary)
    metadata_path.write_text(json.dumps({
        "study": "Two-direction, one-entry-per-direction 15m reversal sensitivity replay",
        "experiment_key": args.experiment_key, "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "input_window": metadata.get("window"), "assets": args.assets,
        "rule": "From the start minute, each direction arms below H and buys on its first later up-cross. Each direction is consumed after one buy. The first opposite-direction buy closes the prior direction.",
        "ambiguous_tie_policy": "When both directions first cross in the same one-minute timestamp, neither order is simulated.",
        "entry_model": "Every BUY fills exactly at H for one share; fees follow 0.07*p*(1-p) when enabled.",
        "exit_models": {"observed": "Close at historical observed price; optimistic mark only.", "haircut_20c": "Close at max(1c, observed price - 20c); sensitivity only, assumes a full fill."},
        "historical_data_limit": "One-minute price history; no historical bid, ask, depth, latency, FAK fill, or partial-fill reconstruction.",
        "max_staleness_seconds": args.max_staleness_seconds,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"actions_output": str(actions_path.resolve()), "summary_output": str(summary_path.resolve()),
                      "metadata_output": str(metadata_path.resolve()), "actions": len(actions)}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
