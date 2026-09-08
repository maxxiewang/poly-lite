#!/usr/bin/env python3
"""Offline first-to-threshold grid for BTC/ETH 15-minute Polymarket markets.

For each independent ``(takeover minute, threshold)`` rule, every price before
the precise takeover time is ignored.  If either outcome is already at or
above the threshold then, that market is skipped.  Otherwise both outcomes
are monitored from that point onward and the first one observed at or above
the threshold is assumed filled by a threshold-priced FAK order.

The local CLOB price-history feed has one-minute observations, so this is a
quote-history proxy, not a reconstruction of executable order-book fills.
"""

from __future__ import annotations

import argparse
import bisect
import csv
import json
import statistics
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


EVENT_FIELDS = [
    "asset", "event_slug", "event_title", "window_start_utc", "window_end_utc",
    "up_token_id", "down_token_id", "winning_outcome", "fees_enabled", "status",
]
SIGNAL_FIELDS = [
    "asset", "event_slug", "event_title", "window_start_utc", "window_end_utc",
    "takeover_minute", "threshold_cents", "signal_elapsed_minutes", "signal_time_utc",
    "selected_outcome", "observed_trigger_price_cents", "assumed_entry_price_cents",
    "winning_outcome", "won", "fees_enabled", "estimated_taker_fee_cents",
    "gross_pnl_cents", "net_pnl_cents", "status",
]
SUMMARY_FIELDS = [
    "asset", "takeover_minute", "threshold_cents", "total_markets", "eligible_signals",
    "signal_rate", "wins", "hit_rate", "mean_signal_elapsed_minutes",
    "mean_observed_trigger_price_cents", "assumed_entry_price_cents",
    "mean_estimated_taker_fee_cents", "mean_gross_pnl_cents", "mean_net_pnl_cents",
    "skip_at_or_above_threshold", "never_reached_threshold", "missing_fresh_price", "invalid_event",
]


def parse_assets(value: str) -> list[str]:
    assets = [item.strip().upper() for item in value.split(",") if item.strip()]
    if not assets or set(assets) - {"BTC", "ETH"}:
        raise argparse.ArgumentTypeError("--assets must contain BTC and/or ETH")
    return list(dict.fromkeys(assets))


def parse_int_grid(value: str, *, name: str, lower: int, upper: int) -> list[int]:
    try:
        parsed = [int(item.strip()) for item in value.split(",") if item.strip()]
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"{name} must be comma-separated integers") from exc
    if not parsed or any(item < lower or item > upper for item in parsed):
        raise argparse.ArgumentTypeError(f"{name} values must be between {lower} and {upper}")
    return sorted(set(parsed))


def truthy(value: Any) -> bool:
    return value is True or str(value).casefold() == "true"


def read_rows(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def write_csv(path: Path, fields: list[str], rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def input_paths(data_dir: Path, days: int) -> tuple[Path, Path, Path]:
    suffix = f"last_{days}_days"
    return (
        data_dir / f"polymarket_crypto_15m_events_{suffix}.csv",
        data_dir / f"polymarket_crypto_15m_price_points_{suffix}.csv",
        data_dir / f"polymarket_crypto_15m_download_metadata_{suffix}.json",
    )


def output_paths(output_dir: Path, days: int) -> tuple[Path, Path, Path]:
    suffix = f"last_{days}_days"
    return (
        output_dir / f"polymarket_crypto_15m_threshold_signals_{suffix}.csv",
        output_dir / f"polymarket_crypto_15m_threshold_grid_summary_{suffix}.csv",
        output_dir / f"polymarket_crypto_15m_threshold_grid_metadata_{suffix}.json",
    )


def load_histories(path: Path, assets: set[str]) -> dict[tuple[str, str, str], list[tuple[int, float]]]:
    histories: dict[tuple[str, str, str], list[tuple[int, float]]] = defaultdict(list)
    with path.open("r", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            asset = str(row.get("asset") or "")
            if asset not in assets:
                continue
            try:
                key = (asset, str(row["event_slug"]), str(row["token_id"]))
                histories[key].append((int(row["observed_ts"]), float(row["price_cents"]) / 100))
            except (KeyError, TypeError, ValueError):
                continue
    for points in histories.values():
        points.sort()
    return histories


def latest_point(points: list[tuple[int, float]], cutoff: int, max_age: int) -> tuple[int, float] | None:
    timestamps = [point[0] for point in points]
    index = bisect.bisect_right(timestamps, cutoff) - 1
    if index < 0:
        return None
    point = points[index]
    return point if point[0] >= cutoff - max_age else None


def fee_cents(entry_price: float, fees_enabled: bool) -> float:
    return 100 * 0.07 * entry_price * (1 - entry_price) if fees_enabled else 0.0


def base_row(event: dict[str, str], minute: int, threshold_cents: int) -> dict[str, Any]:
    return {
        "asset": event["asset"], "event_slug": event["event_slug"], "event_title": event["event_title"],
        "window_start_utc": event["window_start_utc"], "window_end_utc": event["window_end_utc"],
        "takeover_minute": minute, "threshold_cents": threshold_cents, "signal_elapsed_minutes": "",
        "signal_time_utc": "", "selected_outcome": "", "observed_trigger_price_cents": "",
        "assumed_entry_price_cents": threshold_cents, "winning_outcome": event.get("winning_outcome", ""),
        "won": "", "fees_enabled": event.get("fees_enabled", ""), "estimated_taker_fee_cents": "",
        "gross_pnl_cents": "", "net_pnl_cents": "", "status": "pending",
    }


def process_strategy(
    event: dict[str, str], histories: dict[tuple[str, str, str], list[tuple[int, float]]],
    minute: int, threshold_cents: int, max_staleness_seconds: int,
) -> dict[str, Any]:
    row = base_row(event, minute, threshold_cents)
    if event.get("status") != "ready" or not event.get("winning_outcome"):
        row["status"] = "invalid_event"
        return row
    try:
        start = int(datetime.fromisoformat(event["window_start_utc"]).timestamp())
    except (KeyError, ValueError):
        row["status"] = "invalid_event"
        return row
    points_by_outcome = {
        outcome: histories.get((event["asset"], event["event_slug"], event[token_field]), [])
        for outcome, token_field in (("Up", "up_token_id"), ("Down", "down_token_id"))
    }
    cutoff = start + minute * 60
    threshold = threshold_cents / 100
    latest: dict[str, tuple[int, float]] = {}
    for outcome, points in points_by_outcome.items():
        point = latest_point(points, cutoff, max_staleness_seconds)
        if point is None:
            row["status"] = "missing_fresh_price"
            return row
        latest[outcome] = point

    # This is the exact production gate: at T, both sides must be below H.
    if max(price for _, price in latest.values()) >= threshold:
        row["status"] = "skip_at_or_above_threshold"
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
        if observed_price < threshold:
            continue
        won = selected_outcome == event["winning_outcome"]
        fee = fee_cents(threshold, truthy(event.get("fees_enabled")))
        gross = (float(won) - threshold) * 100
        row.update({
            "signal_elapsed_minutes": round((timestamp - start) / 60, 4),
            "signal_time_utc": datetime.fromtimestamp(timestamp, timezone.utc).isoformat(),
            "selected_outcome": selected_outcome,
            "observed_trigger_price_cents": round(observed_price * 100, 4),
            "won": str(won).lower(), "estimated_taker_fee_cents": round(fee, 4),
            "gross_pnl_cents": round(gross, 4), "net_pnl_cents": round(gross - fee, 4), "status": "signal",
        })
        return row
    row["status"] = "never_reached_threshold"
    return row


def summarize(aggregates: dict[tuple[str, int, int], dict[str, float]]) -> list[dict[str, Any]]:
    """Build the compact grid without retaining every skipped market row."""
    result: list[dict[str, Any]] = []
    for (asset, minute, threshold), stats in sorted(aggregates.items()):
        signal_count = int(stats["signal"])

        def average(total_name: str) -> float | str:
            return round(stats[total_name] / signal_count, 4) if signal_count else ""

        result.append({
            "asset": asset, "takeover_minute": minute, "threshold_cents": threshold,
            "total_markets": int(stats["total"]), "eligible_signals": signal_count,
            "signal_rate": round(signal_count / stats["total"], 6) if stats["total"] else "",
            "wins": int(stats["wins"]), "hit_rate": round(stats["wins"] / signal_count, 6) if signal_count else "",
            "mean_signal_elapsed_minutes": average("signal_elapsed_sum"),
            "mean_observed_trigger_price_cents": average("observed_trigger_sum"),
            "assumed_entry_price_cents": threshold, "mean_estimated_taker_fee_cents": average("fee_sum"),
            "mean_gross_pnl_cents": average("gross_sum"), "mean_net_pnl_cents": average("net_sum"),
            "skip_at_or_above_threshold": int(stats["skip_at_or_above_threshold"]),
            "never_reached_threshold": int(stats["never_reached_threshold"]),
            "missing_fresh_price": int(stats["missing_fresh_price"]), "invalid_event": int(stats["invalid_event"]),
        })
    return result


def add_to_aggregate(
    aggregates: dict[tuple[str, int, int], dict[str, float]], row: dict[str, Any], *, aggregate_asset: str | None = None,
) -> None:
    key = (aggregate_asset or str(row["asset"]), int(row["takeover_minute"]), int(row["threshold_cents"]))
    stats = aggregates.setdefault(key, defaultdict(float))
    stats["total"] += 1
    status = str(row["status"])
    stats[status] += 1
    if status != "signal":
        return
    stats["wins"] += row["won"] == "true"
    stats["signal_elapsed_sum"] += float(row["signal_elapsed_minutes"])
    stats["observed_trigger_sum"] += float(row["observed_trigger_price_cents"])
    stats["fee_sum"] += float(row["estimated_taker_fee_cents"])
    stats["gross_sum"] += float(row["gross_pnl_cents"])
    stats["net_sum"] += float(row["net_pnl_cents"])


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("output/crypto/15m/raw"))
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto/15m/grid"))
    parser.add_argument("--days", type=int, default=60)
    parser.add_argument("--assets", type=parse_assets, default=["BTC", "ETH"])
    parser.add_argument("--takeover-minutes", default="10,11,12,13,14")
    parser.add_argument("--threshold-cents", default="60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90")
    parser.add_argument("--max-staleness-seconds", type=int, default=90)
    args = parser.parse_args()
    if args.days < 1 or args.max_staleness_seconds < 0:
        parser.error("--days must be positive and --max-staleness-seconds cannot be negative")
    takeover_minutes = parse_int_grid(args.takeover_minutes, name="--takeover-minutes", lower=1, upper=14)
    thresholds = parse_int_grid(args.threshold_cents, name="--threshold-cents", lower=1, upper=99)
    events_path, prices_path, input_metadata_path = input_paths(args.data_dir, args.days)
    for path in (events_path, prices_path, input_metadata_path):
        if not path.exists():
            parser.error(f"input file not found: {path}")
    input_metadata = json.loads(input_metadata_path.read_text(encoding="utf-8"))
    assets = set(args.assets)
    events = [row for row in read_rows(events_path) if row.get("asset") in assets]
    histories = load_histories(prices_path, assets)
    aggregates: dict[tuple[str, int, int], dict[str, float]] = {}
    signals: list[dict[str, Any]] = []
    grid_rows_evaluated = 0
    for event in events:
        for minute in takeover_minutes:
            for threshold in thresholds:
                row = process_strategy(event, histories, minute, threshold, args.max_staleness_seconds)
                add_to_aggregate(aggregates, row)
                add_to_aggregate(aggregates, row, aggregate_asset="ALL")
                if row["status"] == "signal":
                    signals.append(row)
                grid_rows_evaluated += 1
    summary = summarize(aggregates)
    signals_path, summary_path, metadata_path = output_paths(args.output_dir, args.days)
    write_csv(signals_path, SIGNAL_FIELDS, signals)
    write_csv(summary_path, SUMMARY_FIELDS, summary)
    metadata_path.parent.mkdir(parents=True, exist_ok=True)
    metadata_path.write_text(json.dumps({
        "study": "BTC/ETH 15-minute first-to-threshold offline grid",
        "input_window": input_metadata.get("window"), "assets": args.assets,
        "takeover_minutes": takeover_minutes, "threshold_cents": thresholds,
        "entry_gate": "Ignore prices before T. At T, skip if either outcome is >= H; otherwise arm both outcomes.",
        "assumed_entry": "First outcome observed at or above H after T is filled at exactly H via FAK.",
        "fee_model": "0.07 * p * (1-p) USDC/share at fixed H when Gamma marks fees enabled.",
        "historical_data_limit": "One-minute quote-history observations; not executable bid/ask or fill reconstruction.",
        "max_staleness_seconds": args.max_staleness_seconds, "events_loaded": len(events),
        "histories_loaded": len(histories), "grid_rows_evaluated": grid_rows_evaluated, "signal_rows_written": len(signals),
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "signals_output": str(signals_path.resolve()), "summary_output": str(summary_path.resolve()),
        "metadata_output": str(metadata_path.resolve()), "events_loaded": len(events),
        "histories_loaded": len(histories), "grid_rows_evaluated": grid_rows_evaluated, "signal_rows_written": len(signals),
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
