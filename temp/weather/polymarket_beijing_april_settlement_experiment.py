#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any
from urllib.error import HTTPError, URLError


BASE_URL = "https://gamma-api.polymarket.com/events"
DEFAULT_CITY = "beijing"
DEFAULT_START = "2026-04-01"
DEFAULT_END = "2026-04-12"


@dataclass
class DailySettlement:
    day: str
    slug: str
    event_id: str | None
    title: str | None
    winning_bucket: str | None
    winning_question: str | None
    status: str
    note: str | None = None


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Experiment: fetch Polymarket weather events by slug and infer the resolved daily high-temperature bucket."
    )
    parser.add_argument("--city", default=DEFAULT_CITY, help="City slug used by Polymarket, default: beijing")
    parser.add_argument("--start", default=DEFAULT_START, help="Start date in YYYY-MM-DD")
    parser.add_argument("--end", default=DEFAULT_END, help="End date in YYYY-MM-DD")
    parser.add_argument("--timeout", type=int, default=20, help="HTTP timeout in seconds")
    parser.add_argument("--retries", type=int, default=2, help="Retry count for each request")
    return parser.parse_args()


def daterange(start_day: date, end_day: date):
    cursor = start_day
    while cursor <= end_day:
        yield cursor
        cursor += timedelta(days=1)


def build_slug(city: str, day: date) -> str:
    return f"highest-temperature-in-{city}-on-{day.strftime('%B').lower()}-{day.day}-{day.year}"


def fetch_event_by_slug(slug: str, timeout: int, retries: int) -> list[dict[str, Any]]:
    url = f"{BASE_URL}?{urllib.parse.urlencode({'slug': slug})}"
    headers = {
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (poly-lite polymarket experiment)",
        "Origin": "https://polymarket.com",
        "Referer": "https://polymarket.com/",
    }

    last_error: Exception | None = None
    for attempt in range(retries + 1):
        request = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return json.load(response)
        except (HTTPError, URLError, TimeoutError) as exc:
            last_error = exc
            if attempt >= retries:
                raise
            time.sleep(1 + attempt)

    raise RuntimeError(f"Request failed: {last_error}")


def parse_json_list(value: Any) -> list[Any]:
    if isinstance(value, list):
        return value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
            return parsed if isinstance(parsed, list) else []
        except json.JSONDecodeError:
            return []
    return []


def is_winning_market(market: dict[str, Any]) -> bool:
    prices = parse_json_list(market.get("outcomePrices"))
    outcomes = parse_json_list(market.get("outcomes"))
    if len(prices) >= 1:
        try:
            yes_price = float(prices[0])
            if yes_price >= 0.999:
                return True
        except (TypeError, ValueError):
            pass

    if outcomes and prices and len(outcomes) == len(prices):
        for outcome, price in zip(outcomes, prices):
            try:
                if str(outcome).lower() == "yes" and float(price) >= 0.999:
                    return True
            except (TypeError, ValueError):
                continue
    return False


def infer_settlement(item: dict[str, Any], day: str, slug: str) -> DailySettlement:
    markets = item.get("markets") or []
    winning_market = None
    for market in markets:
        if isinstance(market, dict) and is_winning_market(market):
            winning_market = market
            break

    if not winning_market:
        return DailySettlement(
            day=day,
            slug=slug,
            event_id=str(item.get("id")) if item.get("id") is not None else None,
            title=item.get("title"),
            winning_bucket=None,
            winning_question=None,
            status="no_winner_found",
            note="No market with Yes price = 1 was found. The event may still be unresolved or the schema may have changed.",
        )

    return DailySettlement(
        day=day,
        slug=slug,
        event_id=str(item.get("id")) if item.get("id") is not None else None,
        title=item.get("title"),
        winning_bucket=winning_market.get("groupItemTitle") or winning_market.get("slug"),
        winning_question=winning_market.get("question"),
        status="resolved",
        note=None,
    )


def main() -> int:
    args = parse_args()
    start_day = date.fromisoformat(args.start)
    end_day = date.fromisoformat(args.end)

    print(f"city={args.city}")
    print(f"range={args.start}..{args.end}")
    print()

    for day in daterange(start_day, end_day):
        day_iso = day.isoformat()
        slug = build_slug(args.city, day)
        try:
            payload = fetch_event_by_slug(slug, timeout=args.timeout, retries=args.retries)
        except Exception as exc:
            print(
                json.dumps(
                    {
                        "day": day_iso,
                        "slug": slug,
                        "status": "request_failed",
                        "error": str(exc),
                    },
                    ensure_ascii=False,
                )
            )
            continue

        if not payload:
            print(
                json.dumps(
                    {
                        "day": day_iso,
                        "slug": slug,
                        "status": "event_not_found",
                    },
                    ensure_ascii=False,
                )
            )
            continue

        settlement = infer_settlement(payload[0], day_iso, slug)
        print(json.dumps(settlement.__dict__, ensure_ascii=False))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
