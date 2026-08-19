#!/usr/bin/env python3
"""Test Polymarket temperature-market discovery and historical YES prices.

The script uses only public, unauthenticated Polymarket APIs and Python's
standard library.  It distinguishes a missing event from a missing CLOB price
history, which is essential when assessing historical backtest coverage.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


GAMMA_API = "https://gamma-api.polymarket.com"
CLOB_API = "https://clob.polymarket.com"
USER_AGENT = "poly-lite-temperature-history-test/1.0"


def get_json(url: str, *, allow_not_found: bool = False, attempts: int = 4) -> Any:
    """Fetch a public JSON endpoint, retrying transient failures."""
    request = Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(1, attempts + 1):
        try:
            with urlopen(request, timeout=30) as response:
                return json.load(response)
        except HTTPError as exc:
            if allow_not_found and exc.code == 404:
                return None
            if exc.code < 500 and exc.code != 429:
                raise
            error: Exception = exc
        except (URLError, TimeoutError, json.JSONDecodeError) as exc:
            error = exc
        if attempt == attempts:
            raise RuntimeError(f"Request failed after {attempts} attempts: {url}: {error}") from error
        time.sleep(2 ** (attempt - 1))
    raise AssertionError("unreachable")


def parse_json_array(value: Any) -> list[Any]:
    if isinstance(value, list):
        return value
    if isinstance(value, str):
        decoded = json.loads(value)
        if isinstance(decoded, list):
            return decoded
    raise ValueError(f"Expected a JSON array, received {value!r}")


def iso_to_unix(value: str) -> int:
    return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp())


def event_yes_data(market: dict[str, Any]) -> tuple[str, float]:
    outcomes = parse_json_array(market.get("outcomes"))
    prices = parse_json_array(market.get("outcomePrices"))
    tokens = parse_json_array(market.get("clobTokenIds"))
    yes_index = outcomes.index("Yes")
    return str(tokens[yes_index]), float(prices[yes_index])


def list_events(params: dict[str, Any]) -> list[dict[str, Any]]:
    """Fetch all offset-paginated Gamma events matching the supplied filters."""
    rows: list[dict[str, Any]] = []
    offset = 0
    while True:
        query = dict(params)
        query.update({"limit": 100, "offset": offset})
        payload = get_json(f"{GAMMA_API}/events?{urlencode(query)}")
        if not isinstance(payload, list):
            raise ValueError(f"Gamma events returned {type(payload).__name__}, expected list")
        page = [item for item in payload if isinstance(item, dict)]
        rows.extend(page)
        if len(page) < 100:
            return rows
        offset += 100


def event_slug(city: str, target_date: date) -> str:
    month = target_date.strftime("%B").lower()
    city_slug = city.lower().replace(" ", "-")
    return f"highest-temperature-in-{city_slug}-on-{month}-{target_date.day}-{target_date.year}"


def discover_events(city: str, start_date: date, end_date: date) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Discover target events through city tag, weather tag, and exact slugs."""
    end_exclusive = end_date + timedelta(days=1)
    date_filters = {
        "closed": "true",
        "end_date_min": f"{start_date.isoformat()}T00:00:00Z",
        "end_date_max": f"{end_exclusive.isoformat()}T00:00:00Z",
        "order": "endDate",
        "ascending": "true",
    }
    city_slug = city.lower().replace(" ", "-")
    by_city_tag = list_events({**date_filters, "tag_slug": city_slug})
    by_weather_tag = list_events({**date_filters, "tag_slug": "daily-temperature"})

    title_pattern = re.compile(rf"^Highest temperature in {re.escape(city)} on ", re.IGNORECASE)
    matches: dict[str, dict[str, Any]] = {}
    for event in [*by_city_tag, *by_weather_tag]:
        if title_pattern.match(str(event.get("title", ""))):
            matches[str(event.get("id") or event.get("slug"))] = event

    direct_slug_hits: list[str] = []
    cursor = start_date
    while cursor <= end_date:
        slug = event_slug(city, cursor)
        event = get_json(f"{GAMMA_API}/events/slug/{slug}", allow_not_found=True)
        if isinstance(event, dict):
            direct_slug_hits.append(slug)
            matches[str(event.get("id") or event.get("slug"))] = event
        cursor += timedelta(days=1)

    evidence = {
        "city_tag_event_count": len(by_city_tag),
        "daily_temperature_event_count_all_cities": len(by_weather_tag),
        "direct_slug_hits": direct_slug_hits,
        "daily_temperature_titles": [event.get("title") for event in by_weather_tag],
    }
    return sorted(matches.values(), key=lambda item: str(item.get("endDate", ""))), evidence


def get_event_by_slug(slug: str) -> dict[str, Any]:
    payload = get_json(f"{GAMMA_API}/events/slug/{slug}")
    if not isinstance(payload, dict):
        raise ValueError(f"Gamma event returned {type(payload).__name__}, expected object")
    return payload


def get_price_history(token_id: str, start_ts: int, end_ts: int, fidelity: int) -> list[dict[str, Any]]:
    # Explicit absolute timestamps are intentional.  Old resolved markets can
    # return an empty result with interval=max even when range queries work.
    query = urlencode(
        {
            "market": token_id,
            "startTs": start_ts,
            "endTs": end_ts,
            "fidelity": fidelity,
        }
    )
    payload = get_json(f"{CLOB_API}/prices-history?{query}")
    history = payload.get("history", []) if isinstance(payload, dict) else []
    return [point for point in history if isinstance(point, dict) and "t" in point and "p" in point]


def numeric_bucket(title: str) -> int | None:
    match = re.search(r"(-?\d+)\s*°", title)
    return int(match.group(1)) if match else None


def analyze_event(event: dict[str, Any], fidelity: int) -> dict[str, Any]:
    markets = [market for market in event.get("markets", []) if isinstance(market, dict)]
    winner: dict[str, Any] | None = None
    for market in markets:
        try:
            _, final_yes = event_yes_data(market)
        except (ValueError, TypeError, json.JSONDecodeError):
            continue
        if final_yes >= 0.99:
            winner = market
            break

    result: dict[str, Any] = {
        "event_id": event.get("id"),
        "title": event.get("title"),
        "slug": event.get("slug"),
        "creation_date": event.get("creationDate"),
        "closed_time": event.get("closedTime"),
    }
    if winner is None:
        result["status"] = "no_unique_settled_winner"
        return result

    winner_title = str(winner.get("groupItemTitle") or winner.get("question") or "")
    winner_value = numeric_bucket(winner_title)
    result["winning_bucket"] = winner_title
    if winner_value is None:
        result["status"] = "winner_temperature_not_parseable"
        return result

    lower_value = winner_value - 1
    lower_market = next(
        (
            market
            for market in markets
            if numeric_bucket(str(market.get("groupItemTitle") or "")) == lower_value
            and "or higher" not in str(market.get("groupItemTitle") or "").lower()
        ),
        None,
    )
    if lower_market is None:
        result.update({"status": "adjacent_lower_bucket_not_found", "expected_lower_temperature": lower_value})
        return result

    token_id, lower_final_yes = event_yes_data(lower_market)
    creation = event.get("creationDate") or event.get("startDate")
    closed = event.get("closedTime") or event.get("endDate")
    if not creation or not closed:
        result["status"] = "event_time_window_missing"
        return result

    start_ts = iso_to_unix(str(creation))
    end_ts = iso_to_unix(str(closed))
    history = get_price_history(token_id, start_ts, end_ts, fidelity)
    peak = max(history, key=lambda point: float(point["p"]), default=None)
    result.update(
        {
            "status": "ok" if history else "price_history_empty",
            "lower_bucket": lower_market.get("groupItemTitle"),
            "lower_yes_token": token_id,
            "lower_final_yes": lower_final_yes,
            "history_start_ts": start_ts,
            "history_end_ts": end_ts,
            "history_points": len(history),
            "peak_price": float(peak["p"]) if peak else None,
            "peak_timestamp": int(peak["t"]) if peak else None,
            "peak_utc": datetime.fromtimestamp(int(peak["t"]), tz=timezone.utc).isoformat() if peak else None,
            "last_history_price": float(history[-1]["p"]) if history else None,
            "reversal_90": bool(peak and float(peak["p"]) >= 0.90 and lower_final_yes <= 0.01),
            "reversal_94": bool(peak and float(peak["p"]) >= 0.94 and lower_final_yes <= 0.01),
        }
    )
    return result


def earliest_city_event(city: str) -> dict[str, Any] | None:
    city_slug = city.lower().replace(" ", "-")
    rows = list_events(
        {
            "tag_slug": city_slug,
            "closed": "true",
            "order": "endDate",
            "ascending": "true",
        }
    )
    return rows[0] if rows else None


def main() -> int:
    parser = argparse.ArgumentParser(description="Test Polymarket daily-temperature price-history coverage.")
    parser.add_argument("--city", default="Guangzhou", help="City name as used in Polymarket event titles")
    parser.add_argument("--start-date", type=date.fromisoformat, default=date(2025, 11, 1))
    parser.add_argument("--end-date", type=date.fromisoformat, default=date(2025, 11, 5))
    parser.add_argument("--fidelity", type=int, default=1, help="Price-history sampling fidelity in minutes")
    parser.add_argument(
        "--control-slug",
        default="",
        help="Optionally analyze one known event as a positive control after the date-range test",
    )
    args = parser.parse_args()
    if args.end_date < args.start_date:
        parser.error("end-date must not be earlier than start-date")
    if args.fidelity < 1:
        parser.error("fidelity must be positive")

    events, evidence = discover_events(args.city, args.start_date, args.end_date)
    report: dict[str, Any] = {
        "request": {
            "city": args.city,
            "start_date": args.start_date.isoformat(),
            "end_date": args.end_date.isoformat(),
            "fidelity_minutes": args.fidelity,
        },
        "target_event_count": len(events),
        "discovery_evidence": evidence,
        "target_results": [analyze_event(event, args.fidelity) for event in events],
    }
    if not events:
        earliest = earliest_city_event(args.city)
        report["conclusion"] = "No matching Polymarket event exists in the requested date range."
        report["earliest_closed_city_event"] = (
            {
                "id": earliest.get("id"),
                "title": earliest.get("title"),
                "slug": earliest.get("slug"),
                "creationDate": earliest.get("creationDate"),
                "endDate": earliest.get("endDate"),
            }
            if earliest
            else None
        )
    else:
        report["conclusion"] = "Matching events were found and tested against CLOB price history."

    if args.control_slug:
        report["control_result"] = analyze_event(get_event_by_slug(args.control_slug), args.fidelity)

    # ASCII escaping keeps degree symbols intact even in legacy Windows terminals.
    json.dump(report, sys.stdout, ensure_ascii=True, indent=2)
    print()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
