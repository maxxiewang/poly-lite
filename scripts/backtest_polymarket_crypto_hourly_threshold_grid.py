#!/usr/bin/env python3
"""Offline threshold-grid backtest for BTC/ETH hourly Polymarket markets.

For each independent ``(monitor minute, threshold)`` strategy, the current
favourite must be below the threshold at the monitor minute.  Afterwards, the
first Up or Down outcome to reach the threshold is bought at the fixed
threshold price and held to settlement.  Input is the normalized local CSV
download produced by ``download_polymarket_crypto_hourly_history.py``.
"""

from __future__ import annotations

import argparse
import bisect
import csv
import json
import statistics
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


EVENT_FIELDS = [
    "asset", "event_slug", "event_title", "window_start_utc", "window_end_utc",
    "up_token_id", "down_token_id", "winning_outcome", "fees_enabled", "status",
]
RAW_FIELDS = [
    "asset", "event_slug", "event_title", "window_start_utc", "window_end_utc",
    "monitor_start_minute", "threshold_cents", "signal_elapsed_minutes", "signal_time_utc",
    "selected_outcome", "observed_trigger_price_cents", "assumed_entry_price_cents",
    "winning_outcome", "won", "fees_enabled", "estimated_taker_fee_cents",
    "gross_pnl_cents", "net_pnl_cents", "status",
]
SUMMARY_FIELDS = [
    "asset", "monitor_start_minute", "threshold_cents", "total_markets", "eligible_signals",
    "signal_rate", "wins", "hit_rate", "mean_signal_elapsed_minutes",
    "mean_observed_trigger_price_cents", "assumed_entry_price_cents",
    "mean_estimated_taker_fee_cents", "mean_gross_pnl_cents", "mean_net_pnl_cents",
]


def parse_csv_values(value: str, *, name: str, lower: float, upper: float, integer: bool = False) -> list[float]:
    try:
        parsed = [float(item.strip()) for item in value.split(",") if item.strip()]
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"{name} must be comma-separated numbers") from exc
    if not parsed or any(item < lower or item > upper or (integer and not item.is_integer()) for item in parsed):
        raise argparse.ArgumentTypeError(f"{name} values must be between {lower:g} and {upper:g}")
    return sorted(set(parsed))


def parse_assets(value: str) -> list[str]:
    assets = [item.strip().upper() for item in value.split(",") if item.strip()]
    if not assets or set(assets) - {"BTC", "ETH"}:
        raise argparse.ArgumentTypeError("--assets must contain BTC and/or ETH")
    return list(dict.fromkeys(assets))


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
        data_dir / f"polymarket_crypto_hourly_events_{suffix}.csv",
        data_dir / f"polymarket_crypto_hourly_price_points_{suffix}.csv",
        data_dir / f"polymarket_crypto_hourly_download_metadata_{suffix}.json",
    )


def output_paths(output_dir: Path, days: int) -> tuple[Path, Path, Path]:
    suffix = f"last_{days}_days"
    return (
        output_dir / f"polymarket_crypto_hourly_threshold_grid_{suffix}.csv",
        output_dir / f"polymarket_crypto_hourly_threshold_grid_summary_{suffix}.csv",
        output_dir / f"polymarket_crypto_hourly_threshold_grid_metadata_{suffix}.json",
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


def base_row(event: dict[str, str], minute: int, threshold_cents: float) -> dict[str, Any]:
    return {
        "asset": event["asset"],
        "event_slug": event["event_slug"],
        "event_title": event["event_title"],
        "window_start_utc": event["window_start_utc"],
        "window_end_utc": event["window_end_utc"],
        "monitor_start_minute": minute,
        "threshold_cents": threshold_cents,
        "signal_elapsed_minutes": "",
        "signal_time_utc": "",
        "selected_outcome": "",
        "observed_trigger_price_cents": "",
        "assumed_entry_price_cents": threshold_cents,
        "winning_outcome": event["winning_outcome"],
        "won": "",
        "fees_enabled": event["fees_enabled"],
        "estimated_taker_fee_cents": "",
        "gross_pnl_cents": "",
        "net_pnl_cents": "",
        "status": "pending",
    }


def process_strategy(
    event: dict[str, str],
    histories: dict[tuple[str, str, str], list[tuple[int, float]]],
    minute: int,
    threshold_cents: float,
    max_staleness_seconds: int,
) -> dict[str, Any]:
    row = base_row(event, minute, threshold_cents)
    if event.get("status") != "ready" or not event.get("winning_outcome"):
        row["status"] = "event_not_resolved"
        return row
    try:
        start = int(datetime.fromisoformat(event["window_start_utc"]).timestamp())
    except (KeyError, ValueError):
        row["status"] = "invalid_window"
        return row
    tokens = {"Up": event["up_token_id"], "Down": event["down_token_id"]}
    points_by_outcome = {
        outcome: histories.get((event["asset"], event["event_slug"], token), [])
        for outcome, token in tokens.items()
    }
    cutoff = start + minute * 60
    threshold = threshold_cents / 100
    latest: dict[str, tuple[int, float]] = {}
    for outcome, points in points_by_outcome.items():
        point = latest_point(points, cutoff, max_staleness_seconds)
        if point is None:
            row["status"] = "missing_fresh_price_at_entry_minute"
            return row
        latest[outcome] = point
    entry_favourite, (_, entry_price) = max(latest.items(), key=lambda item: (item[1][1], item[0]))
    if entry_price >= threshold:
        row["status"] = "at_or_above_threshold_at_entry_minute"
        return row

    updates: dict[int, list[tuple[str, float]]] = defaultdict(list)
    for outcome, points in points_by_outcome.items():
        for timestamp, price in points:
            if timestamp > cutoff:
                updates[timestamp].append((outcome, price))
    for timestamp in sorted(updates):
        for outcome, price in updates[timestamp]:
            latest[outcome] = (timestamp, price)
        if len(latest) != 2 or any(timestamp - point[0] > max_staleness_seconds for point in latest.values()):
            continue
        selected_outcome, (_, observed_price) = max(latest.items(), key=lambda item: (item[1][1], item[0]))
        if observed_price < threshold:
            continue
        won = selected_outcome == event["winning_outcome"]
        fee = fee_cents(threshold, truthy(event["fees_enabled"]))
        gross = (float(won) - threshold) * 100
        row.update({
            "signal_elapsed_minutes": round((timestamp - start) / 60, 4),
            "signal_time_utc": datetime.fromtimestamp(timestamp, timezone.utc).isoformat(),
            "selected_outcome": selected_outcome,
            "observed_trigger_price_cents": round(observed_price * 100, 4),
            "won": str(won).lower(),
            "estimated_taker_fee_cents": round(fee, 4),
            "gross_pnl_cents": round(gross, 4),
            "net_pnl_cents": round(gross - fee, 4),
            "status": "signal",
        })
        return row
    row["status"] = "never_observed_at_threshold_after_entry_minute"
    return row


def summarize(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    groups: dict[tuple[str, int, float], list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        groups[(str(row["asset"]), int(row["monitor_start_minute"]), float(row["threshold_cents"]))].append(row)
    result: list[dict[str, Any]] = []
    for (asset, minute, threshold), group in sorted(groups.items()):
        signals = [row for row in group if row["status"] == "signal"]
        wins = sum(row["won"] == "true" for row in signals)

        def average(field: str) -> float | str:
            return round(statistics.fmean(float(row[field]) for row in signals), 4) if signals else ""

        result.append({
            "asset": asset,
            "monitor_start_minute": minute,
            "threshold_cents": threshold,
            "total_markets": len(group),
            "eligible_signals": len(signals),
            "signal_rate": round(len(signals) / len(group), 6) if group else "",
            "wins": wins,
            "hit_rate": round(wins / len(signals), 6) if signals else "",
            "mean_signal_elapsed_minutes": average("signal_elapsed_minutes"),
            "mean_observed_trigger_price_cents": average("observed_trigger_price_cents"),
            "assumed_entry_price_cents": threshold,
            "mean_estimated_taker_fee_cents": average("estimated_taker_fee_cents"),
            "mean_gross_pnl_cents": average("gross_pnl_cents"),
            "mean_net_pnl_cents": average("net_pnl_cents"),
        })
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("output/crypto/raw"))
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto/grid"))
    parser.add_argument("--days", type=int, default=90)
    parser.add_argument("--assets", type=parse_assets, default=["BTC", "ETH"])
    parser.add_argument("--monitor-minutes", default="46,48,50")
    parser.add_argument("--threshold-cents", default="60,65,67,70")
    parser.add_argument("--max-staleness-minutes", type=int, default=2)
    args = parser.parse_args()
    if args.days < 1 or args.max_staleness_minutes < 0:
        parser.error("--days must be positive and --max-staleness-minutes must be non-negative")
    monitor_minutes = [int(value) for value in parse_csv_values(
        args.monitor_minutes, name="--monitor-minutes", lower=1, upper=59, integer=True
    )]
    thresholds = parse_csv_values(args.threshold_cents, name="--threshold-cents", lower=1, upper=99)
    events_path, prices_path, input_metadata_path = input_paths(args.data_dir, args.days)
    for path in (events_path, prices_path, input_metadata_path):
        if not path.exists():
            parser.error(f"input file not found: {path}")
    input_metadata = json.loads(input_metadata_path.read_text(encoding="utf-8"))
    assets = set(args.assets)
    events = [row for row in read_rows(events_path) if row.get("asset") in assets]
    histories = load_histories(prices_path, assets)
    rows = [
        process_strategy(event, histories, minute, threshold, args.max_staleness_minutes * 60)
        for event in events
        for minute in monitor_minutes
        for threshold in thresholds
    ]
    summary = summarize(rows)
    raw_path, summary_path, metadata_path = output_paths(args.output_dir, args.days)
    write_csv(raw_path, RAW_FIELDS, rows)
    write_csv(summary_path, SUMMARY_FIELDS, summary)
    metadata_path.parent.mkdir(parents=True, exist_ok=True)
    metadata_path.write_text(json.dumps({
        "study": "BTC/ETH hourly first-to-threshold offline grid",
        "input_window": input_metadata.get("window"),
        "assets": args.assets,
        "monitor_minutes": monitor_minutes,
        "threshold_cents": thresholds,
        "assumed_entry": "Fill at the configured threshold price when the first observed fresh quote reaches or exceeds it.",
        "entry_gate": "At the monitoring minute, the current favourite must be strictly below the configured threshold.",
        "fee_model": "0.07 * p * (1-p) USDC/share at configured entry p when fees are enabled.",
        "max_staleness_minutes": args.max_staleness_minutes,
        "events_loaded": len(events),
        "histories_loaded": len(histories),
        "rows_written": len(rows),
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "raw_output": str(raw_path.resolve()),
        "summary_output": str(summary_path.resolve()),
        "metadata_output": str(metadata_path.resolve()),
        "events_loaded": len(events),
        "histories_loaded": len(histories),
        "rows_written": len(rows),
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
