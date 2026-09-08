#!/usr/bin/env python3
"""Offline 48-minute 60--70c immediate-takeover backtest for BTC/ETH.

At minute 48, buy the current favourite immediately when its fresh historical
quote is in [60c, 70c].  If it is below 60c, wait until either outcome first
reaches 60c and buy at the assumed 60c limit.  Prices above 70c are skipped.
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
    input_paths,
    latest_point,
    load_histories,
    parse_assets,
    read_rows,
    truthy,
    fee_cents,
)


RAW_FIELDS = [
    "asset", "event_slug", "event_title", "window_start_utc", "window_end_utc",
    "monitor_start_minute", "floor_cents", "cap_cents", "entry_mode",
    "signal_elapsed_minutes", "signal_time_utc", "selected_outcome",
    "observed_price_cents", "assumed_entry_price_cents", "winning_outcome", "won",
    "fees_enabled", "estimated_taker_fee_cents", "gross_pnl_cents", "net_pnl_cents", "status",
]
SUMMARY_FIELDS = [
    "asset", "total_markets", "immediate_band_signals", "below_floor_at_monitor",
    "triggered_from_below_floor", "above_cap_at_monitor", "missing_fresh_price",
    "never_reached_floor", "eligible_signals", "signal_rate", "wins", "hit_rate",
    "mean_assumed_entry_price_cents", "mean_signal_elapsed_minutes", "mean_net_pnl_cents",
]


def write_csv(path: Path, fields: list[str], rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def output_paths(output_dir: Path, days: int) -> tuple[Path, Path, Path]:
    suffix = f"last_{days}_days"
    return (
        output_dir / f"polymarket_crypto_hourly_48_takeover_{suffix}.csv",
        output_dir / f"polymarket_crypto_hourly_48_takeover_summary_{suffix}.csv",
        output_dir / f"polymarket_crypto_hourly_48_takeover_metadata_{suffix}.json",
    )


def base_row(event: dict[str, str], minute: int, floor_cents: float, cap_cents: float) -> dict[str, Any]:
    return {
        "asset": event["asset"], "event_slug": event["event_slug"], "event_title": event["event_title"],
        "window_start_utc": event["window_start_utc"], "window_end_utc": event["window_end_utc"],
        "monitor_start_minute": minute, "floor_cents": floor_cents, "cap_cents": cap_cents,
        "entry_mode": "", "signal_elapsed_minutes": "", "signal_time_utc": "", "selected_outcome": "",
        "observed_price_cents": "", "assumed_entry_price_cents": "", "winning_outcome": event["winning_outcome"],
        "won": "", "fees_enabled": event["fees_enabled"], "estimated_taker_fee_cents": "",
        "gross_pnl_cents": "", "net_pnl_cents": "", "status": "pending",
    }


def fill(
    row: dict[str, Any], *, start: int, timestamp: int, selected_outcome: str, observed_price: float,
    entry_price: float, event: dict[str, str], entry_mode: str,
) -> None:
    won = selected_outcome == event["winning_outcome"]
    fee = fee_cents(entry_price, truthy(event["fees_enabled"]))
    gross = (float(won) - entry_price) * 100
    row.update({
        "entry_mode": entry_mode,
        "signal_elapsed_minutes": round((timestamp - start) / 60, 4),
        "signal_time_utc": datetime.fromtimestamp(timestamp, timezone.utc).isoformat(),
        "selected_outcome": selected_outcome,
        "observed_price_cents": round(observed_price * 100, 4),
        "assumed_entry_price_cents": round(entry_price * 100, 4),
        "won": str(won).lower(),
        "estimated_taker_fee_cents": round(fee, 4),
        "gross_pnl_cents": round(gross, 4),
        "net_pnl_cents": round(gross - fee, 4),
        "status": "signal",
    })


def process_event(
    event: dict[str, str], histories: dict[tuple[str, str, str], list[tuple[int, float]]], *, minute: int,
    floor_cents: float, cap_cents: float, max_staleness_seconds: int,
) -> dict[str, Any]:
    row = base_row(event, minute, floor_cents, cap_cents)
    if event.get("status") != "ready" or not event.get("winning_outcome"):
        row["status"] = "event_not_resolved"
        return row
    start = int(datetime.fromisoformat(event["window_start_utc"]).timestamp())
    cutoff = start + minute * 60
    floor, cap = floor_cents / 100, cap_cents / 100
    token_by_outcome = {"Up": event["up_token_id"], "Down": event["down_token_id"]}
    points_by_outcome = {
        outcome: histories.get((event["asset"], event["event_slug"], token), [])
        for outcome, token in token_by_outcome.items()
    }
    latest: dict[str, tuple[int, float]] = {}
    for outcome, points in points_by_outcome.items():
        point = latest_point(points, cutoff, max_staleness_seconds)
        if point is None:
            row["status"] = "missing_fresh_price"
            return row
        latest[outcome] = point
    selected_outcome, (observed_at, observed_price) = max(latest.items(), key=lambda item: (item[1][1], item[0]))
    if observed_price > cap:
        row["status"] = "above_cap_at_monitor"
        return row
    if observed_price >= floor:
        fill(
            row, start=start, timestamp=cutoff, selected_outcome=selected_outcome, observed_price=observed_price,
            entry_price=observed_price, event=event, entry_mode="immediate_60_to_70_band",
        )
        return row

    updates: dict[int, list[tuple[str, float]]] = defaultdict(list)
    for outcome, points in points_by_outcome.items():
        for timestamp, price in points:
            if timestamp > cutoff:
                updates[timestamp].append((outcome, price))
    for timestamp in sorted(updates):
        for outcome, price in updates[timestamp]:
            latest[outcome] = (timestamp, price)
        if any(timestamp - point[0] > max_staleness_seconds for point in latest.values()):
            continue
        selected_outcome, (_, observed_price) = max(latest.items(), key=lambda item: (item[1][1], item[0]))
        if observed_price >= floor:
            fill(
                row, start=start, timestamp=timestamp, selected_outcome=selected_outcome, observed_price=observed_price,
                entry_price=floor, event=event, entry_mode="first_reach_60_from_below",
            )
            return row
    row["status"] = "never_reached_floor_after_monitor"
    return row


def summarize_for_asset(rows: list[dict[str, Any]], asset: str) -> dict[str, Any]:
    group = rows if asset == "ALL" else [row for row in rows if row["asset"] == asset]
    signals = [row for row in group if row["status"] == "signal"]
    wins = sum(row["won"] == "true" for row in signals)

    def count(status: str | None = None, mode: str | None = None) -> int:
        return sum((status is None or row["status"] == status) and (mode is None or row["entry_mode"] == mode) for row in group)

    def average(field: str) -> float | str:
        return round(statistics.fmean(float(row[field]) for row in signals), 4) if signals else ""

    return {
        "asset": asset,
        "total_markets": len(group),
        "immediate_band_signals": count(status="signal", mode="immediate_60_to_70_band"),
        "below_floor_at_monitor": count(status="signal", mode="first_reach_60_from_below") + count(status="never_reached_floor_after_monitor"),
        "triggered_from_below_floor": count(status="signal", mode="first_reach_60_from_below"),
        "above_cap_at_monitor": count(status="above_cap_at_monitor"),
        "missing_fresh_price": count(status="missing_fresh_price"),
        "never_reached_floor": count(status="never_reached_floor_after_monitor"),
        "eligible_signals": len(signals),
        "signal_rate": round(len(signals) / len(group), 6) if group else "",
        "wins": wins,
        "hit_rate": round(wins / len(signals), 6) if signals else "",
        "mean_assumed_entry_price_cents": average("assumed_entry_price_cents"),
        "mean_signal_elapsed_minutes": average("signal_elapsed_minutes"),
        "mean_net_pnl_cents": average("net_pnl_cents"),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("output/crypto/raw"))
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto/takeover"))
    parser.add_argument("--days", type=int, default=90)
    parser.add_argument("--assets", type=parse_assets, default=["BTC", "ETH"])
    parser.add_argument("--monitor-minute", type=int, default=48)
    parser.add_argument("--floor-cents", type=float, default=60.0)
    parser.add_argument("--cap-cents", type=float, default=70.0)
    parser.add_argument("--max-staleness-minutes", type=int, default=2)
    args = parser.parse_args()
    if not 1 <= args.monitor_minute < 60 or not 0 < args.floor_cents <= args.cap_cents < 100 or args.days < 1:
        parser.error("invalid minute, days, floor, or cap")
    events_path, prices_path, input_metadata_path = input_paths(args.data_dir, args.days)
    for path in (events_path, prices_path, input_metadata_path):
        if not path.exists():
            parser.error(f"input file not found: {path}")
    input_metadata = json.loads(input_metadata_path.read_text(encoding="utf-8"))
    assets = set(args.assets)
    events = [row for row in read_rows(events_path) if row.get("asset") in assets]
    histories = load_histories(prices_path, assets)
    rows = [
        process_event(
            event, histories, minute=args.monitor_minute, floor_cents=args.floor_cents, cap_cents=args.cap_cents,
            max_staleness_seconds=args.max_staleness_minutes * 60,
        )
        for event in events
    ]
    raw_path, summary_path, metadata_path = output_paths(args.output_dir, args.days)
    write_csv(raw_path, RAW_FIELDS, rows)
    summaries = [summarize_for_asset(rows, asset) for asset in [*args.assets, "ALL"]]
    write_csv(summary_path, SUMMARY_FIELDS, summaries)
    metadata_path.parent.mkdir(parents=True, exist_ok=True)
    metadata_path.write_text(json.dumps({
        "study": "BTC/ETH hourly 48-minute immediate takeover",
        "input_window": input_metadata.get("window"), "assets": args.assets,
        "monitor_minute": args.monitor_minute, "immediate_entry_band_cents": [args.floor_cents, args.cap_cents],
        "below_floor_rule": "Below the floor at monitor time, buy the first later favourite to reach the floor at the fixed floor price.",
        "above_cap_rule": "Strictly above the cap at monitor time is skipped; an exact cap quote is an immediate entry.",
        "max_staleness_minutes": args.max_staleness_minutes, "events_loaded": len(events),
        "histories_loaded": len(histories), "rows_written": len(rows),
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"raw_output": str(raw_path.resolve()), "summary_output": str(summary_path.resolve()), "metadata_output": str(metadata_path.resolve())}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
