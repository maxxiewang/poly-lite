#!/usr/bin/env python3
"""Replay a one-entry 15-minute threshold-touch policy from minute 10.

At the minute-10 snapshot, if the favourite is below H, either outcome may
enter on its first observed up-cross to H.  If the favourite is already above
H, only that minute-10 favourite may enter on its first observed down-cross
(a retouch) to H.  If the favourite is exactly H at minute 10, it enters
immediately.  The first eligible touch wins and the market cannot trade again.

This is an offline one-minute quote-history proxy.  Every fill is assumed to
occur at exactly H, so it is not executable CLOB-fill reconstruction.
"""

from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import backtest_polymarket_crypto_15m_threshold_grid as fixed


SUMMARY_FIELDS = [
    "scope", "asset", "threshold_cents", "start_minute", "total_markets",
    "eligible_signals", "signal_rate", "wins", "hit_rate",
    "mean_net_pnl_cents", "total_net_pnl_usd", "net_pnl_usd_per_day",
]
SIGNAL_FIELDS = [
    *fixed.SIGNAL_FIELDS,
    "entry_mode", "initial_price_cents", "previous_price_cents",
]
DECISION_FIELDS = [
    "asset", "event_slug", "event_title", "window_start_utc", "window_end_utc",
    "status", "entry_mode", "takeover_minute", "threshold_cents",
    "signal_elapsed_minutes", "signal_time_utc", "selected_outcome",
    "initial_price_cents", "previous_price_cents", "observed_trigger_price_cents",
    "assumed_entry_price_cents", "winning_outcome", "won", "fees_enabled",
    "estimated_taker_fee_cents", "gross_pnl_cents", "net_pnl_cents",
]


def initial_prices(
    event: dict[str, str],
    histories: dict[tuple[str, str, str], list[tuple[int, float]]],
    start_minute: int,
    max_staleness_seconds: int,
) -> tuple[int, dict[str, tuple[int, float]]] | None:
    try:
        start = int(datetime.fromisoformat(event["window_start_utc"]).timestamp())
    except (KeyError, ValueError):
        return None
    cutoff = start + start_minute * 60
    current: dict[str, tuple[int, float]] = {}
    for outcome, field in (("Up", "up_token_id"), ("Down", "down_token_id")):
        point = fixed.latest_point(
            histories.get((event["asset"], event["event_slug"], event.get(field, "")), []),
            cutoff,
            max_staleness_seconds,
        )
        if point is None:
            return None
        current[outcome] = point
    return start, current


def signal_row(
    event: dict[str, str], *, start: int, start_minute: int, threshold_cents: int,
    outcome: str, timestamp: int, observed_price: float, initial_price: float,
    previous_price: float, entry_mode: str,
) -> dict[str, Any]:
    threshold = threshold_cents / 100
    won = outcome == event["winning_outcome"]
    fee = fixed.fee_cents(threshold, fixed.truthy(event.get("fees_enabled")))
    gross = (float(won) - threshold) * 100
    return {
        **fixed.base_row(event, start_minute, threshold_cents),
        "status": "signal",
        "signal_elapsed_minutes": round((timestamp - start) / 60, 4),
        "signal_time_utc": datetime.fromtimestamp(timestamp, timezone.utc).isoformat(),
        "selected_outcome": outcome,
        "observed_trigger_price_cents": round(observed_price * 100, 4),
        "won": str(won).lower(),
        "estimated_taker_fee_cents": round(fee, 4),
        "gross_pnl_cents": round(gross, 4),
        "net_pnl_cents": round(gross - fee, 4),
        "entry_mode": entry_mode,
        "initial_price_cents": round(initial_price * 100, 4),
        "previous_price_cents": round(previous_price * 100, 4),
    }


def replay_continuous_retouch(
    event: dict[str, str],
    histories: dict[tuple[str, str, str], list[tuple[int, float]]],
    start_minute: int,
    threshold_cents: int,
    max_staleness_seconds: int,
) -> dict[str, Any]:
    """Replay one market without using its settlement result to select entry."""
    if event.get("status") != "ready" or not event.get("winning_outcome"):
        return {"status": "invalid_event"}
    initial = initial_prices(event, histories, start_minute, max_staleness_seconds)
    if initial is None:
        return {"status": "missing_fresh_price"}
    start, current = initial
    cutoff = start + start_minute * 60
    end = start + 15 * 60
    threshold = threshold_cents / 100
    initial_values = {outcome: point[1] for outcome, point in current.items()}
    favourite_price = max(initial_values.values())

    # A quote exactly at the starting gate is an immediately executable touch.
    exact = sorted(outcome for outcome, (_, price) in current.items() if price == threshold)
    if exact:
        outcome = exact[0]
        return signal_row(
            event, start=start, start_minute=start_minute, threshold_cents=threshold_cents,
            outcome=outcome, timestamp=cutoff, observed_price=threshold,
            initial_price=threshold, previous_price=threshold, entry_mode="at_start_touch",
        )

    # A qualifying minute-10 snapshot behaves like the original 10m strategy:
    # both sides can subsequently up-cross.  Once minute 10 was already above
    # H, only that original favourite is eligible to retouch down to H.
    mode = "up_cross" if favourite_price < threshold else "down_retouch"
    eligible_outcomes = set(initial_values) if mode == "up_cross" else {
        outcome for outcome, price in initial_values.items() if price == favourite_price
    }

    updates: dict[int, list[tuple[str, float]]] = defaultdict(list)
    for outcome, field in (("Up", "up_token_id"), ("Down", "down_token_id")):
        for timestamp, price in histories.get((event["asset"], event["event_slug"], event.get(field, "")), []):
            if cutoff < timestamp < end:
                updates[timestamp].append((outcome, price))

    for timestamp in sorted(updates):
        candidates: list[tuple[str, float, float, str]] = []
        for outcome, price in updates[timestamp]:
            previous_price = current[outcome][1]
            if outcome in eligible_outcomes and mode == "up_cross" and previous_price < threshold <= price:
                candidates.append((outcome, price, previous_price, "up_cross"))
            elif outcome in eligible_outcomes and mode == "down_retouch" and previous_price > threshold >= price:
                candidates.append((outcome, price, previous_price, "down_retouch"))
            current[outcome] = (timestamp, price)
        if any(timestamp - point[0] > max_staleness_seconds for point in current.values()):
            continue
        if candidates:
            # Same-timestamp cross ordering is unknowable in one-minute data;
            # preserve a deterministic, outcome-neutral tie rule for auditing.
            outcome, observed_price, previous_price, mode = sorted(candidates, key=lambda item: item[0])[0]
            return signal_row(
                event, start=start, start_minute=start_minute, threshold_cents=threshold_cents,
                outcome=outcome, timestamp=timestamp, observed_price=observed_price,
                initial_price=initial_values[outcome], previous_price=previous_price,
                entry_mode=mode,
            )
    return {"status": "never_reached_or_retouched_threshold"}


def summary_row(*, scope: str, asset: str, threshold_cents: int, start_minute: int,
                rows: list[dict[str, Any]], days: int, entry_mode: str = "") -> dict[str, Any]:
    signals = [row for row in rows if row.get("status") == "signal"]
    wins = sum(row["won"] == "true" for row in signals)
    net_total_cents = sum(float(row["net_pnl_cents"]) for row in signals)
    count = len(signals)
    return {
        "scope": scope, "asset": asset, "threshold_cents": threshold_cents,
        "start_minute": start_minute, "total_markets": len(rows),
        "eligible_signals": count, "signal_rate": round(count / len(rows), 6) if rows else "",
        "wins": wins, "hit_rate": round(wins / count, 6) if count else "",
        "mean_net_pnl_cents": round(net_total_cents / count, 4) if count else "",
        "total_net_pnl_usd": round(net_total_cents / 100, 4),
        "net_pnl_usd_per_day": round(net_total_cents / (100 * days), 4),
        "entry_mode": entry_mode,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("output/crypto/15m/raw"))
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto/15m/continuous_retouch"))
    parser.add_argument("--days", type=int, default=60)
    parser.add_argument("--assets", type=fixed.parse_assets, default=["BTC"])
    parser.add_argument("--start-minute", type=int, default=10)
    parser.add_argument("--threshold-cents", type=int, default=65)
    parser.add_argument("--max-staleness-seconds", type=int, default=90)
    args = parser.parse_args()
    if args.days < 1 or not 1 <= args.start_minute <= 14 or not 1 <= args.threshold_cents <= 99 or args.max_staleness_seconds < 0:
        parser.error("invalid --days, --start-minute, --threshold-cents, or --max-staleness-seconds")

    events_path, prices_path, metadata_path = fixed.input_paths(args.data_dir, args.days)
    for path in (events_path, prices_path, metadata_path):
        if not path.exists():
            parser.error(f"input file not found: {path}")
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    assets = set(args.assets)
    events = [row for row in fixed.read_rows(events_path) if row.get("asset") in assets]
    histories = fixed.load_histories(prices_path, assets)
    decisions = []
    for event in events:
        replay = replay_continuous_retouch(event, histories, args.start_minute, args.threshold_cents, args.max_staleness_seconds)
        decisions.append({
            "asset": event.get("asset", ""), "event_slug": event.get("event_slug", ""),
            "event_title": event.get("event_title", ""), "window_start_utc": event.get("window_start_utc", ""),
            "window_end_utc": event.get("window_end_utc", ""), "winning_outcome": event.get("winning_outcome", ""),
            "fees_enabled": event.get("fees_enabled", ""), "takeover_minute": args.start_minute,
            "threshold_cents": args.threshold_cents, **replay,
        })
    signals = [row for row in decisions if row.get("status") == "signal"]
    summary: list[dict[str, Any]] = []
    for asset in [*args.assets, "ALL"]:
        rows = decisions if asset == "ALL" else [row for row in decisions if row["asset"] == asset]
        summary.append(summary_row(scope="policy", asset=asset, threshold_cents=args.threshold_cents, start_minute=args.start_minute, rows=rows, days=args.days))
        for mode in ("at_start_touch", "up_cross", "down_retouch"):
            summary.append(summary_row(scope="entry_mode", asset=asset, threshold_cents=args.threshold_cents, start_minute=args.start_minute, rows=[row for row in rows if row.get("entry_mode") == mode], days=args.days, entry_mode=mode))

    label = f"assets{'-'.join(args.assets).lower()}_h{args.threshold_cents}_m{args.start_minute}_last_{args.days}_days"
    args.output_dir.mkdir(parents=True, exist_ok=True)
    signals_path = args.output_dir / f"polymarket_crypto_15m_continuous_retouch_signals_{label}.csv"
    decisions_path = args.output_dir / f"polymarket_crypto_15m_continuous_retouch_decisions_{label}.csv"
    summary_path = args.output_dir / f"polymarket_crypto_15m_continuous_retouch_summary_{label}.csv"
    output_metadata_path = args.output_dir / f"polymarket_crypto_15m_continuous_retouch_metadata_{label}.json"
    fixed.write_csv(signals_path, SIGNAL_FIELDS, signals)
    fixed.write_csv(decisions_path, DECISION_FIELDS, decisions)
    fixed.write_csv(summary_path, [*SUMMARY_FIELDS, "entry_mode"], summary)
    output_metadata_path.write_text(json.dumps({
        "study": "15-minute continuous threshold-touch replay", "input_window": metadata.get("window"),
        "assets": args.assets, "start_minute": args.start_minute, "threshold_cents": args.threshold_cents,
        "policy": "At minute 10, if the favourite is below H, either direction may first up-cross H. If the favourite already exceeds H, only that minute-10 favourite may first down-retouch H. First touch wins; at most one trade per event.",
        "assumed_entry": "Each detected touch fills at exactly H. Simultaneous minute-resolution touches use alphabetical outcome tie-break; true intraminute ordering is unavailable.",
        "fee_model": "0.07 * p * (1-p) USDC/share at fixed H when Gamma marks fees enabled.",
        "historical_data_limit": "One-minute quote-history observations; not executable bid/ask or fill reconstruction.",
        "max_staleness_seconds": args.max_staleness_seconds, "events_loaded": len(events),
        "histories_loaded": len(histories), "status_counts": Counter(str(row.get("status")) for row in decisions),
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "signals_output": str(signals_path.resolve()), "decisions_output": str(decisions_path.resolve()),
        "summary_output": str(summary_path.resolve()), "metadata_output": str(output_metadata_path.resolve()),
        "events_loaded": len(events), "signal_rows": len(signals),
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
