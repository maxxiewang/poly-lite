#!/usr/bin/env python3
"""Measure how often Qingdao's first observed >=70c favourite later loses.

This is a market-consensus stability study.  It reconstructs each event's
cross-section from the CLOB historical price series and locks the first point
where the current highest-priced YES bucket is at or above the threshold.  It
does not model executable entry costs: historic bid/ask and depth are absent.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import statistics
import sys
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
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
    "market_date", "first_70_local", "first_70_utc", "selected_bucket",
    "selected_price_cents", "runner_up_bucket", "runner_up_price_cents",
    "favourite_lead_cents", "winning_bucket", "won", "event_slug", "status",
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


def empty_row(event: dict[str, Any]) -> dict[str, Any]:
    market_day = market_date_from_slug(event)
    return {
        "market_date": market_day.isoformat() if market_day else "",
        "first_70_local": "", "first_70_utc": "", "selected_bucket": "",
        "selected_price_cents": "", "runner_up_bucket": "", "runner_up_price_cents": "",
        "favourite_lead_cents": "", "winning_bucket": "", "won": "",
        "event_slug": str(event.get("slug") or ""), "status": "pending",
    }


def process_event(
    client: ApiClient, event: dict[str, Any], threshold: float, fidelity: int, max_age_seconds: int, local_zone: ZoneInfo
) -> dict[str, Any]:
    row = empty_row(event)
    markets = [market for market in event.get("markets", []) if isinstance(market, dict)]
    winner = final_winner(markets)
    if winner is None:
        row["status"] = "no_unique_final_winner"
        return row
    row["winning_bucket"] = str(winner.get("groupItemTitle") or winner.get("question") or "")
    winner_token = str(yes_data(winner)[0])

    panel: list[dict[str, Any]] = []
    starts: list[int] = []
    ends: list[int] = []
    for market in markets:
        try:
            token, _ = yes_data(market)
        except (StopIteration, ValueError, TypeError, json.JSONDecodeError):
            row["status"] = "market_outcome_data_invalid"
            return row
        start = parse_time(market.get("startDate") or event.get("startDate") or event.get("creationDate"))
        end = parse_time(event.get("closedTime") or market.get("closedTime") or event.get("endDate"))
        if start is None or end is None or end <= start:
            row["status"] = "history_window_invalid"
            return row
        starts.append(start)
        ends.append(end)
        panel.append({
            "token": str(token),
            "title": str(market.get("groupItemTitle") or market.get("question") or ""),
            "bucket_order": market_threshold(market), "_token": str(token),
            "_start_ts": start, "_end_ts": end,
        })
    # One shared panel is valid only once every outcome market has opened.
    panel_start, panel_end = max(starts), min(ends)
    if panel_end <= panel_start:
        row["status"] = "no_common_panel_window"
        return row
    for item in panel:
        item["_start_ts"], item["_end_ts"] = panel_start, panel_end
    histories = fetch_price_batch(client, panel, fidelity)
    updates: dict[int, list[tuple[str, float]]] = defaultdict(list)
    for item in panel:
        for point in histories.get(item["token"], []):
            try:
                timestamp, price = int(point["t"]), float(point["p"])
            except (KeyError, TypeError, ValueError):
                continue
            if panel_start <= timestamp <= panel_end and 0 <= price <= 1:
                updates[timestamp].append((item["token"], price))
    if not updates:
        row["status"] = "price_history_empty"
        return row

    meta = {item["token"]: item for item in panel}
    latest: dict[str, tuple[int, float]] = {}
    for timestamp in sorted(updates):
        for token, price in updates[timestamp]:
            latest[token] = (timestamp, price)
        if len(latest) != len(panel) or any(timestamp - point[0] > max_age_seconds for point in latest.values()):
            continue
        ranked = sorted(
            (
                {**meta[token], "price": point[1], "observed_at": point[0]}
                for token, point in latest.items()
            ),
            key=lambda item: (-float(item["price"]), float(item["bucket_order"]) if item["bucket_order"] is not None else float("inf"), item["title"], item["token"]),
        )
        selected = ranked[0]
        if float(selected["price"]) < threshold:
            continue
        runner = ranked[1] if len(ranked) > 1 else None
        observed_at = datetime.fromtimestamp(timestamp, timezone.utc)
        row.update({
            "first_70_local": observed_at.astimezone(local_zone).isoformat(),
            "first_70_utc": observed_at.isoformat(),
            "selected_bucket": selected["title"],
            "selected_price_cents": round(float(selected["price"]) * 100, 4),
            "runner_up_bucket": runner["title"] if runner else "",
            "runner_up_price_cents": round(float(runner["price"]) * 100, 4) if runner else "",
            "favourite_lead_cents": round((float(selected["price"]) - float(runner["price"])) * 100, 4) if runner else "",
            "won": "true" if selected["token"] == winner_token else "false",
            "status": "ok",
        })
        return row
    row["status"] = "never_observed_at_threshold"
    return row


def time_bin(value: str) -> str:
    hour = datetime.fromisoformat(value).hour
    if hour < 9:
        return "before 09:00"
    if hour < 11:
        return "09:00-11:00"
    if hour < 13:
        return "11:00-13:00"
    if hour < 15:
        return "13:00-15:00"
    return "15:00+"


def summarize(rows: list[dict[str, Any]], city: str, threshold: float, start: date, end: date) -> dict[str, Any]:
    selected = [row for row in rows if row["status"] == "ok"]
    bins: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in selected:
        bins[time_bin(row["first_70_local"])].append(row)
    def stats(group: list[dict[str, Any]]) -> dict[str, Any]:
        flips = sum(row["won"] == "false" for row in group)
        return {"n": len(group), "flips": flips, "flip_rate": round(flips / len(group), 4) if group else None}
    return {
        "study": f"{city} first-observed high-consensus favourite reversal rate",
        "market_date_range": {"start": start.isoformat(), "end": end.isoformat()},
        "threshold_cents": round(threshold * 100, 4),
        "events_found": len(rows),
        "threshold_events": stats(selected),
        "first_observed_time_bins": {label: stats(group) for label, group in bins.items()},
        "excluded_by_status": {status: sum(row["status"] == status for row in rows) for status in sorted({row["status"] for row in rows if row["status"] != "ok"})},
        "important_limit": "A crossing is the first minute-level historical price point where a fully fresh panel shows the favourite at threshold. Historical p is a display-price proxy, not a verified executable ask, trade time, or order-book depth.",
    }


def write_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(rows)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--city", default="Qingdao")
    parser.add_argument("--timezone", default="Asia/Shanghai")
    parser.add_argument("--days", type=int, default=180)
    parser.add_argument("--start-date", type=date.fromisoformat)
    parser.add_argument("--end-date", type=date.fromisoformat)
    parser.add_argument("--threshold-cents", type=float, default=70.0)
    parser.add_argument("--fidelity", type=int, default=1)
    parser.add_argument("--max-staleness-minutes", type=int, default=5)
    parser.add_argument("--request-delay", type=float, default=0.25)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--summary-output", type=Path)
    args = parser.parse_args()
    if args.days < 1 or not 0 < args.threshold_cents <= 100 or args.fidelity < 1 or args.max_staleness_minutes < 0:
        parser.error("days/fidelity must be positive; threshold must be in (0, 100]; staleness must be non-negative")
    try:
        zone = ZoneInfo(args.timezone)
    except Exception as exc:
        parser.error(f"invalid IANA timezone: {args.timezone}: {exc}")
    end = args.end_date or (datetime.now(zone).date() - timedelta(days=1))
    start = args.start_date or (end - timedelta(days=args.days - 1))
    if end < start:
        parser.error("end-date must not precede start-date")
    city_slug = re.sub(r"\s+", "_", args.city.strip().casefold())
    output = args.output or Path(f"output/polymarket_{city_slug}_first_70_favourite_last_{args.days}_days.csv")
    summary_output = args.summary_output or output.with_suffix(".summary.json")
    client = ApiClient(request_delay=args.request_delay)
    rows = [
        process_event(client, event, args.threshold_cents / 100, args.fidelity, args.max_staleness_minutes * 60, zone)
        for event in discover_city_events(client, args.city, start, end)
    ]
    rows.sort(key=lambda row: (row["market_date"], row["event_slug"]))
    summary = summarize(rows, args.city, args.threshold_cents / 100, start, end)
    write_csv(output, rows)
    summary_output.parent.mkdir(parents=True, exist_ok=True)
    summary_output.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({**summary, "detail_output": str(output.resolve()), "summary_output": str(summary_output.resolve()), "api_requests": client.requests, "api_retries": client.retries}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
