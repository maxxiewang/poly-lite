#!/usr/bin/env python3
"""Check calibration of a city's morning favourite temperature bucket.

This is a probability-calibration study, not an executable PnL backtest.  For
each completed Beijing temperature event, it takes the final historical price
at or before a fixed Beijing-local cutoff, chooses the highest-priced YES
bucket, and compares that choice with the settled winner.  Historical CLOB
prices do not contain historic bid/ask or order-book depth.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import statistics
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from export_polymarket_temperature_reversals import (
    ApiClient,
    discover_city_events,
    fetch_price_batch,
    market_threshold,
    yes_data,
)
from generate_polymarket_weather_city_starts import market_date_from_slug


DETAIL_FIELDS = [
    "market_date",
    "cutoff_local",
    "cutoff_utc",
    "selected_bucket",
    "selected_price_cents",
    "runner_up_bucket",
    "runner_up_price_cents",
    "favourite_lead_cents",
    "winner_price_cents",
    "winner_rank_at_cutoff",
    "selected_observation_utc",
    "observation_age_seconds",
    "winning_bucket",
    "won",
    "open_bucket_count",
    "event_slug",
    "status",
]


def parse_local_time(value: str) -> time:
    try:
        parsed = time.fromisoformat(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("local time must be HH:MM or HH:MM:SS") from exc
    if parsed.tzinfo is not None:
        raise argparse.ArgumentTypeError("local time must not include a timezone")
    return parsed


def parse_event_time(value: Any) -> int | None:
    """Parse Gamma timestamps, including legacy five-digit fractional seconds."""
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


def final_winner(markets: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Return a winner only when final Gamma prices unambiguously settle it."""
    final_prices: list[tuple[dict[str, Any], float]] = []
    for market in markets:
        try:
            _, price = yes_data(market)
        except (StopIteration, ValueError, TypeError, json.JSONDecodeError):
            return None
        final_prices.append((market, price))
    winners = [market for market, price in final_prices if price >= 0.99]
    if len(winners) != 1 or any(price > 0.01 for market, price in final_prices if market is not winners[0]):
        return None
    return winners[0]


def latest_fresh_point(
    history: list[dict[str, Any]], cutoff_ts: int, max_age_seconds: int
) -> tuple[int, float] | None:
    points: list[tuple[int, float]] = []
    for point in history:
        try:
            timestamp = int(point["t"])
            price = float(point["p"])
        except (KeyError, TypeError, ValueError):
            continue
        if cutoff_ts - max_age_seconds <= timestamp <= cutoff_ts and 0 <= price <= 1:
            points.append((timestamp, price))
    return max(points, default=None)


def process_event(
    client: ApiClient,
    event: dict[str, Any],
    cutoff_time: time,
    city_timezone: ZoneInfo,
    fidelity: int,
    max_age_seconds: int,
) -> dict[str, Any]:
    market_date = market_date_from_slug(event)
    base = {
        "market_date": market_date.isoformat() if market_date else "",
        "cutoff_local": "",
        "cutoff_utc": "",
        "selected_bucket": "",
        "selected_price_cents": "",
        "runner_up_bucket": "",
        "runner_up_price_cents": "",
        "favourite_lead_cents": "",
        "winner_price_cents": "",
        "winner_rank_at_cutoff": "",
        "selected_observation_utc": "",
        "observation_age_seconds": "",
        "winning_bucket": "",
        "won": "",
        "open_bucket_count": 0,
        "event_slug": str(event.get("slug") or ""),
        "status": "pending",
    }
    if market_date is None:
        base["status"] = "market_date_unparseable"
        return base

    cutoff = datetime.combine(market_date, cutoff_time, tzinfo=city_timezone)
    cutoff_ts = int(cutoff.timestamp())
    base["cutoff_local"] = cutoff.isoformat()
    base["cutoff_utc"] = cutoff.astimezone(ZoneInfo("UTC")).isoformat()
    markets = [market for market in event.get("markets", []) if isinstance(market, dict)]
    winner = final_winner(markets)
    if winner is None:
        base["status"] = "no_unique_final_winner"
        return base
    base["winning_bucket"] = str(winner.get("groupItemTitle") or winner.get("question") or "")

    open_markets: list[dict[str, Any]] = []
    for market in markets:
        try:
            token, _ = yes_data(market)
        except (StopIteration, ValueError, TypeError, json.JSONDecodeError):
            base["status"] = "market_outcome_data_invalid"
            return base
        market_start = parse_event_time(
            market.get("startDate") or event.get("startDate") or event.get("creationDate")
        )
        if market_start is None:
            base["status"] = "market_start_missing"
            return base
        if market_start > cutoff_ts:
            continue
        open_markets.append(
            {
                "market": market,
                "token": token,
                "title": str(market.get("groupItemTitle") or market.get("question") or ""),
                "bucket_order": market_threshold(market),
                "_token": token,
                "_start_ts": cutoff_ts - max_age_seconds,
                "_end_ts": cutoff_ts,
            }
        )
    base["open_bucket_count"] = len(open_markets)
    if not open_markets:
        base["status"] = "no_bucket_open_at_cutoff"
        return base

    histories = fetch_price_batch(client, open_markets, fidelity)
    candidates: list[dict[str, Any]] = []
    for row in open_markets:
        point = latest_fresh_point(histories.get(str(row["token"]), []), cutoff_ts, max_age_seconds)
        if point is None:
            base["status"] = "missing_fresh_price"
            return base
        timestamp, price = point
        # A fixed deterministic rule avoids hindsight in rare equal-price cases.
        bucket_order = float(row["bucket_order"]) if row["bucket_order"] is not None else float("inf")
        candidates.append(
            {
                "bucket_order": bucket_order,
                "price": price,
                "title": str(row["title"]),
                "token": str(row["token"]),
                "timestamp": timestamp,
            }
        )
    ranked = sorted(
        candidates,
        key=lambda item: (-float(item["price"]), float(item["bucket_order"]), str(item["title"]), str(item["token"])),
    )
    selected = ranked[0]
    runner_up = ranked[1] if len(ranked) > 1 else None
    winner_token = str(yes_data(winner)[0])
    winner_rank = next(index for index, item in enumerate(ranked, start=1) if item["token"] == winner_token)
    winner_at_cutoff = ranked[winner_rank - 1]
    base.update(
        {
            "selected_bucket": str(selected["title"]),
            "selected_price_cents": round(float(selected["price"]) * 100, 4),
            "runner_up_bucket": str(runner_up["title"]) if runner_up else "",
            "runner_up_price_cents": round(float(runner_up["price"]) * 100, 4) if runner_up else "",
            "favourite_lead_cents": round(
                (float(selected["price"]) - float(runner_up["price"])) * 100, 4
            ) if runner_up else "",
            "winner_price_cents": round(float(winner_at_cutoff["price"]) * 100, 4),
            "winner_rank_at_cutoff": winner_rank,
            "selected_observation_utc": datetime.fromtimestamp(int(selected["timestamp"]), ZoneInfo("UTC")).isoformat(),
            "observation_age_seconds": cutoff_ts - int(selected["timestamp"]),
            "won": "true" if str(selected["token"]) == winner_token else "false",
            "status": "ok",
        }
    )
    return base


def price_bin(price_cents: float) -> str:
    lower = int(price_cents // 10) * 10
    return f"{lower}-{lower + 10}%" if lower < 90 else "90-100%"


def summarize(
    rows: list[dict[str, Any]], *, city: str, city_timezone: ZoneInfo, start_date: date, end_date: date, cutoff_time: time
) -> dict[str, Any]:
    selected = [row for row in rows if row["status"] == "ok"]
    prices = [float(row["selected_price_cents"]) / 100 for row in selected]
    outcomes = [row["won"] == "true" for row in selected]
    bins: dict[str, list[int]] = {}
    for row, outcome in zip(selected, outcomes):
        key = price_bin(float(row["selected_price_cents"]))
        bins.setdefault(key, []).append(int(outcome))
    return {
        "study": f"{city} morning hottest temperature bucket calibration",
        "market_date_range": {"start": start_date.isoformat(), "end": end_date.isoformat()},
        "cutoff_local": f"{city_timezone.key} {cutoff_time.isoformat()}",
        "requested_days": (end_date - start_date).days + 1,
        "events_found": len(rows),
        "eligible_events": len(selected),
        "excluded_by_status": {
            status: sum(row["status"] == status for row in rows)
            for status in sorted({row["status"] for row in rows if row["status"] != "ok"})
        },
        "hit_rate": sum(outcomes) / len(outcomes) if outcomes else None,
        "mean_selected_price": statistics.fmean(prices) if prices else None,
        "calibration_gap_hit_rate_minus_price": (statistics.fmean(outcomes) - statistics.fmean(prices)) if prices else None,
        "brier_score": statistics.fmean((price - outcome) ** 2 for price, outcome in zip(prices, outcomes)) if prices else None,
        "price_bins": {
            key: {"n": len(values), "hit_rate": statistics.fmean(values)} for key, values in sorted(bins.items())
        },
        "important_limit": "Historical p is a price-series proxy, not a verified historical executable ask or order-book depth.",
    }


def write_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=DETAIL_FIELDS)
        writer.writeheader()
        writer.writerows(rows)


def main() -> int:
    parser = argparse.ArgumentParser(description="Backtest a city's morning favourite temperature-bucket calibration.")
    parser.add_argument("--city", default="Beijing")
    parser.add_argument("--timezone", default="Asia/Shanghai", help="IANA timezone for the market city")
    parser.add_argument("--days", type=int, default=30, help="Latest completed city-days to request")
    parser.add_argument("--start-date", type=date.fromisoformat)
    parser.add_argument("--end-date", type=date.fromisoformat)
    parser.add_argument("--local-time", type=parse_local_time, default=time(9, 0))
    parser.add_argument("--max-staleness-minutes", type=int, default=5)
    parser.add_argument("--fidelity", type=int, default=1)
    parser.add_argument("--request-delay", type=float, default=0.25)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--summary-output", type=Path)
    args = parser.parse_args()
    if args.days < 1 or args.max_staleness_minutes < 0 or args.fidelity < 1 or args.request_delay < 0:
        parser.error("days and fidelity must be positive; staleness and request delay cannot be negative")

    try:
        city_timezone = ZoneInfo(args.timezone)
    except Exception as exc:
        parser.error(f"invalid IANA timezone: {args.timezone}: {exc}")
    city_slug = re.sub(r"\s+", "_", args.city.strip().casefold())
    default_output = Path(f"output/polymarket_{city_slug}_morning_hot_bucket_last_{args.days}_days.csv")
    output = args.output or default_output
    end_date = args.end_date or (datetime.now(city_timezone).date() - timedelta(days=1))
    start_date = args.start_date or (end_date - timedelta(days=args.days - 1))
    if end_date < start_date:
        parser.error("end-date must not precede start-date")
    summary_path = args.summary_output or output.with_suffix(".summary.json")
    client = ApiClient(request_delay=args.request_delay)
    events = discover_city_events(client, args.city, start_date, end_date)
    rows = [
        process_event(client, event, args.local_time, city_timezone, args.fidelity, args.max_staleness_minutes * 60)
        for event in events
    ]
    rows.sort(key=lambda row: (row["market_date"], row["event_slug"]))
    summary = summarize(
        rows,
        city=args.city,
        city_timezone=city_timezone,
        start_date=start_date,
        end_date=end_date,
        cutoff_time=args.local_time,
    )
    write_csv(output, rows)
    summary_path.parent.mkdir(parents=True, exist_ok=True)
    summary_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({**summary, "detail_output": str(output.resolve()), "summary_output": str(summary_path.resolve())}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
