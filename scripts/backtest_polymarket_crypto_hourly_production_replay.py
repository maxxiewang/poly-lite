#!/usr/bin/env python3
"""Replay BTC/ETH hourly threshold-entry state machines from local CSV.

This is deliberately narrower than the older hourly research scripts.  It
The default ``snapshot-below`` mode mirrors ``CryptoHourlyThresholdEngine``:
take one fresh snapshot at minute T, arm only when both price proxies are
present and their favourite is strictly below H, then enter once when either
individual outcome moves from below H to H or above.

``unconditional-first-touch`` models the proposed late fallback leg. It starts
watching at T without a below-H precondition: an outcome already at/above H in
the T snapshot is an immediate signal; otherwise, the first individual
below-to-at/above-H crossing is the signal. A signal is marked as a theoretical
one-share fill at H.  The CSV contains price proxies, not executable asks, so
the output separately labels signals whose observed proxy already exceeded the
signed FAK cap.

``unconditional-crossing`` is the execution-safe interpretation of the same
idea: begin tracking both outcomes at T without a global below-H precondition,
but only signal for a *new* individual below-to-at/above-H crossing after T.
It can therefore catch a late reversal on the initially unfavoured outcome
without treating a direction that was already above H before monitoring began
as a new buy signal.

The input is one-minute historical price data, so this validates decision
semantics and settlement P&L.  These are not historical executable asks; all
quote inputs are labelled ``price_proxy``.  It cannot reconstruct WebSocket
arrival order, order-book depth, FAK acceptance, partial fills, or live latency.
"""

from __future__ import annotations

import argparse
import csv
import json
import statistics
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from backtest_polymarket_crypto_hourly_threshold_grid import (
    fee_cents,
    input_paths,
    latest_point,
    load_histories,
    parse_assets,
    read_rows,
    truthy,
    write_csv,
)


RAW_FIELDS = [
    "asset", "event_slug", "event_title", "window_start_utc", "window_end_utc",
    "snapshot_minute", "target_price_cents", "snapshot_up_price_proxy_cents", "snapshot_down_price_proxy_cents",
    "snapshot_favourite_price_proxy_cents", "signal_source", "signal_elapsed_minutes", "signal_time_utc", "selected_outcome",
    "previous_price_proxy_cents", "observed_price_proxy_cents", "assumed_entry_price_cents", "winning_outcome", "won",
    "observed_proxy_at_or_below_signed_cap", "fees_enabled", "estimated_taker_fee_cents", "gross_pnl_cents", "net_pnl_cents", "status",
]
SUMMARY_FIELDS = [
    "asset", "snapshot_minute", "target_price_cents", "total_markets", "snapshot_armed",
    "snapshot_skipped", "missing_fresh_snapshot", "expired_without_signal", "eligible_signals",
    "signals_observed_at_or_below_signed_cap", "signals_observed_above_signed_cap",
    "signal_rate", "wins", "hit_rate", "mean_signal_elapsed_minutes", "mean_observed_price_proxy_cents",
    "mean_estimated_taker_fee_cents", "mean_net_pnl_cents", "total_net_pnl_usd", "net_pnl_usd_per_day",
]


def parse_numbers(value: str, *, name: str, minimum: int, maximum: int) -> list[int]:
    try:
        values = sorted({int(item.strip()) for item in value.split(",") if item.strip()})
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"{name} must be comma-separated integers") from exc
    if not values or any(number < minimum or number > maximum for number in values):
        raise argparse.ArgumentTypeError(f"{name} values must be between {minimum} and {maximum}")
    return values


def base_row(event: dict[str, str], minute: int, threshold_cents: int) -> dict[str, Any]:
    return {
        "asset": event.get("asset", ""), "event_slug": event.get("event_slug", ""),
        "event_title": event.get("event_title", ""), "window_start_utc": event.get("window_start_utc", ""),
        "window_end_utc": event.get("window_end_utc", ""), "snapshot_minute": minute,
        "target_price_cents": threshold_cents, "snapshot_up_price_proxy_cents": "", "snapshot_down_price_proxy_cents": "",
        "snapshot_favourite_price_proxy_cents": "", "signal_elapsed_minutes": "", "signal_time_utc": "",
        "signal_source": "", "selected_outcome": "", "previous_price_proxy_cents": "", "observed_price_proxy_cents": "",
        "assumed_entry_price_cents": threshold_cents, "winning_outcome": event.get("winning_outcome", ""),
        "won": "", "observed_proxy_at_or_below_signed_cap": "", "fees_enabled": event.get("fees_enabled", ""), "estimated_taker_fee_cents": "",
        "gross_pnl_cents": "", "net_pnl_cents": "", "status": "pending",
    }


def replay_event(
    event: dict[str, str], histories: dict[tuple[str, str, str], list[tuple[int, float]]], *,
    minute: int, threshold_cents: int, max_staleness_seconds: int, arm_mode: str,
) -> dict[str, Any]:
    row = base_row(event, minute, threshold_cents)
    if event.get("status") != "ready" or not event.get("winning_outcome"):
        row["status"] = "event_not_resolved"
        return row
    try:
        start = int(datetime.fromisoformat(str(event["window_start_utc"])).timestamp())
    except (KeyError, ValueError):
        row["status"] = "invalid_window"
        return row
    cutoff = start + minute * 60
    threshold = threshold_cents / 100
    tokens = {"UP": event.get("up_token_id", ""), "DOWN": event.get("down_token_id", "")}
    points = {
        outcome: histories.get((str(event["asset"]), str(event["event_slug"]), token), [])
        for outcome, token in tokens.items()
    }
    latest: dict[str, tuple[int, float]] = {}
    for outcome, history in points.items():
        point = latest_point(history, cutoff, max_staleness_seconds)
        if point is None:
            row["status"] = "missing_fresh_snapshot"
            return row
        latest[outcome] = point
    up_price, down_price = latest["UP"][1], latest["DOWN"][1]
    favourite = max(up_price, down_price)
    row.update({
        "snapshot_up_price_proxy_cents": round(up_price * 100, 4),
        "snapshot_down_price_proxy_cents": round(down_price * 100, 4),
        "snapshot_favourite_price_proxy_cents": round(favourite * 100, 4),
    })
    if arm_mode == "snapshot-below" and favourite >= threshold:
        row["status"] = "snapshot_skipped"
        return row

    def mark_signal(*, outcome: str, previous: float | None, observed: float, timestamp: int, source: str) -> dict[str, Any]:
        won = outcome.casefold() == str(event["winning_outcome"]).casefold()
        fee = fee_cents(threshold, truthy(event.get("fees_enabled")))
        gross = (float(won) - threshold) * 100
        row.update({
            "signal_source": source,
            "signal_elapsed_minutes": round((timestamp - start) / 60, 4),
            "signal_time_utc": datetime.fromtimestamp(timestamp, timezone.utc).isoformat(),
            "selected_outcome": outcome,
            "previous_price_proxy_cents": round(previous * 100, 4) if previous is not None else "",
            "observed_price_proxy_cents": round(observed * 100, 4),
            "won": str(won).lower(),
            "observed_proxy_at_or_below_signed_cap": str(observed <= threshold).lower(),
            "estimated_taker_fee_cents": round(fee, 4),
            "gross_pnl_cents": round(gross, 4),
            "net_pnl_cents": round(gross - fee, 4),
            "status": "signal",
        })
        return row

    if arm_mode == "unconditional-first-touch":
        # The source CSV has no arrival order for the two quotes that form the
        # initial snapshot. Prefer the higher proxy, then a stable lexical
        # tie-break, rather than claiming an unobservable intratimestamp sequence.
        initial_candidates = [(outcome, point[1]) for outcome, point in latest.items() if point[1] >= threshold]
        if initial_candidates:
            outcome, observed = max(initial_candidates, key=lambda item: (item[1], item[0]))
            return mark_signal(
                outcome=outcome,
                previous=None,
                observed=observed,
                timestamp=latest[outcome][0],
                source="initial_snapshot_at_or_above_threshold",
            )

    # The engine keeps the last quote on each side, then processes each CLOB
    # update separately.  The CSV has no arrival sequence within a timestamp;
    # stable alphabetical ordering is the explicit deterministic approximation.
    updates: dict[int, list[tuple[str, float]]] = defaultdict(list)
    for outcome, history in points.items():
        for timestamp, price in history:
            if timestamp > cutoff:
                updates[timestamp].append((outcome, price))
    for timestamp in sorted(updates):
        for outcome, price in sorted(updates[timestamp]):
            previous = latest[outcome][1]
            latest[outcome] = (timestamp, price)
            if not (previous < threshold <= price):
                continue
            return mark_signal(
                outcome=outcome,
                previous=previous,
                observed=price,
                timestamp=timestamp,
                source="post_snapshot_crossing",
            )
    row["status"] = "expired_without_signal"
    return row


def summarize(rows: list[dict[str, Any]], *, days: int, assets: list[str], minutes: list[int], thresholds: list[int]) -> list[dict[str, Any]]:
    summaries: list[dict[str, Any]] = []
    for asset in [*assets, "ALL"]:
        for minute in minutes:
            for threshold in thresholds:
                group = [row for row in rows if row["snapshot_minute"] == minute and row["target_price_cents"] == threshold and (asset == "ALL" or row["asset"] == asset)]
                signals = [row for row in group if row["status"] == "signal"]
                wins = sum(row["won"] == "true" for row in signals)
                net_cents = sum(float(row["net_pnl_cents"]) for row in signals)
                def average(field: str) -> float | str:
                    return round(statistics.fmean(float(row[field]) for row in signals), 4) if signals else ""
                summaries.append({
                    "asset": asset, "snapshot_minute": minute, "target_price_cents": threshold,
                    "total_markets": len(group), "snapshot_armed": sum(row["status"] in {"signal", "expired_without_signal"} for row in group),
                    "snapshot_skipped": sum(row["status"] == "snapshot_skipped" for row in group),
                    "missing_fresh_snapshot": sum(row["status"] == "missing_fresh_snapshot" for row in group),
                    "expired_without_signal": sum(row["status"] == "expired_without_signal" for row in group),
                    "eligible_signals": len(signals), "signal_rate": round(len(signals) / len(group), 6) if group else "",
                    "signals_observed_at_or_below_signed_cap": sum(row["observed_proxy_at_or_below_signed_cap"] == "true" for row in signals),
                    "signals_observed_above_signed_cap": sum(row["observed_proxy_at_or_below_signed_cap"] == "false" for row in signals),
                    "wins": wins, "hit_rate": round(wins / len(signals), 6) if signals else "",
                    "mean_signal_elapsed_minutes": average("signal_elapsed_minutes"),
                    "mean_observed_price_proxy_cents": average("observed_price_proxy_cents"),
                    "mean_estimated_taker_fee_cents": average("estimated_taker_fee_cents"),
                    "mean_net_pnl_cents": round(net_cents / len(signals), 4) if signals else "",
                    "total_net_pnl_usd": round(net_cents / 100, 4), "net_pnl_usd_per_day": round(net_cents / (100 * days), 4),
                })
    return summaries


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("output/crypto/raw"))
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto/hourly-production-replay"))
    parser.add_argument("--days", type=int, default=60)
    parser.add_argument("--assets", type=parse_assets, default=["BTC", "ETH"])
    parser.add_argument("--snapshot-minutes", default="48")
    parser.add_argument("--threshold-cents", default="60")
    parser.add_argument("--max-staleness-seconds", type=int, default=120)
    parser.add_argument(
        "--arm-mode",
        choices=("snapshot-below", "unconditional-first-touch", "unconditional-crossing"),
        default="snapshot-below",
        help="snapshot-below mirrors checkpoint legs; unconditional-first-touch also signals when T is already at H; unconditional-crossing only accepts a fresh post-T crossing without the global snapshot gate.",
    )
    args = parser.parse_args()
    if args.days < 1 or args.max_staleness_seconds < 0:
        parser.error("--days must be positive and --max-staleness-seconds must be non-negative")
    minutes = parse_numbers(args.snapshot_minutes, name="--snapshot-minutes", minimum=1, maximum=59)
    thresholds = parse_numbers(args.threshold_cents, name="--threshold-cents", minimum=1, maximum=99)
    events_path, prices_path, metadata_path = input_paths(args.data_dir, args.days)
    for path in (events_path, prices_path, metadata_path):
        if not path.exists():
            parser.error(f"input file not found: {path}")
    source_metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    assets = set(args.assets)
    events = [row for row in read_rows(events_path) if row.get("asset") in assets]
    histories = load_histories(prices_path, assets)
    rows = [
        replay_event(
            event,
            histories,
            minute=minute,
            threshold_cents=threshold,
            max_staleness_seconds=args.max_staleness_seconds,
            arm_mode=args.arm_mode,
        )
        for event in events for minute in minutes for threshold in thresholds
    ]
    summaries = summarize(rows, days=args.days, assets=args.assets, minutes=minutes, thresholds=thresholds)
    label = f"{args.arm_mode}_assets{'-'.join(args.assets).lower()}_m{'-'.join(map(str, minutes))}_h{'-'.join(map(str, thresholds))}_last_{args.days}_days"
    raw_path = args.output_dir / f"polymarket_crypto_hourly_production_replay_{label}.csv"
    summary_path = args.output_dir / f"polymarket_crypto_hourly_production_replay_summary_{label}.csv"
    metadata_output_path = args.output_dir / f"polymarket_crypto_hourly_production_replay_metadata_{label}.json"
    write_csv(raw_path, RAW_FIELDS, rows)
    write_csv(summary_path, SUMMARY_FIELDS, summaries)
    metadata_output_path.parent.mkdir(parents=True, exist_ok=True)
    metadata_output_path.write_text(json.dumps({
        "study": "BTC/ETH hourly production state-machine replay", "input_window": source_metadata.get("window"),
        "assets": args.assets, "snapshot_minutes": minutes, "threshold_cents": thresholds,
        "production_configuration": {"prewarm_minute": 45, "snapshot_minute": 48, "target_price_cents": 60},
        "arm_mode": args.arm_mode,
        "state_machine": (
            "At snapshot T, arm only if both fresh price proxies exist and max(Up, Down) < H. "
            "Afterwards process each outcome update independently and take exactly the first previous_price_proxy < H <= price_proxy crossing."
            if args.arm_mode == "snapshot-below" else
            "At snapshot T, require fresh price proxies but do not impose a below-H precondition. "
            + (
                "An outcome already at/above H is an immediate signal; otherwise process each outcome update independently and take exactly the first previous_price_proxy < H <= price_proxy crossing."
                if args.arm_mode == "unconditional-first-touch" else
                "Process each outcome update independently and take exactly the first post-snapshot previous_price_proxy < H <= price_proxy crossing; an outcome already at/above H at T is tracked but is not a signal."
            )
        ),
        "fill_model": "Theoretical one-share fill at H, less 0.07*p*(1-p) fee when fees are enabled. Historical price points are not executable best asks; no fill probability, CLOB depth, partial-fill, or latency simulation.",
        "timestamp_tie_break": "Historical data has no intra-timestamp arrival order; same-timestamp updates are replayed in deterministic alphabetical outcome order.",
        "max_staleness_seconds": args.max_staleness_seconds, "events_loaded": len(events), "histories_loaded": len(histories), "rows_written": len(rows),
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"raw_output": str(raw_path.resolve()), "summary_output": str(summary_path.resolve()), "metadata_output": str(metadata_output_path.resolve()), "events_loaded": len(events), "histories_loaded": len(histories), "rows_written": len(rows)}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
