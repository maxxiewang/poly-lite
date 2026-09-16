#!/usr/bin/env python3
"""Download a city's complete settled temperature-market metadata and CLOB p history.

The output intentionally keeps every available YES price point for every
temperature bucket from its market start through the event's actual
``closedTime``. The declared ``endDate`` is retained only as audit metadata:
it may precede the actual time at which weather markets stopped trading.
It is a research archive, not executable order-book data.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any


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


MARKET_FIELDS = [
    "city", "market_date", "event_slug", "event_start_utc", "event_end_utc", "event_closed_utc",
    "bucket_title", "bucket_threshold", "yes_token", "final_yes_price", "is_winner",
]
PRICE_FIELDS = [
    "city", "market_date", "event_slug", "yes_token", "bucket_title",
    "observed_utc", "timestamp", "price",
]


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


def final_winner(markets: list[dict[str, Any]]) -> str | None:
    prices: list[tuple[str, float]] = []
    for market in markets:
        try:
            token, price = yes_data(market)
        except (StopIteration, ValueError, TypeError, json.JSONDecodeError):
            return None
        prices.append((str(token), price))
    winners = [token for token, price in prices if price >= 0.99]
    if len(winners) != 1 or any(price > 0.01 for token, price in prices if token != winners[0]):
        return None
    return winners[0]


def write_headers(markets_path: Path, prices_path: Path) -> tuple[Any, Any, csv.DictWriter, csv.DictWriter]:
    markets_path.parent.mkdir(parents=True, exist_ok=True)
    market_handle = markets_path.open("w", encoding="utf-8", newline="")
    price_handle = prices_path.open("w", encoding="utf-8", newline="")
    market_writer = csv.DictWriter(market_handle, fieldnames=MARKET_FIELDS)
    price_writer = csv.DictWriter(price_handle, fieldnames=PRICE_FIELDS)
    market_writer.writeheader()
    price_writer.writeheader()
    return market_handle, price_handle, market_writer, price_writer


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--city", required=True)
    parser.add_argument("--start-date", type=date.fromisoformat, required=True)
    parser.add_argument("--end-date", type=date.fromisoformat, required=True)
    parser.add_argument("--fidelity", type=int, default=1)
    parser.add_argument("--request-delay", type=float, default=0.4)
    parser.add_argument("--output-dir", type=Path, default=Path("output/weather"))
    parser.add_argument("--archive-suffix", default="", help="Optional audit suffix, e.g. closed_time; preserves a prior archive")
    args = parser.parse_args()
    if args.end_date < args.start_date or args.fidelity < 1:
        parser.error("end date must not precede start date; fidelity must be positive")
    slug = re.sub(r"\s+", "_", args.city.strip().casefold())
    archive_suffix = f"_{re.sub(r'[^a-z0-9_]+', '_', args.archive_suffix.casefold()).strip('_')}" if args.archive_suffix.strip() else ""
    markets_path = args.output_dir / f"polymarket_{slug}_temperature_markets{archive_suffix}_full.csv"
    prices_path = args.output_dir / f"polymarket_{slug}_temperature_price_history_{args.fidelity}m{archive_suffix}_full.csv"
    markets_temporary_path = markets_path.with_suffix(markets_path.suffix + ".part")
    prices_temporary_path = prices_path.with_suffix(prices_path.suffix + ".part")
    manifest_path = args.output_dir / f"polymarket_{slug}_temperature_history{archive_suffix}_full.manifest.json"
    manifest_temporary_path = manifest_path.with_suffix(manifest_path.suffix + ".part")
    client = ApiClient(request_delay=args.request_delay)
    events = discover_city_events(client, args.city, args.start_date, args.end_date)
    missing_history_dates: list[str] = []
    missing_closed_time_dates: list[str] = []
    market_handle, price_handle, market_writer, price_writer = write_headers(markets_temporary_path, prices_temporary_path)
    try:
        for index, event in enumerate(events, start=1):
            market_day = market_date_from_slug(event)
            print(f"[{index}/{len(events)}] {market_day or event.get('slug')}", file=sys.stderr, flush=True)
            event_start = parse_time(event.get("startDate") or event.get("creationDate"))
            event_end = parse_time(event.get("endDate"))
            event_closed = parse_time(event.get("closedTime"))
            markets = [market for market in event.get("markets", []) if isinstance(market, dict)]
            winner_token = final_winner(markets)
            if event_start is None or event_closed is None or event_closed <= event_start or winner_token is None:
                missing_history_dates.append(market_day.isoformat() if market_day else str(event.get("slug") or ""))
                if event_closed is None:
                    missing_closed_time_dates.append(market_day.isoformat() if market_day else str(event.get("slug") or ""))
                continue
            panel: list[dict[str, Any]] = []
            for market in markets:
                try:
                    token, final_price = yes_data(market)
                except (StopIteration, ValueError, TypeError, json.JSONDecodeError):
                    continue
                bucket_start = parse_time(market.get("startDate")) or event_start
                title = str(market.get("groupItemTitle") or market.get("question") or "")
                item = {
                    "token": str(token), "title": title, "start": bucket_start,
                    "final_price": final_price, "threshold": market_threshold(market),
                    "_token": str(token), "_start_ts": bucket_start, "_end_ts": event_closed,
                }
                panel.append(item)
                market_writer.writerow({
                    "city": args.city, "market_date": market_day.isoformat() if market_day else "",
                    "event_slug": str(event.get("slug") or ""),
                    "event_start_utc": datetime.fromtimestamp(event_start, timezone.utc).isoformat(),
                    "event_end_utc": datetime.fromtimestamp(event_end, timezone.utc).isoformat() if event_end else "",
                    "event_closed_utc": datetime.fromtimestamp(event_closed, timezone.utc).isoformat(),
                    "bucket_title": title, "bucket_threshold": item["threshold"], "yes_token": item["token"],
                    "final_yes_price": final_price, "is_winner": str(item["token"] == winner_token).lower(),
                })
            if not panel:
                missing_history_dates.append(market_day.isoformat() if market_day else str(event.get("slug") or ""))
                continue
            histories = fetch_price_batch(client, panel, args.fidelity)
            point_count = 0
            for item in panel:
                for point in histories.get(item["token"], []):
                    try:
                        timestamp, price = int(point["t"]), float(point["p"])
                    except (KeyError, TypeError, ValueError):
                        continue
                    if item["start"] <= timestamp <= event_closed and 0 <= price <= 1:
                        price_writer.writerow({
                            "city": args.city, "market_date": market_day.isoformat() if market_day else "",
                            "event_slug": str(event.get("slug") or ""), "yes_token": item["token"],
                            "bucket_title": item["title"],
                            "observed_utc": datetime.fromtimestamp(timestamp, timezone.utc).isoformat(),
                            "timestamp": timestamp, "price": price,
                        })
                        point_count += 1
            if not point_count:
                missing_history_dates.append(market_day.isoformat() if market_day else str(event.get("slug") or ""))
    finally:
        market_handle.close()
        price_handle.close()
    manifest = {
        "city": args.city, "requested_market_date_range": {"start": args.start_date.isoformat(), "end": args.end_date.isoformat()},
        "events_found": len(events), "fidelity_minutes": args.fidelity,
        "markets_output": str(markets_path.resolve()), "price_history_output": str(prices_path.resolve()),
        "events_with_missing_or_invalid_history": missing_history_dates,
        "events_missing_actual_closed_time": missing_closed_time_dates,
        "price_history_stop_basis": "event.closedTime (actual settled-market close); event.endDate is retained only for audit.",
        "price_definition": "CLOB prices-history p; not historical executable best ask, depth, or VWAP.",
        "api_requests": client.requests, "api_retries": client.retries,
    }
    markets_temporary_path.replace(markets_path)
    prices_temporary_path.replace(prices_path)
    manifest_temporary_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    manifest_temporary_path.replace(manifest_path)
    print(json.dumps({**manifest, "manifest_output": str(manifest_path.resolve())}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
