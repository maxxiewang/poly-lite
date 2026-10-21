#!/usr/bin/env python3
"""Validate a pre-specified city's intraday hybrid high-consensus rule.

At each local checkpoint T, take one trade at most:

* if the current favourite's displayed YES price is at least H, enter it at T;
* otherwise, monitor until the earlier of 17:00 local time or the event's
  actual ``closedTime`` and enter the
  first later fully-fresh panel state whose current favourite is at least H.

This is deliberately different from an all-day "first ever reaches H" rule:
an earlier crossing does not disqualify the day.  Price history is only a
display-price proxy.  It is not historical executable ask/VWAP data.
"""

from __future__ import annotations

import argparse
from bisect import bisect_right
import csv
import json
import re
import statistics
import sys
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from export_polymarket_temperature_reversals import (  # noqa: E402
    ApiClient,
    discover_city_events,
    fetch_price_batch,
    market_threshold,
    yes_data,
)
from generate_polymarket_weather_city_starts import market_date_from_slug  # noqa: E402


DETAIL_FIELDS = [
    "market_date", "checkpoint_local", "threshold_cents", "entry_kind",
    "entry_decision_local", "entry_price_observed_local", "selected_bucket",
    "selected_price_cents", "runner_up_bucket", "runner_up_price_cents",
    "favourite_lead_cents", "winning_bucket", "won", "proxy_pnl_cents", "stake_proxy_pnl_usd",
    "event_slug", "status",
]

GRID_FIELDS = [
    "checkpoint_local", "threshold_cents",
    "checkpoint_days", "signals", "wins", "hit_rate", "mean_display_price_cents",
    "mean_proxy_pnl_cents", "total_stake_proxy_pnl_usd", "mean_stake_proxy_pnl_usd",
    "checkpoint_entries", "later_entries",
]

DEFAULT_THRESHOLDS_CENTS = ",".join(str(value) for value in range(60, 86))


def parse_time(value: Any) -> int | None:
    if not value:
        return None
    raw = str(value).replace("Z", "+00:00")
    match = re.match(r"^(.*\.)(\d+)([+-]\d{2}:\d{2})$", raw)
    if match:
        raw = f"{match.group(1)}{match.group(2)[:6].ljust(6, '0')}{match.group(3)}"
    try:
        return int(datetime.fromisoformat(raw).timestamp())
    except ValueError:
        return None


def parse_ints(value: str, *, name: str, minimum: int, maximum: int) -> list[int]:
    try:
        values = sorted({int(item.strip()) for item in value.split(",") if item.strip()})
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"{name} must be comma-separated integers") from exc
    if not values or any(item < minimum or item > maximum for item in values):
        raise argparse.ArgumentTypeError(f"{name} must be between {minimum} and {maximum}")
    return values


def monitor_cutoff(market_day: date, zone: ZoneInfo, closed_time: int) -> int:
    """Stop at the earlier of actual market close and the fixed 17:00 local window."""
    return min(closed_time, int(datetime.combine(market_day, time(17), tzinfo=zone).timestamp()))


def parse_checkpoint_times(value: str) -> list[time]:
    values: list[time] = []
    for raw in value.split(","):
        try:
            parsed = time.fromisoformat(raw.strip())
        except ValueError as exc:
            raise argparse.ArgumentTypeError("checkpoint times must be HH:MM, comma-separated") from exc
        if parsed.second or parsed.microsecond:
            raise argparse.ArgumentTypeError("checkpoint times must be whole minutes")
        values.append(parsed)
    if not values:
        raise argparse.ArgumentTypeError("at least one checkpoint time is required")
    return sorted(set(values))


def final_winner(markets: list[dict[str, Any]]) -> dict[str, Any] | None:
    settled: list[tuple[dict[str, Any], float]] = []
    for market in markets:
        try:
            _, final_price = yes_data(market)
        except (StopIteration, ValueError, TypeError, json.JSONDecodeError):
            return None
        settled.append((market, final_price))
    winners = [market for market, price in settled if price >= 0.99]
    if len(winners) != 1 or any(price > 0.01 for market, price in settled if market is not winners[0]):
        return None
    return winners[0]


def rank_favourite(
    panel: list[dict[str, Any]], latest: dict[str, tuple[int, float]], timestamp: int, max_age: int
) -> list[dict[str, Any]] | None:
    """Return the fully fresh active panel at timestamp, sorted by YES price."""
    active = [item for item in panel if int(item["start_ts"]) <= timestamp]
    if not active:
        return None
    candidates: list[dict[str, Any]] = []
    for item in active:
        point = latest.get(str(item["token"]))
        if point is None or timestamp - point[0] > max_age:
            return None
        candidates.append({**item, "observed_ts": point[0], "price": point[1]})
    return sorted(
        candidates,
        key=lambda item: (
            -float(item["price"]),
            float(item["bucket_order"]) if item["bucket_order"] is not None else float("inf"),
            str(item["title"]),
            str(item["token"]),
        ),
    )


def panel_at(
    panel: list[dict[str, Any]], histories: dict[str, list[dict[str, Any]]], timestamp: int, max_age: int
) -> list[dict[str, Any]] | None:
    latest: dict[str, tuple[int, float]] = {}
    for item in panel:
        points: list[tuple[int, float]] = []
        for point in histories.get(str(item["token"]), []):
            try:
                point_ts, price = int(point["t"]), float(point["p"])
            except (KeyError, TypeError, ValueError):
                continue
            if timestamp - max_age <= point_ts <= timestamp and 0 <= price <= 1:
                points.append((point_ts, price))
        if points:
            latest[str(item["token"])] = max(points)
    return rank_favourite(panel, latest, timestamp, max_age)


def first_signals_after(
    panel: list[dict[str, Any]], histories: dict[str, list[dict[str, Any]]], start_ts: int,
    end_ts: int, thresholds: list[float], max_age: int,
) -> dict[float, tuple[int, list[dict[str, Any]]] | None]:
    """Find every threshold's first later signal in one price-series scan."""
    updates: dict[int, list[tuple[str, float]]] = defaultdict(list)
    latest: dict[str, tuple[int, float]] = {}
    for item in panel:
        token = str(item["token"])
        for point in histories.get(token, []):
            try:
                point_ts, price = int(point["t"]), float(point["p"])
            except (KeyError, TypeError, ValueError):
                continue
            if not 0 <= price <= 1 or point_ts >= end_ts:
                continue
            if point_ts <= start_ts and point_ts >= start_ts - max_age:
                current = latest.get(token)
                if current is None or point_ts > current[0]:
                    latest[token] = (point_ts, price)
            elif start_ts < point_ts < end_ts:
                updates[point_ts].append((token, price))
    signals: dict[float, tuple[int, list[dict[str, Any]]] | None] = {threshold: None for threshold in thresholds}
    remaining = set(thresholds)
    for timestamp in sorted(updates):
        for token, price in updates[timestamp]:
            latest[token] = (timestamp, price)
        ranked = rank_favourite(panel, latest, timestamp, max_age)
        if ranked:
            price = float(ranked[0]["price"])
            for threshold in [item for item in remaining if price >= item]:
                signals[threshold] = (timestamp, ranked)
                remaining.remove(threshold)
            if not remaining:
                break
    return signals


def first_signal_after(
    panel: list[dict[str, Any]], histories: dict[str, list[dict[str, Any]]], start_ts: int,
    end_ts: int, threshold: float, max_age: int,
) -> tuple[int, list[dict[str, Any]]] | None:
    """Compatibility wrapper for a one-threshold replay."""
    return first_signals_after(panel, histories, start_ts, end_ts, [threshold], max_age)[threshold]


def base_row(event: dict[str, Any], checkpoint: datetime, threshold_cents: int) -> dict[str, Any]:
    market_day = market_date_from_slug(event)
    return {
        "market_date": market_day.isoformat() if market_day else "",
        "checkpoint_local": checkpoint.isoformat(), "threshold_cents": threshold_cents,
        "entry_kind": "", "entry_decision_local": "", "entry_price_observed_local": "",
        "selected_bucket": "", "selected_price_cents": "", "runner_up_bucket": "",
        "runner_up_price_cents": "", "favourite_lead_cents": "", "winning_bucket": "",
        "won": "", "proxy_pnl_cents": "", "stake_proxy_pnl_usd": "",
        "event_slug": str(event.get("slug") or ""), "status": "pending",
    }


def fill_signal(
    row: dict[str, Any], ranked: list[dict[str, Any]], entry_ts: int, decision_ts: int,
    winner_token: str, winner_title: str, zone: ZoneInfo, entry_kind: str,
) -> None:
    selected = ranked[0]
    runner = ranked[1] if len(ranked) > 1 else None
    won = str(selected["token"]) == winner_token
    row.update({
        "entry_kind": entry_kind,
        "entry_decision_local": datetime.fromtimestamp(decision_ts, timezone.utc).astimezone(zone).isoformat(),
        "entry_price_observed_local": datetime.fromtimestamp(int(selected["observed_ts"]), timezone.utc).astimezone(zone).isoformat(),
        "selected_bucket": str(selected["title"]),
        "selected_price_cents": round(float(selected["price"]) * 100, 4),
        "runner_up_bucket": str(runner["title"]) if runner else "",
        "runner_up_price_cents": round(float(runner["price"]) * 100, 4) if runner else "",
        "favourite_lead_cents": round((float(selected["price"]) - float(runner["price"])) * 100, 4) if runner else "",
        "winning_bucket": winner_title, "won": "true" if won else "false",
        "proxy_pnl_cents": round(((1.0 if won else 0.0) - float(selected["price"])) * 100, 4),
        "stake_proxy_pnl_usd": round(((1.0 / float(selected["price"])) - 1.0) if won else -1.0, 6),
        "status": "signal",
    })


def process_event(
    client: ApiClient, event: dict[str, Any], checkpoint_times: list[time], thresholds: list[int], zone: ZoneInfo,
    fidelity: int, max_age: int,
) -> list[dict[str, Any]]:
    market_day = market_date_from_slug(event)
    if market_day is None:
        return []
    checkpoints = [datetime.combine(market_day, clock, tzinfo=zone) for clock in checkpoint_times]
    rows = [base_row(event, checkpoint, threshold) for checkpoint in checkpoints for threshold in thresholds]
    markets = [market for market in event.get("markets", []) if isinstance(market, dict)]
    winner = final_winner(markets)
    if winner is None:
        for row in rows:
            row["status"] = "no_unique_final_winner"
        return rows
    try:
        winner_token = str(yes_data(winner)[0])
    except (StopIteration, ValueError, TypeError, json.JSONDecodeError):
        for row in rows:
            row["status"] = "winner_outcome_data_invalid"
        return rows
    winner_title = str(winner.get("groupItemTitle") or winner.get("question") or "")
    panel: list[dict[str, Any]] = []
    for market in markets:
        try:
            token, _ = yes_data(market)
        except (StopIteration, ValueError, TypeError, json.JSONDecodeError):
            for row in rows:
                row["status"] = "market_outcome_data_invalid"
            return rows
        start_ts = parse_time(market.get("startDate") or event.get("startDate") or event.get("creationDate"))
        if start_ts is None:
            for row in rows:
                row["status"] = "market_start_missing"
            return rows
        panel.append({
            "token": str(token), "title": str(market.get("groupItemTitle") or market.get("question") or ""),
            "bucket_order": market_threshold(market), "start_ts": start_ts,
        })
    closed_time = parse_time(event.get("closedTime"))
    if closed_time is None:
        for row in rows:
            row["status"] = "event_close_missing"
        return rows
    monitor_end = monitor_cutoff(market_day, zone, closed_time)
    fetch_start = min(int(checkpoint.timestamp()) for checkpoint in checkpoints) - max_age
    fetch_rows = [{**item, "_token": item["token"], "_start_ts": fetch_start, "_end_ts": monitor_end} for item in panel]
    try:
        histories = fetch_price_batch(client, fetch_rows, fidelity)
    except RuntimeError:
        # Preserve the date as an explicit coverage failure rather than
        # aborting a lengthy study and silently losing every later date.
        for row in rows:
            row["status"] = "price_history_request_failed"
        return rows
    if not any(histories.values()):
        for row in rows:
            row["status"] = "price_history_empty"
        return rows
    for checkpoint in checkpoints:
        checkpoint_ts = int(checkpoint.timestamp())
        group = [row for row in rows if row["checkpoint_local"] == checkpoint.isoformat()]
        if checkpoint_ts >= closed_time:
            for row in group:
                row["status"] = "market_ended_before_checkpoint"
            continue
        ranked = panel_at(panel, histories, checkpoint_ts, max_age)
        if not ranked:
            for row in group:
                row["status"] = "no_fresh_panel_at_checkpoint"
            continue
        waiting_thresholds = sorted({float(row["threshold_cents"]) / 100 for row in group if float(ranked[0]["price"]) < float(row["threshold_cents"]) / 100})
        delayed_by_threshold = first_signals_after(panel, histories, checkpoint_ts, monitor_end, waiting_thresholds, max_age) if waiting_thresholds else {}
        for row in group:
            threshold = float(row["threshold_cents"]) / 100
            if float(ranked[0]["price"]) >= threshold:
                fill_signal(row, ranked, checkpoint_ts, checkpoint_ts, winner_token, winner_title, zone, "checkpoint")
                continue
            delayed = delayed_by_threshold[threshold]
            if delayed is None:
                row["status"] = "no_signal_before_end"
            else:
                entry_ts, entry_ranked = delayed
                fill_signal(row, entry_ranked, entry_ts, entry_ts, winner_token, winner_title, zone, "later_first_reach")
    return rows


def archived_states(
    panel: list[dict[str, Any]], histories: dict[str, list[dict[str, Any]]], checkpoints: list[datetime],
    thresholds: list[float], trade_end: int, max_age: int,
) -> tuple[dict[int, list[dict[str, Any]] | None], dict[float, tuple[list[int], list[list[dict[str, Any]]]]]]:
    """Build all checkpoint states and all delayed crossings in one event scan."""
    updates: dict[int, list[tuple[str, float]]] = defaultdict(list)
    for item in panel:
        for point in histories.get(str(item["token"]), []):
            try:
                timestamp, price = int(point["t"]), float(point["p"])
            except (KeyError, TypeError, ValueError):
                continue
            if 0 <= price <= 1 and timestamp < trade_end:
                updates[timestamp].append((str(item["token"]), price))
    ordered = sorted(updates)
    latest: dict[str, tuple[int, float]] = {}
    snapshots: dict[int, list[dict[str, Any]] | None] = {}
    cursor = 0
    for checkpoint in sorted(int(item.timestamp()) for item in checkpoints):
        while cursor < len(ordered) and ordered[cursor] <= checkpoint:
            timestamp = ordered[cursor]
            for token, price in updates[timestamp]:
                latest[token] = (timestamp, price)
            cursor += 1
        snapshots[checkpoint] = rank_favourite(panel, latest, checkpoint, max_age)

    signals: dict[float, tuple[list[int], list[list[dict[str, Any]]]]] = {
        threshold: ([], []) for threshold in thresholds
    }
    latest = {}
    first_checkpoint = min(int(item.timestamp()) for item in checkpoints)
    for timestamp in ordered:
        for token, price in updates[timestamp]:
            latest[token] = (timestamp, price)
        if timestamp < first_checkpoint:
            continue
        ranked = rank_favourite(panel, latest, timestamp, max_age)
        if not ranked:
            continue
        price = float(ranked[0]["price"])
        for threshold in thresholds:
            if price >= threshold:
                signals[threshold][0].append(timestamp)
                signals[threshold][1].append(ranked)
    return snapshots, signals


def process_archived_event(
    metadata: list[dict[str, str]], histories: dict[str, list[dict[str, Any]]], checkpoint_times: list[time],
    thresholds: list[int], zone: ZoneInfo, max_age: int, *, cutoff_clock: time = time(17),
) -> list[dict[str, Any]]:
    """Replay one event from the local full-history CSV archive, with no API calls."""
    event = {"slug": metadata[0]["event_slug"]}
    market_day = date.fromisoformat(metadata[0]["market_date"])
    checkpoints = [datetime.combine(market_day, clock, tzinfo=zone) for clock in checkpoint_times]
    rows = [base_row(event, checkpoint, threshold) for checkpoint in checkpoints for threshold in thresholds]
    # Archives already carry the authoritative market date.  Do not derive it
    # again from a city slug: compound city names such as Buenos Aires are not
    # guaranteed to be supported by the generic slug parser.
    for row in rows:
        row["market_date"] = market_day.isoformat()
    winners = [item for item in metadata if item.get("is_winner") == "true"]
    if len(winners) != 1:
        for row in rows:
            row["status"] = "no_unique_final_winner"
        return rows
    winner_token, winner_title = winners[0]["yes_token"], winners[0]["bucket_title"]
    closed_time = parse_time(metadata[0].get("event_closed_utc"))
    trade_start = parse_time(metadata[0].get("event_start_utc"))
    if closed_time is None or trade_start is None:
        for row in rows:
            row["status"] = "archive_close_time_missing"
        return rows
    monitor_end = min(closed_time, int(datetime.combine(market_day, cutoff_clock, tzinfo=zone).timestamp()))
    panel = [
        {
            "token": item["yes_token"], "title": item["bucket_title"],
            "bucket_order": float(item["bucket_threshold"]) if item.get("bucket_threshold") else None,
            "start_ts": trade_start,
        }
        for item in metadata
    ]
    if not any(histories.values()):
        for row in rows:
            row["status"] = "price_history_empty"
        return rows
    threshold_values = [float(threshold) / 100 for threshold in thresholds]
    # Allow an immediate decision at the final checkpoint, but never use a
    # settlement/close point. Later monitoring remains strictly before cutoff.
    snapshots, signals = archived_states(panel, histories, checkpoints, threshold_values, min(closed_time, monitor_end + 1), max_age)
    for checkpoint in checkpoints:
        checkpoint_ts = int(checkpoint.timestamp())
        group = [row for row in rows if row["checkpoint_local"] == checkpoint.isoformat()]
        if checkpoint_ts >= closed_time:
            for row in group:
                row["status"] = "market_ended_before_checkpoint"
            continue
        ranked = snapshots[checkpoint_ts]
        if not ranked:
            for row in group:
                row["status"] = "no_fresh_panel_at_checkpoint"
            continue
        for row in group:
            threshold = float(row["threshold_cents"]) / 100
            if float(ranked[0]["price"]) >= threshold:
                fill_signal(row, ranked, checkpoint_ts, checkpoint_ts, winner_token, winner_title, zone, "checkpoint")
                continue
            signal_times, signal_ranks = signals[threshold]
            signal_index = bisect_right(signal_times, checkpoint_ts)
            if signal_index >= len(signal_times) or signal_times[signal_index] >= monitor_end:
                row["status"] = "no_signal_before_end"
            else:
                entry_ts, entry_ranked = signal_times[signal_index], signal_ranks[signal_index]
                fill_signal(row, entry_ranked, entry_ts, entry_ts, winner_token, winner_title, zone, "later_first_reach")
    return rows


def replay_archive(
    markets_path: Path, prices_path: Path, checkpoint_times: list[time], thresholds: list[int], zone: ZoneInfo, max_age: int,
) -> tuple[str, list[dict[str, Any]]]:
    """Stream an ordered raw-price archive without loading millions of points at once."""
    metadata_by_day: dict[str, list[dict[str, str]]] = defaultdict(list)
    city = ""
    with markets_path.open(encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            metadata_by_day[row["market_date"]].append(row)
            city = city or row.get("city", "")
    output: list[dict[str, Any]] = []
    current_day = ""
    histories: dict[str, list[dict[str, Any]]] = defaultdict(list)

    def flush() -> None:
        nonlocal histories
        if current_day and current_day in metadata_by_day:
            output.extend(process_archived_event(metadata_by_day[current_day], histories, checkpoint_times, thresholds, zone, max_age))
        histories = defaultdict(list)

    with prices_path.open(encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            day = row["market_date"]
            if current_day and day != current_day:
                flush()
            current_day = day
            histories[row["yes_token"]].append({"t": row["timestamp"], "p": row["price"]})
    flush()
    seen_days = {row["market_date"] for row in output}
    for day, metadata in metadata_by_day.items():
        if day not in seen_days:
            output.extend(process_archived_event(metadata, {}, checkpoint_times, thresholds, zone, max_age))
    return city, output


def mean_or_none(rows: list[dict[str, Any]], key: str) -> float | None:
    return round(statistics.fmean(float(row[key]) for row in rows), 4) if rows else None


def stats(rows: list[dict[str, Any]]) -> dict[str, Any]:
    signals = [row for row in rows if row["status"] == "signal"]
    wins = sum(row["won"] == "true" for row in signals)
    return {
        "checkpoint_days": sum(row["status"] in {"signal", "no_signal_before_end"} for row in rows),
        "signals": len(signals), "wins": wins,
        "hit_rate": round(wins / len(signals), 4) if signals else None,
        "mean_display_price_cents": mean_or_none(signals, "selected_price_cents"),
        "mean_proxy_pnl_cents": mean_or_none(signals, "proxy_pnl_cents"),
        "total_stake_proxy_pnl_usd": round(sum(float(row["stake_proxy_pnl_usd"]) for row in signals), 6) if signals else None,
        "mean_stake_proxy_pnl_usd": mean_or_none(signals, "stake_proxy_pnl_usd"),
        "checkpoint_entries": sum(row["entry_kind"] == "checkpoint" for row in signals),
        "later_entries": sum(row["entry_kind"] == "later_first_reach" for row in signals),
    }


def candidate_key(row: dict[str, Any]) -> tuple[str, int]:
    return row["checkpoint_local"][11:16], int(row["threshold_cents"])


def summarize(rows: list[dict[str, Any]], city: str) -> dict[str, Any]:
    by_rule: dict[tuple[str, int], list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        by_rule[candidate_key(row)].append(row)
    dates = sorted({row["market_date"] for row in rows if row["market_date"]})
    results: list[dict[str, Any]] = []
    for (checkpoint, threshold), group in sorted(by_rule.items()):
        results.append({"checkpoint_local": checkpoint, "threshold_cents": threshold, **stats(group)})
    candidates = [row for row in results if row["mean_stake_proxy_pnl_usd"] is not None]
    selected: dict[str, Any] | None = None
    if candidates:
        selected = max(
            candidates,
            key=lambda row: (
                float(row["total_stake_proxy_pnl_usd"]), float(row["mean_stake_proxy_pnl_usd"]), int(row["signals"]),
                -int(row["threshold_cents"]),
                -(int(row["checkpoint_local"][:2]) * 60 + int(row["checkpoint_local"][3:5])),
            ),
        )
    return {
        "study": f"{city} intraday hybrid favourite threshold grid",
        "rule": "At checkpoint T: enter the current favourite if display price >= H; otherwise enter the first later (strictly after T) fresh-panel favourite with display price >= H; at most one entry per target date; monitoring stops at the earlier of 17:00 local time or the event's actual closedTime.",
        "price_basis": "CLOB prices-history p; a historical display-price proxy, not confirmed executable ask/VWAP, depth, or fee-inclusive PnL.",
        "analysis_population": {"method": "all_settled_market_days", "market_dates": len(dates)},
        "stake_basis": "Fixed 1 USD nominal stake per signal; displayed-price proxy PnL is y / p - 1 USD, where y is the final YES settlement value and p is the historical displayed YES price.",
        "grid": results,
        "selected_by_full_sample_stake_proxy_pnl": selected,
        "selection_note": "The selection maximizes total fixed-1-USD displayed-price proxy PnL over the full sample. It is descriptive, not an out-of-sample estimate or a claim of executable profitability.",
    }


def selected_detail_rows(rows: list[dict[str, Any]], selected: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Return the complete daily state-machine replay for the selected rule only."""
    if selected is None:
        return []
    selected_key = (str(selected["checkpoint_local"]), int(selected["threshold_cents"]))
    return [row for row in rows if candidate_key(row) == selected_key]


def archive_audit(markets_path: Path, prices_path: Path) -> dict[str, Any]:
    """Surface the downloader's settled-market coverage and close-time gaps."""
    audit: dict[str, Any] = {
        "market_metadata_csv": str(markets_path.resolve()),
        "price_history_csv": str(prices_path.resolve()),
        "price_history_stop_basis": "event.closedTime (actual settled-market close)",
    }
    manifest_name = markets_path.name.replace("_temperature_markets", "_temperature_history").replace(
        ".csv", ".manifest.json"
    )
    manifest_path = markets_path.with_name(manifest_name)
    if not manifest_path.is_file():
        audit["manifest"] = "not_found"
        return audit
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        audit["manifest"] = "unreadable"
        return audit
    audit.update({
        "manifest": str(manifest_path.resolve()),
        "events_discovered": manifest.get("events_found"),
        "events_missing_actual_closed_time": manifest.get("events_missing_actual_closed_time", []),
        "events_with_missing_or_invalid_history": manifest.get("events_with_missing_or_invalid_history", []),
    })
    return audit


def write_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=DETAIL_FIELDS)
        writer.writeheader()
        writer.writerows(rows)


def write_grid_csv(path: Path, grid: list[dict[str, Any]]) -> None:
    """Write the nested rule statistics as one sortable row per candidate."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=GRID_FIELDS)
        writer.writeheader()
        for rule in grid:
            writer.writerow(rule)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--city", required=True)
    parser.add_argument("--market-archive", type=Path, help="Local full market metadata CSV; requires --price-archive")
    parser.add_argument("--price-archive", type=Path, help="Local full price-history CSV; requires --market-archive")
    parser.add_argument("--days", type=int, default=180)
    parser.add_argument("--start-date", type=date.fromisoformat)
    parser.add_argument("--end-date", type=date.fromisoformat)
    parser.add_argument("--hours", help="Optional whole-hour checkpoints; replaces the 10:00–17:00 / 5m default")
    parser.add_argument("--checkpoint-times", help="Optional HH:MM list; replaces default, e.g. 12:45,12:50,13:00")
    parser.add_argument("--thresholds-cents", default=DEFAULT_THRESHOLDS_CENTS)
    parser.add_argument("--timezone", default="Asia/Shanghai")
    parser.add_argument("--fidelity", type=int, default=1)
    parser.add_argument("--max-staleness-minutes", type=int, default=5)
    parser.add_argument("--request-delay", type=float, default=0.25)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--summary-output", type=Path)
    parser.add_argument("--grid-output", type=Path, help="Optional flattened candidate-statistics CSV")
    args = parser.parse_args()
    if args.days < 1 or args.fidelity < 1 or args.max_staleness_minutes < 0:
        parser.error("days and fidelity must be positive; staleness must be non-negative")
    if bool(args.market_archive) != bool(args.price_archive):
        parser.error("--market-archive and --price-archive must be supplied together")
    checkpoint_times = parse_checkpoint_times(args.checkpoint_times) if args.checkpoint_times else (
        [time(hour) for hour in parse_ints(args.hours, name="hours", minimum=0, maximum=23)] if args.hours else
        [time(hour, minute) for hour in range(10, 17) for minute in range(0, 60, 5)] + [time(17)]
    )
    thresholds = parse_ints(args.thresholds_cents, name="thresholds-cents", minimum=1, maximum=100)
    try:
        zone = ZoneInfo(args.timezone)
    except Exception as exc:
        parser.error(f"invalid timezone: {exc}")
    end = args.end_date or (datetime.now(zone).date() - timedelta(days=1))
    start = args.start_date or (end - timedelta(days=args.days - 1))
    if start > end:
        parser.error("start date must not be after end date")
    city_slug = re.sub(r"\s+", "_", args.city.strip().casefold())
    output = args.output or Path(f"output/weather/polymarket_{city_slug}_hybrid_threshold_grid_last_{args.days}_days.csv")
    summary_output = args.summary_output or output.with_suffix(".summary.json")
    client: ApiClient | None = None
    if args.market_archive and args.price_archive:
        archive_city, rows = replay_archive(args.market_archive, args.price_archive, checkpoint_times, thresholds, zone, args.max_staleness_minutes * 60)
        if archive_city.casefold() != args.city.casefold():
            parser.error(f"archive city {archive_city!r} does not match --city {args.city!r}")
    else:
        client = ApiClient(request_delay=args.request_delay)
        rows = []
        events = discover_city_events(client, args.city, start, end)
        for index, event in enumerate(events, start=1):
            market_day = market_date_from_slug(event)
            print(f"[{index}/{len(events)}] {market_day or event.get('slug')}", file=sys.stderr, flush=True)
            rows.extend(process_event(client, event, checkpoint_times, thresholds, zone, args.fidelity, args.max_staleness_minutes * 60))
    rows.sort(key=lambda row: (row["market_date"], row["checkpoint_local"], int(row["threshold_cents"])))
    report = summarize(rows, args.city)
    # An archive can cover a different range from the CLI discovery window.
    # Report the dates actually replayed so the study remains auditable.
    replayed_dates = sorted({row["market_date"] for row in rows if row["market_date"]})
    report["market_date_range"] = (
        {"start": replayed_dates[0], "end": replayed_dates[-1]}
        if args.market_archive and replayed_dates
        else {"start": start.isoformat(), "end": end.isoformat()}
    )
    report["timezone"] = args.timezone
    report["fidelity_minutes"] = args.fidelity
    report["max_staleness_minutes"] = args.max_staleness_minutes
    report["grid_parameters"] = {
        "checkpoint_local_times": [checkpoint.strftime("%H:%M") for checkpoint in checkpoint_times],
        "threshold_cents": thresholds,
    }
    report["data_source"] = "local_full_archive" if args.market_archive else "Polymarket public APIs"
    if args.market_archive and args.price_archive:
        report["archive"] = archive_audit(args.market_archive, args.price_archive)
    selected_rows = selected_detail_rows(rows, report["selected_by_full_sample_stake_proxy_pnl"])
    report["selected_detail"] = {
        "contains": "one complete per-market-day state-machine replay for the single selected rule",
        "daily_state_rows": len(selected_rows),
        "replay_status_counts": dict(sorted(Counter(row["status"] for row in selected_rows).items())),
    }
    write_csv(output, selected_rows)
    summary_output.parent.mkdir(parents=True, exist_ok=True)
    summary_output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if args.grid_output:
        write_grid_csv(args.grid_output, report["grid"])
    print(json.dumps({
        "detail_output": str(output.resolve()), "summary_output": str(summary_output.resolve()),
        "grid_output": str(args.grid_output.resolve()) if args.grid_output else None,
        "api_requests": client.requests if client else 0, "api_retries": client.retries if client else 0,
        "data_source": "local_full_archive" if args.market_archive else "Polymarket public APIs",
        "selected": report["selected_by_full_sample_stake_proxy_pnl"],
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
