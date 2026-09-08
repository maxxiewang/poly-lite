#!/usr/bin/env python3
"""Test fixed-time >=70c temperature favourites as a price-series proxy.

For every chosen local cutoff, this reconstructs the mutually-exclusive
temperature panel from fresh historical CLOB prices, chooses its current
favourite, and retains it only when its historical display price meets the
threshold.  ``proxy_pnl = settled_yes - display_price`` is explicitly not an
executable PnL: historical ask, depth, and fees are unavailable.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import statistics
import sys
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


FIELDS = [
    "city", "market_date", "cutoff_local", "cutoff_utc", "selected_bucket",
    "selected_price_cents", "runner_up_bucket", "runner_up_price_cents",
    "favourite_lead_cents", "winning_bucket", "won", "proxy_pnl_cents",
    "event_slug", "status",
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


def parse_hours(value: str) -> list[int]:
    try:
        hours = [int(item.strip()) for item in value.split(",") if item.strip()]
    except ValueError as exc:
        raise argparse.ArgumentTypeError("--hours must be comma-separated integer hours") from exc
    if not hours or any(hour < 0 or hour > 23 for hour in hours):
        raise argparse.ArgumentTypeError("--hours must be between 0 and 23")
    return sorted(set(hours))


def final_winner(markets: list[dict[str, Any]]) -> dict[str, Any] | None:
    prices: list[tuple[dict[str, Any], float]] = []
    for market in markets:
        try:
            _, price = yes_data(market)
        except (StopIteration, ValueError, TypeError, json.JSONDecodeError):
            return None
        prices.append((market, price))
    winners = [market for market, price in prices if price >= 0.99]
    if len(winners) != 1 or any(price > 0.01 for market, price in prices if market is not winners[0]):
        return None
    return winners[0]


def base_row(city: str, event: dict[str, Any], cutoff: datetime) -> dict[str, Any]:
    market_day = market_date_from_slug(event)
    return {
        "city": city, "market_date": market_day.isoformat() if market_day else "",
        "cutoff_local": cutoff.isoformat(), "cutoff_utc": cutoff.astimezone(timezone.utc).isoformat(),
        "selected_bucket": "", "selected_price_cents": "", "runner_up_bucket": "",
        "runner_up_price_cents": "", "favourite_lead_cents": "", "winning_bucket": "",
        "won": "", "proxy_pnl_cents": "", "event_slug": str(event.get("slug") or ""), "status": "pending",
    }


def latest_point(history: list[dict[str, Any]], cutoff: int, max_age: int) -> tuple[int, float] | None:
    points: list[tuple[int, float]] = []
    for point in history:
        try:
            timestamp, price = int(point["t"]), float(point["p"])
        except (KeyError, TypeError, ValueError):
            continue
        if cutoff - max_age <= timestamp <= cutoff and 0 <= price <= 1:
            points.append((timestamp, price))
    return max(points, default=None)


def process_event(
    client: ApiClient, city: str, event: dict[str, Any], hours: list[int], zone: ZoneInfo, fidelity: int, max_age: int
) -> list[dict[str, Any]]:
    market_day = market_date_from_slug(event)
    if market_day is None:
        return []
    cutoffs = [datetime.combine(market_day, time(hour), tzinfo=zone) for hour in hours]
    rows = [base_row(city, event, cutoff) for cutoff in cutoffs]
    markets = [market for market in event.get("markets", []) if isinstance(market, dict)]
    winner = final_winner(markets)
    if winner is None:
        for row in rows:
            row["status"] = "no_unique_final_winner"
        return rows
    winner_token = str(yes_data(winner)[0])
    winner_title = str(winner.get("groupItemTitle") or winner.get("question") or "")
    panel: list[dict[str, Any]] = []
    for market in markets:
        try:
            token, _ = yes_data(market)
        except (StopIteration, ValueError, TypeError, json.JSONDecodeError):
            for row in rows:
                row["status"] = "market_outcome_data_invalid"
            return rows
        start = parse_time(market.get("startDate") or event.get("startDate") or event.get("creationDate"))
        if start is None:
            for row in rows:
                row["status"] = "market_start_missing"
            return rows
        panel.append({
            "token": str(token), "title": str(market.get("groupItemTitle") or market.get("question") or ""),
            "bucket_order": market_threshold(market), "start": start,
        })
    earliest = min(int(cutoff.timestamp()) for cutoff in cutoffs) - max_age
    latest = max(int(cutoff.timestamp()) for cutoff in cutoffs)
    fetch_rows = [{**item, "_token": item["token"], "_start_ts": earliest, "_end_ts": latest} for item in panel]
    histories = fetch_price_batch(client, fetch_rows, fidelity)
    for row, cutoff in zip(rows, cutoffs):
        cutoff_ts = int(cutoff.timestamp())
        available = [item for item in panel if item["start"] <= cutoff_ts]
        if not available:
            row["status"] = "no_bucket_open_at_cutoff"
            continue
        candidates: list[dict[str, Any]] = []
        for item in available:
            point = latest_point(histories.get(item["token"], []), cutoff_ts, max_age)
            if point is None:
                row["status"] = "missing_fresh_price"
                break
            candidates.append({**item, "timestamp": point[0], "price": point[1]})
        if row["status"] != "pending":
            continue
        ranked = sorted(
            candidates,
            key=lambda item: (-float(item["price"]), float(item["bucket_order"]) if item["bucket_order"] is not None else float("inf"), item["title"], item["token"]),
        )
        selected, runner = ranked[0], ranked[1] if len(ranked) > 1 else None
        won = selected["token"] == winner_token
        row.update({
            "selected_bucket": selected["title"], "selected_price_cents": round(float(selected["price"]) * 100, 4),
            "runner_up_bucket": runner["title"] if runner else "",
            "runner_up_price_cents": round(float(runner["price"]) * 100, 4) if runner else "",
            "favourite_lead_cents": round((float(selected["price"]) - float(runner["price"])) * 100, 4) if runner else "",
            "winning_bucket": winner_title, "won": "true" if won else "false",
            "proxy_pnl_cents": round((float(won) - float(selected["price"])) * 100, 4), "status": "ok",
        })
    return rows


def summarize(rows: list[dict[str, Any]], threshold: float) -> dict[str, Any]:
    by_cutoff: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        label = datetime.fromisoformat(row["cutoff_local"]).strftime("%H:%M")
        by_cutoff.setdefault(label, []).append(row)
    output: dict[str, Any] = {}
    for label, group in sorted(by_cutoff.items()):
        eligible = [row for row in group if row["status"] == "ok" and float(row["selected_price_cents"]) >= threshold]
        wins = sum(row["won"] == "true" for row in eligible)
        output[label] = {
            "panel_complete_days": sum(row["status"] == "ok" for row in group),
            "threshold_days": len(eligible), "wins": wins,
            "hit_rate": round(wins / len(eligible), 6) if eligible else None,
            "mean_display_price_cents": round(statistics.fmean(float(row["selected_price_cents"]) for row in eligible), 4) if eligible else None,
            "mean_proxy_pnl_cents": round(statistics.fmean(float(row["proxy_pnl_cents"]) for row in eligible), 4) if eligible else None,
        }
    return output


def write_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(rows)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--city", required=True)
    parser.add_argument("--timezone", default="Asia/Shanghai")
    parser.add_argument("--hours", type=parse_hours, default=[11, 12, 13, 14])
    parser.add_argument("--threshold-cents", type=float, default=70.0)
    parser.add_argument("--days", type=int, default=180)
    parser.add_argument("--start-date", type=date.fromisoformat)
    parser.add_argument("--end-date", type=date.fromisoformat)
    parser.add_argument("--fidelity", type=int, default=1)
    parser.add_argument("--max-staleness-minutes", type=int, default=5)
    parser.add_argument("--request-delay", type=float, default=0.3)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--summary-output", type=Path)
    args = parser.parse_args()
    if args.days < 1 or not 0 < args.threshold_cents <= 100 or args.fidelity < 1 or args.max_staleness_minutes < 0:
        parser.error("invalid days, threshold, fidelity, or staleness")
    try:
        zone = ZoneInfo(args.timezone)
    except Exception as exc:
        parser.error(f"invalid timezone: {exc}")
    end = args.end_date or (datetime.now(zone).date() - timedelta(days=1))
    start = args.start_date or (end - timedelta(days=args.days - 1))
    slug = re.sub(r"\s+", "_", args.city.strip().casefold())
    output = args.output or Path(f"output/polymarket_{slug}_fixed_time_high_consensus_last_{args.days}_days.csv")
    summary_output = args.summary_output or output.with_suffix(".summary.json")
    client = ApiClient(request_delay=args.request_delay)
    rows = [
        row for event in discover_city_events(client, args.city, start, end)
        for row in process_event(client, args.city, event, args.hours, zone, args.fidelity, args.max_staleness_minutes * 60)
    ]
    rows.sort(key=lambda row: (row["market_date"], row["cutoff_local"]))
    report = {
        "study": f"{args.city} fixed-time >= {args.threshold_cents:g}c favourite display-price proxy",
        "market_date_range": {"start": start.isoformat(), "end": end.isoformat()},
        "cutoffs_local": [f"{hour:02d}:00" for hour in args.hours], "threshold_cents": args.threshold_cents,
        "results": summarize(rows, args.threshold_cents),
        "important_limit": "mean_proxy_pnl assumes the historical display price was a fully executable buy price. It is not a trading PnL because historic asks, spreads, depth, and fees are unavailable.",
    }
    write_csv(output, rows)
    summary_output.parent.mkdir(parents=True, exist_ok=True)
    summary_output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({**report, "detail_output": str(output.resolve()), "summary_output": str(summary_output.resolve()), "api_requests": client.requests}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
