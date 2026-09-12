#!/usr/bin/env python3
"""Replay a standalone 14:00--15:00 threshold-touch policy for 15m crypto markets.

The window, not a single 14-minute snapshot, is the eligibility period. At
14:00 an outcome exactly at H enters immediately; an outcome below H may enter
on its first observed up-cross of H before settlement. An outcome already
above H at 14:00 is not treated as a new last-minute touch. The two outcomes
remain independent and the first eligible touch wins, so each event/threshold
produces at most one order.

This is a one-minute CLOB quote-history proxy. Each signal assumes a fill at H
and applies the existing historical fee model; it is not fill reconstruction.
The optional strict mode requires an observed price below H after the window
opens, so an outcome merely touching H at the opening boundary cannot enter.
The optional rearm mode instead retains the fresh opening state and allows an
outcome that falls below H later in the window to arm for its first up-cross.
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
    "asset", "window_start_minute", "window_end_minute", "threshold_cents",
    "total_markets", "eligible_signals", "signal_rate", "wins", "hit_rate",
    "mean_signal_elapsed_minutes", "mean_observed_trigger_price_cents",
    "assumed_entry_price_cents", "mean_estimated_taker_fee_cents",
    "mean_gross_pnl_cents", "mean_net_pnl_cents", "total_net_pnl_usd",
    "net_pnl_usd_per_day", "at_window_start_touch", "up_cross",
    "start_at_or_above_threshold", "never_reached_threshold",
    "missing_fresh_price", "invalid_event",
]
DECISION_FIELDS = [*fixed.SIGNAL_FIELDS, "window_end_minute", "entry_mode", "initial_price_cents", "previous_price_cents"]


def base_row(event: dict[str, str], start_minute: float, end_minute: float, threshold_cents: int) -> dict[str, Any]:
    return {
        **fixed.base_row(event, start_minute, threshold_cents),
        "window_end_minute": end_minute,
        "entry_mode": "",
        "initial_price_cents": "",
        "previous_price_cents": "",
    }


def replay_event(
    event: dict[str, str], histories: dict[tuple[str, str, str], list[tuple[int, float]]],
    start_minute: float, end_minute: float, threshold_cents: int, max_staleness_seconds: int,
    *, entry_requires_below_after_window_start: bool = False,
    rearm_after_window_start: bool = False,
) -> dict[str, Any]:
    row = base_row(event, start_minute, end_minute, threshold_cents)
    if event.get("status") != "ready" or not event.get("winning_outcome"):
        row["status"] = "invalid_event"
        return row
    try:
        event_start = int(datetime.fromisoformat(event["window_start_utc"]).timestamp())
    except (KeyError, ValueError):
        row["status"] = "invalid_event"
        return row

    window_start = event_start + start_minute * 60
    window_end = event_start + end_minute * 60
    threshold = threshold_cents / 100
    current: dict[str, tuple[int, float]] = {}
    points_by_outcome: dict[str, list[tuple[int, float]]] = {}
    for outcome, field in (("Up", "up_token_id"), ("Down", "down_token_id")):
        points = histories.get((event["asset"], event["event_slug"], event.get(field, "")), [])
        initial = fixed.latest_point(points, window_start, max_staleness_seconds)
        if initial is None:
            row["status"] = "missing_fresh_price"
            return row
        current[outcome] = initial
        points_by_outcome[outcome] = points

    initial_prices = {outcome: point[1] for outcome, point in current.items()}
    exact = sorted(outcome for outcome, price in initial_prices.items() if price == threshold)
    if exact and not entry_requires_below_after_window_start:
        return signal_row(
            row, event, event_start, threshold_cents, exact[0], window_start, threshold,
            threshold, threshold, "at_window_start_touch",
        )

    # The strict candidate matches the proposed "below H, then first up-cross"
    # semantics within this window.  A quote from before the opening boundary
    # does not arm it, and an outcome that first falls below H later in the
    # window can arm and subsequently enter.  Keep the legacy fixed-at-start
    # behavior as the default for reproducibility of prior studies.
    if entry_requires_below_after_window_start:
        eligible = {
            outcome for outcome, point in current.items()
            if point[0] >= window_start and point[1] < threshold
        }
    else:
        eligible = {outcome for outcome, price in initial_prices.items() if price < threshold}
    if not eligible and not entry_requires_below_after_window_start:
        row.update({
            "status": "start_at_or_above_threshold",
            "initial_price_cents": "/".join(f"{outcome}:{price * 100:.4f}" for outcome, price in sorted(initial_prices.items())),
        })
        return row

    updates: dict[int, list[tuple[str, float]]] = defaultdict(list)
    for outcome, points in points_by_outcome.items():
        for timestamp, price in points:
            if window_start < timestamp < window_end:
                updates[timestamp].append((outcome, price))
    for timestamp in sorted(updates):
        candidates: list[tuple[str, float, float]] = []
        for outcome, price in updates[timestamp]:
            previous_price = current[outcome][1]
            if (entry_requires_below_after_window_start or rearm_after_window_start) and price < threshold:
                eligible.add(outcome)
            if outcome in eligible and previous_price < threshold <= price:
                candidates.append((outcome, price, previous_price))
            current[outcome] = (timestamp, price)
        if any(timestamp - point[0] > max_staleness_seconds for point in current.values()):
            continue
        if candidates:
            outcome, observed_price, previous_price = sorted(candidates, key=lambda item: item[0])[0]
            return signal_row(
                row, event, event_start, threshold_cents, outcome, timestamp, observed_price,
                initial_prices[outcome], previous_price, "up_cross",
            )

    row.update({
        "status": "never_reached_threshold",
        "initial_price_cents": "/".join(f"{outcome}:{price * 100:.4f}" for outcome, price in sorted(initial_prices.items())),
    })
    return row


def signal_row(
    row: dict[str, Any], event: dict[str, str], event_start: int, threshold_cents: int,
    outcome: str, timestamp: int, observed_price: float, initial_price: float,
    previous_price: float, entry_mode: str,
) -> dict[str, Any]:
    threshold = threshold_cents / 100
    won = outcome == event["winning_outcome"]
    fee = fixed.fee_cents(threshold, fixed.truthy(event.get("fees_enabled")))
    gross = (float(won) - threshold) * 100
    row.update({
        "status": "signal",
        "signal_elapsed_minutes": round((timestamp - event_start) / 60, 4),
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
    })
    return row


def summarize(rows: list[dict[str, Any]], *, asset: str, start_minute: float, end_minute: float,
              threshold_cents: int, days: int) -> dict[str, Any]:
    counts = Counter(str(row["status"]) for row in rows)
    signals = [row for row in rows if row["status"] == "signal"]
    count = len(signals)
    net_total_cents = sum(float(row["net_pnl_cents"]) for row in signals)
    wins = sum(row["won"] == "true" for row in signals)

    def average(field: str) -> float | str:
        return round(sum(float(row[field]) for row in signals) / count, 4) if count else ""

    return {
        "asset": asset, "window_start_minute": start_minute, "window_end_minute": end_minute,
        "threshold_cents": threshold_cents, "total_markets": len(rows),
        "eligible_signals": count, "signal_rate": round(count / len(rows), 6) if rows else "",
        "wins": wins, "hit_rate": round(wins / count, 6) if count else "",
        "mean_signal_elapsed_minutes": average("signal_elapsed_minutes"),
        "mean_observed_trigger_price_cents": average("observed_trigger_price_cents"),
        "assumed_entry_price_cents": threshold_cents,
        "mean_estimated_taker_fee_cents": average("estimated_taker_fee_cents"),
        "mean_gross_pnl_cents": average("gross_pnl_cents"),
        "mean_net_pnl_cents": average("net_pnl_cents"),
        "total_net_pnl_usd": round(net_total_cents / 100, 4),
        "net_pnl_usd_per_day": round(net_total_cents / (100 * days), 4),
        "at_window_start_touch": counts["signal"] and sum(row["entry_mode"] == "at_window_start_touch" for row in signals),
        "up_cross": counts["signal"] and sum(row["entry_mode"] == "up_cross" for row in signals),
        "start_at_or_above_threshold": counts["start_at_or_above_threshold"],
        "never_reached_threshold": counts["never_reached_threshold"],
        "missing_fresh_price": counts["missing_fresh_price"],
        "invalid_event": counts["invalid_event"],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("output/crypto/15m/raw"))
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto/15m/final_minute_touch"))
    parser.add_argument(
        "--experiment-key", default="crypto_15m_final_reversal_standalone_phase_1",
        help="Offline experiment identifier written to output metadata; never a production strategy key.",
    )
    parser.add_argument("--days", type=int, default=60)
    parser.add_argument("--assets", type=fixed.parse_assets, default=["BTC", "ETH"])
    parser.add_argument("--threshold-cents", default="60,65,75,80,85")
    parser.add_argument("--window-start-minute", type=float, default=14)
    parser.add_argument("--window-end-minute", type=float, default=15)
    parser.add_argument("--max-staleness-seconds", type=int, default=90)
    parser.add_argument(
        "--entry-requires-below-after-window-start", action="store_true",
        help="Require an observed price below H after the window opens before an up-cross may enter.",
    )
    parser.add_argument(
        "--rearm-after-window-start", action="store_true",
        help="Allow an outcome that falls below H later in the window to arm for its first later up-cross.",
    )
    args = parser.parse_args()
    thresholds = fixed.parse_int_grid(args.threshold_cents, name="--threshold-cents", lower=1, upper=99)
    if args.days < 1 or not 1 <= args.window_start_minute < args.window_end_minute <= 15 or args.max_staleness_seconds < 0:
        parser.error("invalid --days, window minutes, or --max-staleness-seconds")

    events_path, prices_path, metadata_path = fixed.input_paths(args.data_dir, args.days)
    for path in (events_path, prices_path, metadata_path):
        if not path.exists():
            parser.error(f"input file not found: {path}")
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    assets = set(args.assets)
    events = [event for event in fixed.read_rows(events_path) if event.get("asset") in assets]
    histories = fixed.load_histories(prices_path, assets)
    decisions: list[dict[str, Any]] = []
    for event in events:
        for threshold in thresholds:
            decisions.append(replay_event(
                event, histories, args.window_start_minute, args.window_end_minute,
                threshold, args.max_staleness_seconds,
                entry_requires_below_after_window_start=args.entry_requires_below_after_window_start,
                rearm_after_window_start=args.rearm_after_window_start,
            ))

    summary: list[dict[str, Any]] = []
    for asset in [*args.assets, "ALL"]:
        for threshold in thresholds:
            rows = [row for row in decisions if int(row["threshold_cents"]) == threshold
                    and (asset == "ALL" or row["asset"] == asset)]
            summary.append(summarize(rows, asset=asset, start_minute=args.window_start_minute,
                                     end_minute=args.window_end_minute, threshold_cents=threshold,
                                     days=args.days))

    strict_label = "_strict-after-low" if args.entry_requires_below_after_window_start else ""
    rearm_label = "_rearm" if args.rearm_after_window_start else ""
    def format_window_minute(value: float) -> str:
        return f"{value:g}".replace(".", "p")

    label = (f"assets{'-'.join(args.assets).lower()}_h{'-'.join(map(str, thresholds))}_"
             f"w{format_window_minute(args.window_start_minute)}-{format_window_minute(args.window_end_minute)}_last_{args.days}_days")
    label = f"{label}{strict_label}{rearm_label}"
    args.output_dir.mkdir(parents=True, exist_ok=True)
    signals = [row for row in decisions if row["status"] == "signal"]
    signals_path = args.output_dir / f"polymarket_crypto_15m_final_minute_touch_signals_{label}.csv"
    decisions_path = args.output_dir / f"polymarket_crypto_15m_final_minute_touch_decisions_{label}.csv"
    summary_path = args.output_dir / f"polymarket_crypto_15m_final_minute_touch_summary_{label}.csv"
    metadata_output_path = args.output_dir / f"polymarket_crypto_15m_final_minute_touch_metadata_{label}.json"
    fixed.write_csv(signals_path, DECISION_FIELDS, signals)
    fixed.write_csv(decisions_path, DECISION_FIELDS, decisions)
    fixed.write_csv(summary_path, SUMMARY_FIELDS, summary)
    metadata_output_path.write_text(json.dumps({
        "study": "Standalone 15m final-minute threshold-touch replay",
        "experiment_key": args.experiment_key,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "input_window": metadata.get("window"), "assets": args.assets,
        "threshold_cents": thresholds,
        "window": {"start_minute": args.window_start_minute, "end_minute": args.window_end_minute},
        "policy": (
            "An outcome below H at the window start may enter on its first up-cross before the window ends; "
            "outcomes already above H at the window start are not new touches. "
            "First eligible touch across UP/DOWN wins; one entry per event/threshold. "
            + (
                "An opening-boundary touch does not enter: a below-H observation after the window opens is required, "
                "and a later below-H observation can arm an outcome for its first subsequent up-cross."
                if args.entry_requires_below_after_window_start
                else (
                    "The fresh opening state can arm an outcome, and a later below-H observation can rearm it "
                    "for its first subsequent up-cross."
                    if args.rearm_after_window_start
                    else "An outcome exactly at H at the window start enters immediately."
                )
            )
        ),
        "entry_requires_below_after_window_start": args.entry_requires_below_after_window_start,
        "rearm_after_window_start": args.rearm_after_window_start,
        "assumed_entry": "Each signal fills at exactly H; no slippage, failure, or depth model.",
        "fee_model": "0.07 * p * (1-p) USDC/share at fixed H when Gamma marks fees enabled.",
        "historical_data_limit": "One-minute quote-history observations; not executable bid/ask or fill reconstruction.",
        "max_staleness_seconds": args.max_staleness_seconds, "events_loaded": len(events),
        "histories_loaded": len(histories), "decision_rows": len(decisions),
        "status_counts": Counter(str(row["status"]) for row in decisions),
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "signals_output": str(signals_path.resolve()), "decisions_output": str(decisions_path.resolve()),
        "summary_output": str(summary_path.resolve()), "metadata_output": str(metadata_output_path.resolve()),
        "events_loaded": len(events), "signals": len(signals),
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
