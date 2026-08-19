#!/usr/bin/env python3
"""Backtest first-crossing YES momentum for one Polymarket temperature city.

For every closed city-day event and every configured threshold, the script
selects the temperature bucket whose YES price first reaches the threshold.
It then holds that YES share to settlement.  Completed events are checkpointed
atomically, so an interrupted run can resume without downloading their CLOB
histories again.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import statistics
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

from export_polymarket_temperature_reversals import (
    ApiClient,
    discover_city_events,
    fetch_price_batch,
    load_start_dates,
    market_threshold,
    parse_time,
    yes_data,
)
from generate_polymarket_weather_city_starts import load_city_enums, market_date_from_slug, slugify_city


CACHE_VERSION = 1
DEFAULT_THRESHOLDS = (70, 75, 80, 85, 90, 95)
DETAIL_FIELDS = [
    "city",
    "date",
    "threshold_cents",
    "signal_bucket",
    "signal_time_utc",
    "entry_yes_cents",
    "winning_bucket",
    "won",
    "minutes_to_event_end",
    "gross_pnl_cents",
    "assumed_taker_fee_cents",
    "net_pnl_cents",
    "event_slug",
    "status",
]
SUMMARY_FIELDS = [
    "city",
    "threshold_cents",
    "days_tested",
    "signal_days",
    "wins",
    "losses",
    "win_rate",
    "avg_entry_yes_cents",
    "breakeven_win_rate_current_fee",
    "edge_percentage_points",
    "gross_ev_cents_per_trade",
    "assumed_taker_fee_cents_per_trade",
    "net_ev_cents_per_trade",
    "net_ev_ci95_low_cents",
    "net_ev_ci95_high_cents",
    "roi_on_cost",
    "total_net_pnl_cents_one_share",
    "max_drawdown_cents_one_share",
    "positive_after_current_fee",
]


def parse_thresholds(value: str) -> tuple[int, ...]:
    try:
        thresholds = tuple(sorted({int(part.strip()) for part in value.split(",") if part.strip()}))
    except ValueError as exc:
        raise argparse.ArgumentTypeError("thresholds must be comma-separated integer cents") from exc
    if not thresholds or any(threshold <= 0 or threshold >= 100 for threshold in thresholds):
        raise argparse.ArgumentTypeError("thresholds must be integers strictly between 0 and 100")
    return thresholds


def cache_path(cache_dir: Path, city: str) -> Path:
    return cache_dir / f"{slugify_city(city)}.json"


def write_json_atomic(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temporary.replace(path)


def new_cache(city: str, fidelity: int, thresholds: tuple[int, ...], fee_rate: float) -> dict[str, Any]:
    return {
        "version": CACHE_VERSION,
        "city": city,
        "fidelity": fidelity,
        "thresholds": list(thresholds),
        "fee_rate": fee_rate,
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "events": {},
    }


def load_cache(
    path: Path,
    city: str,
    fidelity: int,
    thresholds: tuple[int, ...],
    fee_rate: float,
) -> dict[str, Any]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    expected = (CACHE_VERSION, city, fidelity, list(thresholds), fee_rate)
    actual = (
        payload.get("version"),
        payload.get("city"),
        payload.get("fidelity"),
        payload.get("thresholds"),
        payload.get("fee_rate"),
    )
    if actual != expected or not isinstance(payload.get("events"), dict):
        raise ValueError(f"Incompatible checkpoint: {path}")
    return payload


def write_cache(path: Path, payload: dict[str, Any]) -> None:
    payload["updated_at"] = datetime.now(timezone.utc).isoformat()
    write_json_atomic(path, payload)


def event_failure(city: str, event: dict[str, Any], status: str) -> dict[str, Any]:
    event_date = market_date_from_slug(event)
    return {
        "city": city,
        "date": event_date.isoformat() if event_date else "",
        "event_slug": str(event.get("slug") or ""),
        "winning_bucket": "",
        "event_status": status,
        "signals": {},
    }


def process_event(
    client: ApiClient,
    city: str,
    event: dict[str, Any],
    thresholds: tuple[int, ...],
    fidelity: int,
    fee_rate: float,
) -> dict[str, Any]:
    markets = [market for market in event.get("markets", []) if isinstance(market, dict)]
    usable: list[dict[str, Any]] = []
    winners: list[dict[str, Any]] = []
    event_start_ts = parse_time(event.get("startDate") or event.get("creationDate"))
    event_end_ts = parse_time(event.get("endDate"))
    if event_start_ts is None or event_end_ts is None or event_end_ts <= event_start_ts:
        return event_failure(city, event, "event_window_invalid")

    for market in markets:
        try:
            token, final_yes = yes_data(market)
        except (StopIteration, ValueError, TypeError, json.JSONDecodeError):
            continue
        title = str(market.get("groupItemTitle") or "")
        bucket_order = market_threshold(market)
        market_start_ts = parse_time(market.get("startDate")) or event_start_ts
        market_closed_ts = parse_time(market.get("closedTime"))
        cutoff_ts = min(event_end_ts, market_closed_ts) if market_closed_ts else event_end_ts
        if not title or bucket_order is None or cutoff_ts <= market_start_ts:
            continue
        row = {
            "title": title,
            "bucket_order": bucket_order,
            "token": token,
            "final_yes": final_yes,
            "start_ts": market_start_ts,
            "cutoff_ts": cutoff_ts,
            "_token": token,
            "_start_ts": market_start_ts - 60,
            "_end_ts": cutoff_ts - 1,
        }
        usable.append(row)
        if final_yes >= 0.99:
            winners.append(row)

    if len(winners) != 1:
        return event_failure(city, event, "no_unique_winner")
    if not usable:
        return event_failure(city, event, "no_usable_markets")

    histories: dict[str, list[dict[str, Any]]] = {}
    for index in range(0, len(usable), 20):
        histories.update(fetch_price_batch(client, usable[index : index + 20], fidelity))

    normalized: dict[str, list[tuple[int, float]]] = {}
    for market in usable:
        points: list[tuple[int, float]] = []
        for point in histories.get(str(market["token"]), []):
            try:
                timestamp = int(point["t"])
                price = float(point["p"])
            except (KeyError, TypeError, ValueError):
                continue
            if market["start_ts"] <= timestamp < market["cutoff_ts"] and 0 <= price <= 1:
                points.append((timestamp, price))
        normalized[str(market["token"])] = sorted(set(points))

    winner = winners[0]
    signals: dict[str, dict[str, Any]] = {}
    for threshold_cents in thresholds:
        threshold = threshold_cents / 100
        candidates: list[tuple[int, float, float, str, dict[str, Any]]] = []
        for market in usable:
            hit = next(
                (point for point in normalized[str(market["token"])] if point[1] >= threshold),
                None,
            )
            if hit is not None:
                candidates.append((hit[0], market["bucket_order"], hit[1], market["title"], market))
        if not candidates:
            signals[str(threshold_cents)] = {"status": "no_signal"}
            continue

        timestamp, _, entry_price, title, selected = min(candidates)
        won = str(selected["token"]) == str(winner["token"])
        gross_pnl = (1.0 if won else 0.0) - entry_price
        taker_fee = fee_rate * entry_price * (1.0 - entry_price)
        net_pnl = gross_pnl - taker_fee
        signals[str(threshold_cents)] = {
            "status": "signal",
            "signal_bucket": title,
            "signal_time_utc": datetime.fromtimestamp(timestamp, tz=timezone.utc).isoformat(),
            "entry_yes_cents": round(entry_price * 100, 6),
            "won": won,
            "minutes_to_event_end": round((event_end_ts - timestamp) / 60, 4),
            "gross_pnl_cents": round(gross_pnl * 100, 6),
            "assumed_taker_fee_cents": round(taker_fee * 100, 6),
            "net_pnl_cents": round(net_pnl * 100, 6),
        }

    event_date = market_date_from_slug(event)
    return {
        "city": city,
        "date": event_date.isoformat() if event_date else "",
        "event_slug": str(event.get("slug") or ""),
        "winning_bucket": str(winner["title"]),
        "event_status": "ok",
        "signals": signals,
    }


def detail_rows(events: list[dict[str, Any]], thresholds: tuple[int, ...]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for event in sorted(events, key=lambda item: (str(item.get("date")), str(item.get("event_slug")))):
        for threshold in thresholds:
            signal = event.get("signals", {}).get(str(threshold), {})
            event_status = str(event.get("event_status") or "unknown")
            signal_status = str(signal.get("status") or "")
            status = signal_status if event_status == "ok" else event_status
            rows.append(
                {
                    "city": event.get("city", ""),
                    "date": event.get("date", ""),
                    "threshold_cents": threshold,
                    "signal_bucket": signal.get("signal_bucket", ""),
                    "signal_time_utc": signal.get("signal_time_utc", ""),
                    "entry_yes_cents": signal.get("entry_yes_cents", ""),
                    "winning_bucket": event.get("winning_bucket", ""),
                    "won": "true" if signal.get("won") is True else "false" if signal.get("won") is False else "",
                    "minutes_to_event_end": signal.get("minutes_to_event_end", ""),
                    "gross_pnl_cents": signal.get("gross_pnl_cents", ""),
                    "assumed_taker_fee_cents": signal.get("assumed_taker_fee_cents", ""),
                    "net_pnl_cents": signal.get("net_pnl_cents", ""),
                    "event_slug": event.get("event_slug", ""),
                    "status": status,
                }
            )
    return rows


def maximum_drawdown(values: list[float]) -> float:
    equity = 0.0
    peak = 0.0
    drawdown = 0.0
    for value in values:
        equity += value
        peak = max(peak, equity)
        drawdown = max(drawdown, peak - equity)
    return drawdown


def mean_or_zero(values: list[float]) -> float:
    return statistics.fmean(values) if values else 0.0


def summary_rows(rows: list[dict[str, Any]], thresholds: tuple[int, ...], city: str) -> list[dict[str, Any]]:
    days_tested = len({row["date"] for row in rows if row["status"] in {"signal", "no_signal"}})
    summaries: list[dict[str, Any]] = []
    for threshold in thresholds:
        selected = [
            row for row in rows if row["threshold_cents"] == threshold and row["status"] == "signal"
        ]
        pnls = [float(row["net_pnl_cents"]) for row in selected]
        gross = [float(row["gross_pnl_cents"]) for row in selected]
        fees = [float(row["assumed_taker_fee_cents"]) for row in selected]
        entries = [float(row["entry_yes_cents"]) for row in selected]
        wins = sum(row["won"] == "true" for row in selected)
        losses = len(selected) - wins
        win_rate = wins / len(selected) if selected else 0.0
        avg_entry = mean_or_zero(entries)
        avg_fee = mean_or_zero(fees)
        breakeven = (avg_entry + avg_fee) / 100 if selected else 0.0
        net_ev = mean_or_zero(pnls)
        if len(pnls) >= 2:
            margin = 1.96 * statistics.stdev(pnls) / math.sqrt(len(pnls))
        else:
            margin = 0.0
        total_cost = sum(entry + fee for entry, fee in zip(entries, fees))
        total_net = sum(pnls)
        summaries.append(
            {
                "city": city,
                "threshold_cents": threshold,
                "days_tested": days_tested,
                "signal_days": len(selected),
                "wins": wins,
                "losses": losses,
                "win_rate": round(win_rate, 8),
                "avg_entry_yes_cents": round(avg_entry, 6),
                "breakeven_win_rate_current_fee": round(breakeven, 8),
                "edge_percentage_points": round((win_rate - breakeven) * 100, 6),
                "gross_ev_cents_per_trade": round(mean_or_zero(gross), 6),
                "assumed_taker_fee_cents_per_trade": round(avg_fee, 6),
                "net_ev_cents_per_trade": round(net_ev, 6),
                "net_ev_ci95_low_cents": round(net_ev - margin, 6),
                "net_ev_ci95_high_cents": round(net_ev + margin, 6),
                "roi_on_cost": round(total_net / total_cost, 8) if total_cost else 0.0,
                "total_net_pnl_cents_one_share": round(total_net, 6),
                "max_drawdown_cents_one_share": round(maximum_drawdown(pnls), 6),
                "positive_after_current_fee": "true" if selected and net_ev > 0 else "false",
            }
        )
    return summaries


def write_csv_atomic(path: Path, fields: list[str], rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)
    temporary.replace(path)


def main() -> int:
    parser = argparse.ArgumentParser(description="Backtest first-crossing YES momentum for one temperature city.")
    parser.add_argument("--city", required=True)
    parser.add_argument("--start-date", type=date.fromisoformat)
    parser.add_argument("--end-date", type=date.fromisoformat, default=date.today())
    parser.add_argument("--thresholds", type=parse_thresholds, default=DEFAULT_THRESHOLDS)
    parser.add_argument("--fidelity", type=int, default=1)
    parser.add_argument("--request-delay", type=float, default=0.25)
    parser.add_argument("--fee-rate", type=float, default=0.05)
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--cache-dir", type=Path, default=Path("temp/polymarket_temperature_momentum"))
    parser.add_argument("--detail-output", type=Path, required=True)
    parser.add_argument("--summary-output", type=Path, required=True)
    parser.add_argument("--cities-file", type=Path, default=Path("next/app/weatherlist/cities.ts"))
    parser.add_argument(
        "--start-dates-file",
        type=Path,
        default=Path("docs/polymarket_weather_city_start_dates.md"),
    )
    parser.add_argument("--stop-after-events", type=int, default=0, help=argparse.SUPPRESS)
    parser.add_argument("--progress-every-events", type=int, default=20, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.fidelity < 1 or args.request_delay < 0 or args.fee_rate < 0:
        parser.error("fidelity must be positive; request-delay and fee-rate cannot be negative")

    configured = {city.casefold(): city for _, city in load_city_enums(args.cities_file)}
    city = configured.get(args.city.casefold())
    if city is None:
        parser.error(f"unknown city: {args.city}")
    thresholds = tuple(args.thresholds)
    starts = load_start_dates(args.start_dates_file)
    start_date = args.start_date or starts.get(city, date(2025, 1, 1))
    if args.end_date < start_date:
        parser.error(f"end date precedes start date for {city}: {start_date}")

    path = cache_path(args.cache_dir, city)
    if args.resume and path.exists():
        checkpoint = load_cache(path, city, args.fidelity, thresholds, args.fee_rate)
    else:
        checkpoint = new_cache(city, args.fidelity, thresholds, args.fee_rate)

    client = ApiClient(request_delay=args.request_delay)
    events = discover_city_events(client, city, start_date, args.end_date)
    completed = checkpoint["events"]
    reused = 0
    downloaded = 0
    for event in events:
        slug = str(event.get("slug") or "")
        if slug in completed:
            reused += 1
            continue
        completed[slug] = process_event(client, city, event, thresholds, args.fidelity, args.fee_rate)
        downloaded += 1
        write_cache(path, checkpoint)
        if downloaded == 1 or downloaded % args.progress_every_events == 0:
            print(f"PROGRESS city={city} downloaded={downloaded} total={len(events)}")
        if args.stop_after_events and downloaded >= args.stop_after_events:
            print(
                "RUN_STATS "
                + json.dumps(
                    {
                        "interrupted": True,
                        "city": city,
                        "events": len(events),
                        "reused": reused,
                        "downloaded": downloaded,
                        "requests": client.requests,
                        "retries": client.retries,
                    },
                    ensure_ascii=False,
                )
            )
            return 75

    current_slugs = {str(event.get("slug") or "") for event in events}
    cached_events = [event for slug, event in completed.items() if slug in current_slugs]
    details = detail_rows(cached_events, thresholds)
    summaries = summary_rows(details, thresholds, city)
    write_csv_atomic(args.detail_output, DETAIL_FIELDS, details)
    write_csv_atomic(args.summary_output, SUMMARY_FIELDS, summaries)

    print(
        "RUN_STATS "
        + json.dumps(
            {
                "interrupted": False,
                "city": city,
                "events": len(events),
                "reused": reused,
                "downloaded": downloaded,
                "detail_rows": len(details),
                "requests": client.requests,
                "retries": client.retries,
                "detail_output": str(args.detail_output.resolve()),
                "summary_output": str(args.summary_output.resolve()),
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
