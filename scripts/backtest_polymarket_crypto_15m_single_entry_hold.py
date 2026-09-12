#!/usr/bin/env python3
"""Grid replay for the one-entry-only, hold-to-settlement 15m candidate.

This research replay uses the same per-outcome arm-below/first-up-cross state
machine as the bidirectional candidate, but permanently locks a market after
its first entry.  It does not simulate a second BUY or automatic SELL.
"""

from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import backtest_polymarket_crypto_15m_threshold_grid as fixed
from backtest_polymarket_crypto_15m_reversal_guards import replay_event


ACTION_FIELDS = [
    "asset", "event_slug", "window_start_utc", "start_minute", "threshold_cents", "outcome",
    "entry_time_utc", "entry_elapsed_minutes", "entry_observed_price_cents", "assumed_entry_price_cents",
    "winning_outcome", "won", "assumed_threshold_net_pnl_cents", "observed_entry_net_pnl_cents",
    "cap_eligible", "cap_limited_observed_net_pnl_cents",
]
SUMMARY_FIELDS = [
    "asset", "start_minute", "threshold_cents", "total_markets", "entries", "wins", "hit_rate",
    "mean_entry_elapsed_minutes", "mean_observed_entry_cents", "assumed_threshold_net_pnl_usd",
    "observed_entry_net_pnl_usd", "observed_entry_net_pnl_usd_per_day", "cap_limited_entries", "cap_limited_observed_net_pnl_usd",
    "cap_limited_observed_net_pnl_usd_per_day", "negative_observed_entry_markets",
]


def parse_int_grid(value: str, *, lower: int, upper: int) -> list[int]:
    try:
        items = [int(item.strip()) for item in value.split(",") if item.strip()]
    except ValueError as exc:
        raise argparse.ArgumentTypeError("must be comma-separated integers") from exc
    if not items or any(item < lower or item > upper for item in items):
        raise argparse.ArgumentTypeError(f"values must be between {lower} and {upper}")
    return sorted(set(items))


def selected_events(events: list[dict[str, str]], start_filter: float | None, end_filter: float | None) -> list[dict[str, str]]:
    if start_filter is None and end_filter is None:
        return events
    result: list[dict[str, str]] = []
    for event in events:
        try:
            timestamp = datetime.fromisoformat(event["window_start_utc"]).timestamp()
        except (KeyError, ValueError):
            continue
        if (start_filter is None or timestamp >= start_filter) and (end_filter is None or timestamp < end_filter):
            result.append(event)
    return result


def one_entry_row(event: dict[str, str], histories: dict[tuple[str, str, str], list[tuple[int, float]]], *,
                  start_minute: int, threshold_cents: int, max_staleness_seconds: int,
                  execution_cap_cents: int) -> tuple[dict[str, Any] | None, Counter[str]]:
    """Reuse the guarded engine with its reversal window closed at the start."""
    entries, metrics = replay_event(
        event, histories, start_minute=start_minute, end_minute=15,
        initial_threshold_cents=threshold_cents, reverse_threshold_cents=99,
        reversal_delay_seconds=0, reversal_cutoff_minute=float(start_minute),
        max_staleness_seconds=max_staleness_seconds,
    )
    if not entries:
        return None, metrics
    entry = entries[0]
    observed = float(entry["entry_observed_price_cents"]) / 100
    won = entry["won"] == "true"
    fees_enabled = fixed.truthy(event.get("fees_enabled"))
    observed_net = (float(won) - observed - (fixed.fee_cents(observed, fees_enabled) / 100)) * 100
    cap_eligible = observed * 100 <= execution_cap_cents
    return {
        "asset": event["asset"], "event_slug": event["event_slug"], "window_start_utc": event["window_start_utc"],
        "start_minute": start_minute, "threshold_cents": threshold_cents, "outcome": entry["outcome"],
        "entry_time_utc": entry["entry_time_utc"], "entry_elapsed_minutes": entry["entry_elapsed_minutes"],
        "entry_observed_price_cents": entry["entry_observed_price_cents"], "assumed_entry_price_cents": threshold_cents,
        "winning_outcome": event["winning_outcome"], "won": entry["won"],
        "assumed_threshold_net_pnl_cents": entry["settlement_only_net_pnl_cents"],
        "observed_entry_net_pnl_cents": round(observed_net, 4),
        "cap_eligible": str(cap_eligible).lower(),
        # This is deliberately conservative: a minute's observed price above
        # the FAK cap means no assumed fill.  It is still not a BBO/fill replay.
        "cap_limited_observed_net_pnl_cents": round(observed_net, 4) if cap_eligible else "",
    }, metrics


def number(row: dict[str, Any], key: str) -> float:
    return float(row[key]) if row.get(key) not in (None, "") else 0.0


def summarize(rows: list[dict[str, Any]], metrics: Counter[str], *, asset: str, start_minute: int,
              threshold_cents: int, total_markets: int, days: int) -> dict[str, Any]:
    entries = len(rows)
    observed = sum(number(row, "observed_entry_net_pnl_cents") for row in rows) / 100
    assumed = sum(number(row, "assumed_threshold_net_pnl_cents") for row in rows) / 100
    cap_rows = [row for row in rows if row["cap_eligible"] == "true"]
    cap_limited = sum(number(row, "cap_limited_observed_net_pnl_cents") for row in cap_rows) / 100
    return {
        "asset": asset, "start_minute": start_minute, "threshold_cents": threshold_cents,
        "total_markets": total_markets, "entries": entries, "wins": sum(row["won"] == "true" for row in rows),
        "hit_rate": round(sum(row["won"] == "true" for row in rows) / entries, 6) if entries else "",
        "mean_entry_elapsed_minutes": round(sum(number(row, "entry_elapsed_minutes") for row in rows) / entries, 4) if entries else "",
        "mean_observed_entry_cents": round(sum(number(row, "entry_observed_price_cents") for row in rows) / entries, 4) if entries else "",
        "assumed_threshold_net_pnl_usd": round(assumed, 4), "observed_entry_net_pnl_usd": round(observed, 4),
        "cap_limited_entries": len(cap_rows), "cap_limited_observed_net_pnl_usd": round(cap_limited, 4),
        "cap_limited_observed_net_pnl_usd_per_day": round(cap_limited / days, 4),
        "observed_entry_net_pnl_usd_per_day": round(observed / days, 4),
        "negative_observed_entry_markets": sum(number(row, "observed_entry_net_pnl_cents") < 0 for row in rows),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("output/crypto/15m/raw"))
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--experiment-key", required=True)
    parser.add_argument("--days", type=int, default=60)
    parser.add_argument("--assets", type=fixed.parse_assets, default=["BTC", "ETH"])
    parser.add_argument("--start-minutes", default="10,11,12,13,14")
    parser.add_argument("--threshold-cents", default="60,65,70,75,80,85")
    parser.add_argument("--execution-cap-cents", type=int, default=90,
                        help="FAK BUY maxPrice for the cap-limited sensitivity model")
    parser.add_argument("--max-staleness-seconds", type=int, default=90)
    parser.add_argument("--event-start-utc", help="inclusive ISO-8601 event-start filter")
    parser.add_argument("--event-end-utc", help="exclusive ISO-8601 event-start filter")
    args = parser.parse_args()
    starts = parse_int_grid(args.start_minutes, lower=1, upper=14)
    thresholds = parse_int_grid(args.threshold_cents, lower=1, upper=99)
    if args.days < 1 or args.max_staleness_seconds < 0 or not 1 <= args.execution_cap_cents <= 99:
        parser.error("invalid days, staleness, or execution cap")
    try:
        start_filter = datetime.fromisoformat(args.event_start_utc).timestamp() if args.event_start_utc else None
        end_filter = datetime.fromisoformat(args.event_end_utc).timestamp() if args.event_end_utc else None
    except ValueError as exc:
        parser.error(f"invalid event time filter: {exc}")
    if start_filter is not None and end_filter is not None and start_filter >= end_filter:
        parser.error("event-start-utc must be before event-end-utc")
    events_path, prices_path, metadata_path = fixed.input_paths(args.data_dir, args.days)
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    assets = set(args.assets)
    events = selected_events([event for event in fixed.read_rows(events_path) if event.get("asset") in assets], start_filter, end_filter)
    histories = fixed.load_histories(prices_path, assets)
    rows: list[dict[str, Any]] = []
    summary: list[dict[str, Any]] = []
    for asset in args.assets:
        asset_events = [event for event in events if event["asset"] == asset]
        for start_minute in starts:
            for threshold_cents in thresholds:
                config_rows: list[dict[str, Any]] = []
                metrics: Counter[str] = Counter()
                for event in asset_events:
                    row, event_metrics = one_entry_row(event, histories, start_minute=start_minute,
                        threshold_cents=threshold_cents, max_staleness_seconds=args.max_staleness_seconds,
                        execution_cap_cents=args.execution_cap_cents)
                    metrics.update(event_metrics)
                    if row is not None:
                        config_rows.append(row)
                rows.extend(config_rows)
                summary.append(summarize(config_rows, metrics, asset=asset, start_minute=start_minute,
                    threshold_cents=threshold_cents, total_markets=len(asset_events), days=args.days))
    args.output_dir.mkdir(parents=True, exist_ok=True)
    label = f"assets{'-'.join(args.assets).lower()}_m{'-'.join(map(str, starts))}_h{'-'.join(map(str, thresholds))}_last_{args.days}_days"
    actions_path = args.output_dir / f"single_entry_hold_actions_{label}.csv"
    summary_path = args.output_dir / f"single_entry_hold_summary_{label}.csv"
    report_path = args.output_dir / f"single_entry_hold_metadata_{label}.json"
    fixed.write_csv(actions_path, ACTION_FIELDS, rows)
    fixed.write_csv(summary_path, SUMMARY_FIELDS, summary)
    report_path.write_text(json.dumps({
        "study": "BTC/ETH 15m one-entry-only hold-to-settlement grid", "experiment_key": args.experiment_key,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(), "input_window": metadata.get("window"),
        "assets": args.assets, "rule": "Each outcome arms below H. The first later up-cross among either outcome is the only BUY for that strategy and market; all later directions are suppressed. The position is held to settlement.",
        "assumed_entry_model": "One share fills exactly at H.",
        "observed_entry_model": "Sensitivity only: one share fills at the same one-minute observed crossing price; settlement pays 0 or 1.",
        "cap_limited_observed_entry_model": "Sensitivity only: the observed-price fill is omitted when it exceeds the signed FAK maxPrice cap.",
        "historical_data_limit": "One-minute price history; no BBO, depth, latency, FAK fill or partial-fill reconstruction.",
        "parameters": {"start_minutes": starts, "threshold_cents": thresholds, "max_staleness_seconds": args.max_staleness_seconds,
                       "execution_cap_cents": args.execution_cap_cents, "event_start_utc": args.event_start_utc,
                       "event_end_utc": args.event_end_utc},
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"actions_output": str(actions_path.resolve()), "summary_output": str(summary_path.resolve()),
                      "metadata_output": str(report_path.resolve()), "actions": len(rows)}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
