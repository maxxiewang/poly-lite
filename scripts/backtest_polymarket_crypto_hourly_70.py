#!/usr/bin/env python3
"""Backtest >=70c favourite rules on Polymarket BTC/ETH hourly markets.

The event may be open long before its settlement candle.  This script only
looks at the one-hour resolution window: ``event.endDate - 1 hour`` through
``event.endDate``.  It writes one raw CSV per rule plus a compact summary CSV.

Important: ``prices-history`` returns an undocumented historical price point
(``p``), not a historical executable ask.  Gross and net PnL columns are
therefore price-series proxies.  The net proxy applies the documented crypto
taker-fee curve when Gamma marks the market as fee-enabled, but it still does
not include the historical bid/ask spread or depth.
"""

from __future__ import annotations

import argparse
import csv
import json
import statistics
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterable
from urllib.parse import urlencode


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from export_polymarket_temperature_reversals import (  # noqa: E402
    ApiClient,
    fetch_price_batch,
    group_price_batches,
    parse_json_array,
    parse_time,
)


GAMMA_EVENTS_KEYSET_API = "https://gamma-api.polymarket.com/events/keyset"
ASSETS = {"BTC": "Bitcoin", "ETH": "Ethereum"}
HOURLY_SERIES_IDS = {"BTC": "10114", "ETH": "10117"}
RAW_FIELDS = [
    "asset", "event_slug", "event_title", "window_start_utc", "window_end_utc",
    "rule", "signal_elapsed_minutes", "signal_time_utc", "selected_outcome",
    "historical_price_cents", "winning_outcome", "won", "fees_enabled",
    "estimated_taker_fee_cents", "gross_proxy_pnl_cents", "net_proxy_pnl_cents", "status",
]
SUMMARY_FIELDS = [
    "asset", "rule", "signal_elapsed_minutes", "eligible_signals", "wins", "hit_rate",
    "mean_historical_price_cents", "mean_estimated_taker_fee_cents",
    "mean_gross_proxy_pnl_cents", "mean_net_proxy_pnl_cents",
]


def parse_assets(value: str) -> list[str]:
    items = [item.strip().upper() for item in value.split(",") if item.strip()]
    unknown = sorted(set(items) - ASSETS.keys())
    if not items or unknown:
        raise argparse.ArgumentTypeError(f"--assets must be drawn from {', '.join(ASSETS)}")
    return list(dict.fromkeys(items))


def parse_minutes(value: str) -> list[int]:
    try:
        minutes = sorted({int(item.strip()) for item in value.split(",") if item.strip()})
    except ValueError as exc:
        raise argparse.ArgumentTypeError("--critical-minutes must be comma-separated integers") from exc
    if not minutes or any(minute < 1 or minute >= 60 for minute in minutes):
        raise argparse.ArgumentTypeError("--critical-minutes must be between 1 and 59")
    return minutes


def truthy(value: Any) -> bool:
    return value is True or str(value).casefold() == "true"


def outcome_tokens(market: dict[str, Any]) -> list[tuple[str, str, float]]:
    outcomes = parse_json_array(market.get("outcomes"))
    prices = parse_json_array(market.get("outcomePrices"))
    tokens = parse_json_array(market.get("clobTokenIds"))
    if len(outcomes) != 2 or len(prices) != 2 or len(tokens) != 2:
        raise ValueError("expected a binary market")
    parsed = [(str(outcome), str(token), float(price)) for outcome, token, price in zip(outcomes, tokens, prices)]
    names = {outcome.casefold() for outcome, _, _ in parsed}
    if names != {"up", "down"}:
        raise ValueError("expected Up and Down outcomes")
    return parsed


def discover_hourly_events(client: ApiClient, asset: str, start_ts: int, end_ts: int) -> list[dict[str, Any]]:
    """Discover resolved events from Polymarket's dedicated hourly series."""
    found: dict[str, dict[str, Any]] = {}
    cursor = ""
    seen_cursors: set[str] = set()
    while True:
        params: dict[str, Any] = {
            "series_id": HOURLY_SERIES_IDS[asset],
            "closed": "true",
            "limit": 500,
            "order": "endDate",
            "ascending": "false",
            # The candle starts one hour before endDate, so include one extra hour.
            "end_date_min": datetime.fromtimestamp(start_ts, timezone.utc).isoformat().replace("+00:00", "Z"),
            "end_date_max": datetime.fromtimestamp(end_ts + 3600, timezone.utc).isoformat().replace("+00:00", "Z"),
        }
        if cursor:
            params["after_cursor"] = cursor
        payload = client.json(f"{GAMMA_EVENTS_KEYSET_API}?{urlencode(params)}")
        if not isinstance(payload, dict) or not isinstance(payload.get("events"), list):
            raise ValueError("unexpected Gamma keyset response")
        for event in payload["events"]:
            if not isinstance(event, dict) or not truthy(event.get("closed")):
                continue
            end = parse_time(event.get("endDate"))
            slug = str(event.get("slug") or "")
            if not slug or end is None:
                continue
            window_start = end - 3600
            if start_ts <= window_start < end_ts:
                found[slug] = event
        next_cursor = str(payload.get("next_cursor") or "")
        if not next_cursor or next_cursor in seen_cursors:
            break
        seen_cursors.add(next_cursor)
        cursor = next_cursor
    return sorted(found.values(), key=lambda event: (parse_time(event.get("endDate")) or 0, str(event.get("slug") or "")))


def base_row(asset: str, event: dict[str, Any], rule: str, elapsed: float | int | str = "") -> dict[str, Any]:
    end = parse_time(event.get("endDate"))
    if end is None:
        raise ValueError("event endDate missing")
    return {
        "asset": asset,
        "event_slug": str(event.get("slug") or ""),
        "event_title": str(event.get("title") or ""),
        "window_start_utc": datetime.fromtimestamp(end - 3600, timezone.utc).isoformat(),
        "window_end_utc": datetime.fromtimestamp(end, timezone.utc).isoformat(),
        "rule": rule,
        "signal_elapsed_minutes": elapsed,
        "signal_time_utc": "",
        "selected_outcome": "",
        "historical_price_cents": "",
        "winning_outcome": "",
        "won": "",
        "fees_enabled": "",
        "estimated_taker_fee_cents": "",
        "gross_proxy_pnl_cents": "",
        "net_proxy_pnl_cents": "",
        "status": "pending",
    }


def final_winner(tokens: list[tuple[str, str, float]]) -> tuple[str, str] | None:
    winners = [(outcome, token) for outcome, token, price in tokens if price >= 0.99]
    losers = [price for _, _, price in tokens if price <= 0.01]
    return winners[0] if len(winners) == 1 and len(losers) == 1 else None


def latest_point(points: Iterable[dict[str, Any]], cutoff: int, max_age: int) -> tuple[int, float] | None:
    candidates: list[tuple[int, float]] = []
    for point in points:
        try:
            timestamp, price = int(point["t"]), float(point["p"])
        except (KeyError, TypeError, ValueError):
            continue
        if cutoff - max_age <= timestamp <= cutoff and 0 <= price <= 1:
            candidates.append((timestamp, price))
    return max(candidates, default=None)


def fill_signal(
    row: dict[str, Any], *, timestamp: int, selected: tuple[str, str, float], winner: tuple[str, str], fees_enabled: bool
) -> None:
    outcome, _, price = selected
    won = selected[1] == winner[1]
    fee = 0.07 * price * (1 - price) if fees_enabled else 0.0
    row.update({
        "signal_time_utc": datetime.fromtimestamp(timestamp, timezone.utc).isoformat(),
        "selected_outcome": outcome,
        "historical_price_cents": round(price * 100, 4),
        "winning_outcome": winner[0],
        "won": "true" if won else "false",
        "fees_enabled": str(fees_enabled).lower(),
        "estimated_taker_fee_cents": round(fee * 100, 4),
        "gross_proxy_pnl_cents": round((float(won) - price) * 100, 4),
        "net_proxy_pnl_cents": round((float(won) - price - fee) * 100, 4),
        "status": "signal",
    })


def process_event(
    asset: str,
    event: dict[str, Any],
    histories: dict[str, list[dict[str, Any]]],
    threshold: float,
    critical_minutes: list[int],
    delayed_entry_minutes: list[int],
    max_age: int,
) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any]]:
    first = base_row(asset, event, "first_reach_70")
    fixed = [base_row(asset, event, "fixed_minute_70", minute) for minute in critical_minutes]
    delayed = [
        base_row(asset, event, f"post_{minute}_minute_first_70", minute)
        for minute in delayed_entry_minutes
    ]
    markets = [market for market in event.get("markets", []) if isinstance(market, dict)]
    if len(markets) != 1:
        for row in [first, *fixed, *delayed]:
            row["status"] = "market_shape_invalid"
        return first, fixed, delayed
    market = markets[0]
    try:
        tokens = outcome_tokens(market)
    except (ValueError, TypeError, json.JSONDecodeError):
        for row in [first, *fixed, *delayed]:
            row["status"] = "outcome_data_invalid"
        return first, fixed, delayed
    winner = final_winner(tokens)
    if winner is None:
        for row in [first, *fixed, *delayed]:
            row["status"] = "no_unique_final_winner"
        return first, fixed, delayed
    end = parse_time(event.get("endDate"))
    assert end is not None
    start = end - 3600
    fees_enabled = truthy(market.get("feesEnabled"))
    by_token = {token: outcome for outcome, token, _ in tokens}

    updates: dict[int, list[tuple[str, float]]] = defaultdict(list)
    for _, token, _ in tokens:
        for point in histories.get(token, []):
            try:
                timestamp, price = int(point["t"]), float(point["p"])
            except (KeyError, TypeError, ValueError):
                continue
            if start <= timestamp <= end and 0 <= price <= 1:
                updates[timestamp].append((token, price))
    latest: dict[str, tuple[int, float]] = {}
    for timestamp in sorted(updates):
        for token, price in updates[timestamp]:
            latest[token] = (timestamp, price)
        if len(latest) != 2 or any(timestamp - point[0] > max_age for point in latest.values()):
            continue
        selected_token, (_, selected_price) = max(latest.items(), key=lambda item: (item[1][1], by_token[item[0]]))
        if selected_price >= threshold:
            first["signal_elapsed_minutes"] = round((timestamp - start) / 60, 4)
            fill_signal(first, timestamp=timestamp, selected=(by_token[selected_token], selected_token, selected_price), winner=winner, fees_enabled=fees_enabled)
            break
    if first["status"] == "pending":
        first["status"] = "never_observed_at_threshold" if updates else "price_history_empty"

    for row, minute in zip(fixed, critical_minutes):
        cutoff = start + minute * 60
        current: list[tuple[str, str, float]] = []
        for outcome, token, _ in tokens:
            point = latest_point(histories.get(token, []), cutoff, max_age)
            if point is None:
                row["status"] = "missing_fresh_price"
                break
            current.append((outcome, token, point[1]))
        if row["status"] != "pending":
            continue
        selected = max(current, key=lambda item: (item[2], item[0]))
        if selected[2] < threshold:
            row["status"] = "not_at_threshold"
            continue
        fill_signal(row, timestamp=cutoff, selected=selected, winner=winner, fees_enabled=fees_enabled)

    # A fresh post-entry signal: the favourite must be below threshold at the
    # entry checkpoint, then we buy the first later favourite to reach it.
    for delayed_row, entry_minute in zip(delayed, delayed_entry_minutes):
        entry_cutoff = start + entry_minute * 60
        entry_panel: dict[str, tuple[int, float]] = {}
        for _, token, _ in tokens:
            point = latest_point(histories.get(token, []), entry_cutoff, max_age)
            if point is None:
                delayed_row["status"] = "missing_fresh_price_at_entry_minute"
                break
            entry_panel[token] = point
        if delayed_row["status"] != "pending":
            continue
        _, (_, entry_price) = max(entry_panel.items(), key=lambda item: (item[1][1], by_token[item[0]]))
        if entry_price >= threshold:
            delayed_row["status"] = "at_or_above_threshold_at_entry_minute"
            continue
        later_panel = dict(entry_panel)
        for timestamp in sorted(point_time for point_time in updates if point_time > entry_cutoff):
            for token, price in updates[timestamp]:
                later_panel[token] = (timestamp, price)
            if len(later_panel) != 2 or any(timestamp - point[0] > max_age for point in later_panel.values()):
                continue
            selected_token, (_, selected_price) = max(
                later_panel.items(), key=lambda item: (item[1][1], by_token[item[0]])
            )
            if selected_price < threshold:
                continue
            delayed_row["signal_elapsed_minutes"] = round((timestamp - start) / 60, 4)
            fill_signal(
                delayed_row,
                timestamp=timestamp,
                selected=(by_token[selected_token], selected_token, selected_price),
                winner=winner,
                fees_enabled=fees_enabled,
            )
            break
        if delayed_row["status"] == "pending":
            delayed_row["status"] = "never_observed_at_threshold_after_entry_minute"
    return first, fixed, delayed


def write_csv(path: Path, fields: list[str], rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def summarize(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    groups: dict[tuple[str, str, str], list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        # The first-reach rule is one strategy across all trigger times.
        # Fixed-minute rows are intentionally kept separate by their cutoff.
        if row["rule"] == "first_reach_70":
            elapsed = "first"
        elif str(row["rule"]).startswith("post_"):
            elapsed = str(row["rule"]).removeprefix("post_").removesuffix("_minute_first_70")
        else:
            elapsed = str(row["signal_elapsed_minutes"])
        groups[(str(row["asset"]), str(row["rule"]), elapsed)].append(row)
    result: list[dict[str, Any]] = []
    for (asset, rule, elapsed), group in sorted(groups.items()):
        eligible = [row for row in group if row["status"] == "signal"]
        wins = sum(row["won"] == "true" for row in eligible)
        def avg(field: str) -> float | str:
            return round(statistics.fmean(float(row[field]) for row in eligible), 4) if eligible else ""
        result.append({
            "asset": asset, "rule": rule, "signal_elapsed_minutes": elapsed,
            "eligible_signals": len(eligible), "wins": wins,
            "hit_rate": round(wins / len(eligible), 6) if eligible else "",
            "mean_historical_price_cents": avg("historical_price_cents"),
            "mean_estimated_taker_fee_cents": avg("estimated_taker_fee_cents"),
            "mean_gross_proxy_pnl_cents": avg("gross_proxy_pnl_cents"),
            "mean_net_proxy_pnl_cents": avg("net_proxy_pnl_cents"),
        })
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=parse_assets, default=["BTC", "ETH"])
    parser.add_argument("--days", type=int, default=90)
    parser.add_argument("--threshold-cents", type=float, default=70.0)
    parser.add_argument("--critical-minutes", type=parse_minutes, default=[15, 30, 45])
    parser.add_argument("--delayed-entry-minutes", type=parse_minutes, default=[35])
    parser.add_argument("--fidelity", type=int, default=1)
    parser.add_argument("--max-staleness-minutes", type=int, default=2)
    parser.add_argument("--request-delay", type=float, default=0.08)
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto"))
    args = parser.parse_args()
    if (
        args.days < 1 or not 0 < args.threshold_cents <= 100 or args.fidelity < 1
        or args.max_staleness_minutes < 0
    ):
        parser.error("days/fidelity must be positive; threshold must be in (0, 100]; staleness must be non-negative")

    end_ts = int(datetime.now(timezone.utc).timestamp())
    start_ts = end_ts - args.days * 86400
    threshold = args.threshold_cents / 100
    client = ApiClient(request_delay=args.request_delay)
    first_rows: list[dict[str, Any]] = []
    fixed_rows: list[dict[str, Any]] = []
    delayed_rows: list[dict[str, Any]] = []
    events_by_asset: dict[str, int] = {}
    for asset in args.assets:
        events = discover_hourly_events(client, asset, start_ts, end_ts)
        events_by_asset[asset] = len(events)
        print(f"{asset}: discovered {len(events)} resolved hourly events", file=sys.stderr)
        token_rows: list[dict[str, Any]] = []
        event_tokens: dict[str, list[str]] = {}
        for event in events:
            end = parse_time(event.get("endDate"))
            markets = [market for market in event.get("markets", []) if isinstance(market, dict)]
            if end is None or len(markets) != 1:
                continue
            try:
                token_rows_for_event = outcome_tokens(markets[0])
            except (ValueError, TypeError, json.JSONDecodeError):
                continue
            event_tokens[str(event.get("slug"))] = [token for _, token, _ in token_rows_for_event]
            token_rows.extend({"_token": token, "_start_ts": end - 3600, "_end_ts": end} for _, token, _ in token_rows_for_event)
        histories: dict[str, list[dict[str, Any]]] = {}
        batches = group_price_batches(token_rows, max_size=20, max_span_days=1)
        for index, batch in enumerate(batches, start=1):
            histories.update(fetch_price_batch(client, batch, args.fidelity))
            if index == 1 or index == len(batches) or index % 25 == 0:
                print(f"{asset}: fetched history batch {index}/{len(batches)}", file=sys.stderr)
        for event in events:
            first, fixed, delayed = process_event(
                asset, event, histories, threshold, args.critical_minutes, args.delayed_entry_minutes,
                args.max_staleness_minutes * 60,
            )
            first_rows.append(first)
            fixed_rows.extend(fixed)
            delayed_rows.extend(delayed)

    suffix = f"last_{args.days}_days"
    first_path = args.output_dir / f"polymarket_crypto_hourly_first_70_{suffix}.csv"
    fixed_path = args.output_dir / f"polymarket_crypto_hourly_fixed_70_{suffix}.csv"
    delayed_label = "_".join(str(minute) for minute in args.delayed_entry_minutes)
    delayed_path = args.output_dir / f"polymarket_crypto_hourly_post_{delayed_label}_first_70_{suffix}.csv"
    summary_path = args.output_dir / f"polymarket_crypto_hourly_70_summary_{suffix}.csv"
    metadata_path = args.output_dir / f"polymarket_crypto_hourly_70_metadata_{suffix}.json"
    write_csv(first_path, RAW_FIELDS, first_rows)
    write_csv(fixed_path, RAW_FIELDS, fixed_rows)
    write_csv(delayed_path, RAW_FIELDS, delayed_rows)
    summary_rows = summarize([*first_rows, *fixed_rows, *delayed_rows])
    write_csv(summary_path, SUMMARY_FIELDS, summary_rows)
    metadata_path.parent.mkdir(parents=True, exist_ok=True)
    metadata_path.write_text(json.dumps({
        "study": "BTC/ETH hourly >=70c favourite rules",
        "window": {
            "start_utc": datetime.fromtimestamp(start_ts, timezone.utc).isoformat(),
            "end_utc": datetime.fromtimestamp(end_ts, timezone.utc).isoformat(),
            "requested_days": args.days,
        },
        "assets": args.assets,
        "events_discovered": events_by_asset,
        "threshold_cents": args.threshold_cents,
        "critical_minutes_after_hour_start": args.critical_minutes,
        "delayed_first_reach_rule": [
            f"At minute {minute}, favourite must be below threshold; then buy the first later favourite to reach it."
            for minute in args.delayed_entry_minutes
        ],
        "historical_price_limit": "Historical p is a price-series proxy, not a historical executable ask.",
        "fee_model": "For fee-enabled crypto markets: 0.07 * p * (1-p) USDC per share; this is an estimate using p, not historical ask.",
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "events_discovered": events_by_asset,
        "first_output": str(first_path.resolve()),
        "fixed_output": str(fixed_path.resolve()),
        "delayed_output": str(delayed_path.resolve()),
        "summary_output": str(summary_path.resolve()),
        "metadata_output": str(metadata_path.resolve()),
        "api_requests": client.requests,
        "api_retries": client.retries,
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
