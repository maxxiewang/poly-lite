#!/usr/bin/env python3
"""Export one-row-per-city-day Polymarket temperature reversal data.

The collector runs one city at a time, writes an atomic JSON checkpoint after
every CLOB batch, and can resume without requesting completed price histories.
"""

from __future__ import annotations

import argparse
import csv
from http.client import IncompleteRead, RemoteDisconnected
import json
import re
import socket
import sys
import threading
import time
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from generate_polymarket_weather_city_starts import (
    GAMMA_EVENTS_KEYSET_API,
    city_labels,
    event_city_label,
    load_city_enums,
    market_date_from_slug,
    slugify_city,
)


CLOB_BATCH_HISTORY_API = "https://clob.polymarket.com/batch-prices-history"
USER_AGENT = "poly-lite-temperature-reversal-export/1.0"
CACHE_VERSION = 1
CSV_FIELDS = [
    "city",
    "date",
    "winning_bucket",
    "previous_bucket",
    "previous_peak_cents",
    "peak_time_utc",
    "reversal_70",
    "reversal_80",
    "reversal_90",
    "event_slug",
    "status",
]
START_DATE_PATTERN = re.compile(r"^\|\s*\d+\s*\|\s*([^|]+?)\s*\|\s*(\d{4}-\d{2}-\d{2})\s*\|")


class ApiClient:
    """Small rate-limited JSON client with 429/5xx retry support."""

    def __init__(
        self,
        *,
        request_delay: float = 0.25,
        attempts: int = 7,
        opener: Callable[..., Any] = urlopen,
        sleeper: Callable[[float], None] = time.sleep,
    ) -> None:
        self.request_delay = request_delay
        self.attempts = attempts
        self.opener = opener
        self.sleeper = sleeper
        self.last_request_at = 0.0
        self.lock = threading.Lock()
        self.requests = 0
        self.retries = 0

    def _pace(self) -> None:
        with self.lock:
            remaining = self.request_delay - (time.monotonic() - self.last_request_at)
            if remaining > 0:
                self.sleeper(remaining)
            self.last_request_at = time.monotonic()

    def json(self, url: str, *, body: dict[str, Any] | None = None) -> Any:
        encoded = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"User-Agent": USER_AGENT}
        if encoded is not None:
            headers["Content-Type"] = "application/json"
        request = Request(url, data=encoded, headers=headers, method="POST" if encoded is not None else "GET")
        for attempt in range(self.attempts):
            self._pace()
            self.requests += 1
            try:
                with self.opener(request, timeout=60) as response:
                    return json.load(response)
            except HTTPError as exc:
                retryable = exc.code == 429 or exc.code >= 500
                if not retryable or attempt + 1 == self.attempts:
                    details = exc.read().decode("utf-8", errors="replace") if exc.fp else ""
                    raise RuntimeError(f"HTTP {exc.code} for {url}: {details}") from exc
                retry_after = exc.headers.get("Retry-After") if exc.headers else None
                try:
                    wait_seconds = float(retry_after) if retry_after else min(30.0, 2.0**attempt)
                except ValueError:
                    wait_seconds = min(30.0, 2.0**attempt)
                self.retries += 1
                print(f"HTTP {exc.code}; retrying in {wait_seconds:.1f}s", file=sys.stderr)
                self.sleeper(wait_seconds)
            except (URLError, TimeoutError, socket.timeout, IncompleteRead, RemoteDisconnected, json.JSONDecodeError) as exc:
                if attempt + 1 == self.attempts:
                    raise RuntimeError(f"Request failed after {self.attempts} attempts: {url}: {exc}") from exc
                wait_seconds = min(30.0, 2.0**attempt)
                self.retries += 1
                print(f"Transient request error; retrying in {wait_seconds:.1f}s", file=sys.stderr)
                self.sleeper(wait_seconds)
        raise AssertionError("unreachable")


def parse_json_array(value: Any) -> list[Any]:
    if isinstance(value, list):
        return value
    if isinstance(value, str):
        decoded = json.loads(value)
        if isinstance(decoded, list):
            return decoded
    raise ValueError(f"Expected JSON array, received {value!r}")


def yes_data(market: dict[str, Any]) -> tuple[str, float]:
    outcomes = parse_json_array(market.get("outcomes"))
    prices = parse_json_array(market.get("outcomePrices"))
    tokens = parse_json_array(market.get("clobTokenIds"))
    yes_index = next(index for index, outcome in enumerate(outcomes) if str(outcome).casefold() == "yes")
    return str(tokens[yes_index]), float(prices[yes_index])


def parse_time(value: Any) -> int | None:
    if not value:
        return None
    raw = str(value).replace("Z", "+00:00")
    # Gamma has historical records with five-digit fractional seconds, whereas
    # datetime.fromisoformat requires a normalized microsecond component.
    match = re.match(r"^(.*\.)(\d+)([+-]\d{2}:\d{2})$", raw)
    if match:
        raw = f"{match.group(1)}{match.group(2)[:6].ljust(6, '0')}{match.group(3)}"
    return int(datetime.fromisoformat(raw).timestamp())


def load_start_dates(path: Path) -> dict[str, date]:
    starts: dict[str, date] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        match = START_DATE_PATTERN.match(line)
        if match:
            starts[match.group(1).strip()] = date.fromisoformat(match.group(2))
    return starts


def discover_city_events(client: ApiClient, city: str, start_date: date, end_date: date) -> list[dict[str, Any]]:
    allowed_labels = {label.casefold() for label in city_labels(city)}
    found: dict[str, dict[str, Any]] = {}
    for label in city_labels(city):
        cursor = ""
        while True:
            params: dict[str, Any] = {
                "title_search": f"Highest temperature in {label}",
                "closed": "true",
                "limit": 500,
                "order": "endDate",
                "ascending": "true",
                "end_date_min": f"{(start_date - timedelta(days=2)).isoformat()}T00:00:00Z",
                "end_date_max": f"{(end_date + timedelta(days=3)).isoformat()}T00:00:00Z",
            }
            if cursor:
                params["after_cursor"] = cursor
            payload = client.json(f"{GAMMA_EVENTS_KEYSET_API}?{urlencode(params)}")
            if not isinstance(payload, dict) or not isinstance(payload.get("events"), list):
                raise ValueError("Unexpected Gamma keyset response")
            for event in payload["events"]:
                if not isinstance(event, dict):
                    continue
                event_label = event_city_label(event)
                event_date = market_date_from_slug(event)
                slug = str(event.get("slug") or "")
                if (
                    event_label is not None
                    and event_label.casefold() in allowed_labels
                    and event_date is not None
                    and start_date <= event_date <= end_date
                    and slug
                ):
                    found[slug] = event
            next_cursor = str(payload.get("next_cursor") or "")
            if not next_cursor or next_cursor == cursor or not payload["events"]:
                break
            cursor = next_cursor
    # Gamma sometimes returns both a normal slug and an ``arch-`` slug for the
    # same city/date.  Some arch-prefixed events are the real, traded market.
    # Keep one row per day, preferring a market opened before its target/end
    # time and then the candidate with greater volume.
    by_date: dict[date, dict[str, Any]] = {}

    def candidate_score(event: dict[str, Any]) -> tuple[int, float]:
        opened = parse_time(event.get("startDate") or event.get("creationDate"))
        ended = parse_time(event.get("endDate"))
        chronology_ok = int(opened is not None and ended is not None and opened <= ended)
        try:
            volume = float(event.get("volume") or 0)
        except (TypeError, ValueError):
            volume = 0.0
        return chronology_ok, volume

    for event in found.values():
        event_date = market_date_from_slug(event)
        if event_date is None:
            continue
        current = by_date.get(event_date)
        if current is None or candidate_score(event) > candidate_score(current):
            by_date[event_date] = event
    return [by_date[event_date] for event_date in sorted(by_date)]


def market_threshold(market: dict[str, Any]) -> float | None:
    try:
        return float(market.get("groupItemThreshold"))
    except (TypeError, ValueError):
        return None


def base_row(city: str, event: dict[str, Any]) -> dict[str, Any]:
    event_date = market_date_from_slug(event)
    return {
        "city": city,
        "date": event_date.isoformat() if event_date else "",
        "winning_bucket": "",
        "previous_bucket": "",
        "previous_peak_cents": None,
        "peak_time_utc": "",
        "reversal_70": False,
        "reversal_80": False,
        "reversal_90": False,
        "event_slug": str(event.get("slug") or ""),
        "status": "pending",
    }


def prepare_event(city: str, event: dict[str, Any]) -> dict[str, Any]:
    row = base_row(city, event)
    markets = [market for market in event.get("markets", []) if isinstance(market, dict)]
    settled: list[tuple[dict[str, Any], float]] = []
    for market in markets:
        try:
            _, final_yes = yes_data(market)
        except (StopIteration, ValueError, TypeError, json.JSONDecodeError):
            continue
        if final_yes >= 0.99:
            settled.append((market, final_yes))
    if len(settled) != 1:
        row["status"] = "no_unique_winner"
        return row

    winner = settled[0][0]
    ordered = [(market_threshold(market), market) for market in markets]
    if any(threshold is None for threshold, _ in ordered):
        row["status"] = "bucket_order_missing"
        return row
    ordered.sort(key=lambda item: float(item[0]))
    winner_index = next((index for index, (_, market) in enumerate(ordered) if market is winner), -1)
    row["winning_bucket"] = str(winner.get("groupItemTitle") or "")
    if winner_index <= 0:
        row["status"] = "winner_is_lowest_bucket"
        return row

    previous = ordered[winner_index - 1][1]
    row["previous_bucket"] = str(previous.get("groupItemTitle") or "")
    try:
        token, previous_final_yes = yes_data(previous)
    except (StopIteration, ValueError, TypeError, json.JSONDecodeError):
        row["status"] = "previous_yes_data_invalid"
        return row
    if previous_final_yes > 0.01:
        row["status"] = "previous_not_settled_no"
        return row

    start_ts = parse_time(previous.get("startDate") or event.get("startDate") or event.get("creationDate"))
    end_ts = parse_time(event.get("closedTime") or previous.get("closedTime") or event.get("endDate"))
    if start_ts is None or end_ts is None or end_ts <= start_ts:
        row["status"] = "history_window_invalid"
        return row
    row.update({"_token": token, "_start_ts": start_ts - 60, "_end_ts": end_ts + 60})
    return row


def checkpoint_path(cache_dir: Path, city: str) -> Path:
    return cache_dir / f"{slugify_city(city)}.json"


def write_checkpoint(path: Path, city: str, fidelity: int, rows: dict[str, dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "version": CACHE_VERSION,
        "city": city,
        "fidelity": fidelity,
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "rows": rows,
    }
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temporary.replace(path)


def read_checkpoint(path: Path, city: str, fidelity: int) -> dict[str, dict[str, Any]]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    if payload.get("version") != CACHE_VERSION or payload.get("city") != city or payload.get("fidelity") != fidelity:
        raise ValueError(f"Incompatible checkpoint: {path}")
    rows = payload.get("rows")
    if not isinstance(rows, dict):
        raise ValueError(f"Invalid checkpoint rows: {path}")
    loaded = {str(slug): row for slug, row in rows.items() if isinstance(row, dict)}
    for row in loaded.values():
        backfill_reversal_flags(row)
    return loaded


def backfill_reversal_flags(row: dict[str, Any]) -> None:
    """Derive all threshold flags, including for checkpoints from older versions."""
    try:
        peak_cents = float(row.get("previous_peak_cents"))
    except (TypeError, ValueError):
        peak_cents = -1.0
    row["reversal_70"] = peak_cents >= 70.0
    row["reversal_80"] = peak_cents >= 80.0
    row["reversal_90"] = peak_cents >= 90.0


def apply_history(row: dict[str, Any], history: list[dict[str, Any]]) -> None:
    valid = [point for point in history if isinstance(point, dict) and "t" in point and "p" in point]
    if not valid:
        row["status"] = "price_history_empty"
    else:
        peak = max(valid, key=lambda point: float(point["p"]))
        peak_price = float(peak["p"])
        peak_timestamp = int(peak["t"])
        row.update(
            {
                "previous_peak_cents": round(peak_price * 100, 4),
                "peak_time_utc": datetime.fromtimestamp(peak_timestamp, tz=timezone.utc).isoformat(),
                "reversal_70": peak_price >= 0.70,
                "reversal_80": peak_price >= 0.80,
                "reversal_90": peak_price >= 0.90,
                "status": "ok",
            }
        )
    row.pop("_token", None)
    row.pop("_start_ts", None)
    row.pop("_end_ts", None)


def fetch_price_batch(client: ApiClient, rows: list[dict[str, Any]], fidelity: int) -> dict[str, list[dict[str, Any]]]:
    histories: dict[str, list[dict[str, Any]]] = {
        str(row["_token"]): [] for row in rows
    }
    first_ts = min(int(row["_start_ts"]) for row in rows)
    last_ts = max(int(row["_end_ts"]) for row in rows)
    max_window_seconds = 5 * 86400
    window_start = first_ts
    while window_start < last_ts:
        window_end = min(window_start + max_window_seconds, last_ts)
        active_tokens = [
            str(row["_token"])
            for row in rows
            if int(row["_start_ts"]) <= window_end and int(row["_end_ts"]) >= window_start
        ]
        payload = client.json(
            CLOB_BATCH_HISTORY_API,
            body={
                "markets": active_tokens,
                "start_ts": window_start,
                "end_ts": window_end,
                "fidelity": fidelity,
            },
        )
        history = payload.get("history") if isinstance(payload, dict) else None
        if not isinstance(history, dict):
            raise ValueError("Unexpected CLOB batch history response")
        for token, points in history.items():
            if token in histories and isinstance(points, list):
                histories[token].extend(points)
        if window_end == last_ts:
            break
        window_start = window_end + 1
    return histories


def group_price_batches(rows: list[dict[str, Any]], *, max_size: int = 20, max_span_days: int = 5) -> list[list[dict[str, Any]]]:
    """Keep a batch's shared absolute history window reasonably small.

    The CLOB endpoint accepts 20 tokens, but putting 20 consecutive daily
    markets into one minute-fidelity request creates a multi-week shared
    window and is rejected.  This span guard normally yields 4-5 tokens.
    """
    batches: list[list[dict[str, Any]]] = []
    current: list[dict[str, Any]] = []
    max_span_seconds = max_span_days * 86400
    for row in rows:
        candidate = [*current, row]
        span = max(int(item["_end_ts"]) for item in candidate) - min(
            int(item["_start_ts"]) for item in candidate
        )
        if current and (len(candidate) > max_size or span > max_span_seconds):
            batches.append(current)
            current = [row]
        else:
            current = candidate
    if current:
        batches.append(current)
    return batches


def process_city(
    client: ApiClient,
    city: str,
    start_date: date,
    end_date: date,
    *,
    cache_dir: Path,
    resume: bool,
    fidelity: int,
    stop_after_batches: int,
    progress_every_batches: int,
) -> tuple[dict[str, dict[str, Any]], dict[str, Any], bool]:
    path = checkpoint_path(cache_dir, city)
    cached = read_checkpoint(path, city, fidelity) if resume and path.exists() else {}
    events = discover_city_events(client, city, start_date, end_date)
    event_slugs = {str(event.get("slug")) for event in events}
    rows: dict[str, dict[str, Any]] = {}
    reused = 0
    for event in events:
        slug = str(event.get("slug"))
        existing = cached.get(slug)
        if existing is not None and existing.get("status") != "pending":
            rows[slug] = existing
            reused += 1
        else:
            rows[slug] = existing if existing is not None else prepare_event(city, event)
    write_checkpoint(path, city, fidelity, rows)

    pending = sorted(
        [row for row in rows.values() if row.get("status") == "pending"],
        key=lambda row: (int(row["_start_ts"]), str(row["event_slug"])),
    )
    batches = group_price_batches(pending)
    batches_done = 0
    completed_rows = 0
    for batch_index, batch in enumerate(batches):
        histories = fetch_price_batch(client, batch, fidelity)
        for row in batch:
            apply_history(row, histories.get(str(row["_token"]), []))
        batches_done += 1
        completed_rows += len(batch)
        write_checkpoint(path, city, fidelity, rows)
        if (
            batches_done == 1
            or batches_done == len(batches)
            or batches_done % progress_every_batches == 0
        ):
            print(f"{city}: completed price batch {batches_done}/{len(batches)}; rows {completed_rows}/{len(pending)}")
        if stop_after_batches and batches_done >= stop_after_batches and batch_index + 1 < len(batches):
            stats = {
                "city": city,
                "events": len(event_slugs),
                "reused_rows": reused,
                "new_price_batches": batches_done,
                "remaining_rows": len(pending) - completed_rows,
            }
            return rows, stats, True

    stats = {
        "city": city,
        "events": len(event_slugs),
        "reused_rows": reused,
        "new_price_batches": batches_done,
        "remaining_rows": 0,
    }
    return rows, stats, False


def csv_value(row: dict[str, Any], field: str) -> Any:
    value = row.get(field, "")
    if field in {"reversal_70", "reversal_80", "reversal_90"}:
        return "true" if bool(value) else "false"
    return "" if value is None else value


def write_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=CSV_FIELDS)
        writer.writeheader()
        for row in sorted(rows, key=lambda item: (str(item.get("city")), str(item.get("date")))):
            writer.writerow({field: csv_value(row, field) for field in CSV_FIELDS})
    temporary.replace(path)


def main() -> int:
    parser = argparse.ArgumentParser(description="Export Polymarket adjacent-lower temperature reversals.")
    selection = parser.add_mutually_exclusive_group(required=True)
    selection.add_argument("--city", action="append", help="Run one city; repeat for more cities")
    selection.add_argument("--all", action="store_true", help="Run every configured city sequentially")
    parser.add_argument("--start-date", type=date.fromisoformat)
    parser.add_argument("--end-date", type=date.fromisoformat, default=date.today())
    parser.add_argument("--fidelity", type=int, default=1)
    parser.add_argument("--request-delay", type=float, default=0.25)
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--cache-dir", type=Path, default=Path("temp/polymarket_temperature_backtest"))
    parser.add_argument("--output", type=Path, default=Path("output/polymarket_temperature_reversals.csv"))
    parser.add_argument("--cities-file", type=Path, default=Path("next/app/weatherlist/cities.ts"))
    parser.add_argument(
        "--start-dates-file",
        type=Path,
        default=Path("docs/polymarket_weather_city_start_dates.md"),
    )
    parser.add_argument("--stop-after-price-batches", type=int, default=0, help=argparse.SUPPRESS)
    parser.add_argument("--progress-every-batches", type=int, default=25, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if (
        args.fidelity < 1
        or args.request_delay < 0
        or args.stop_after_price_batches < 0
        or args.progress_every_batches < 1
    ):
        parser.error("fidelity must be positive; delays and batch stop count cannot be negative")

    city_enums = load_city_enums(args.cities_file)
    configured = {city.casefold(): city for _, city in city_enums}
    if args.all:
        selected = [city for _, city in city_enums]
    else:
        selected = []
        for requested in args.city or []:
            city = configured.get(requested.casefold())
            if city is None:
                parser.error(f"unknown city: {requested}")
            if city not in selected:
                selected.append(city)

    start_dates = load_start_dates(args.start_dates_file)
    client = ApiClient(request_delay=args.request_delay)
    combined: list[dict[str, Any]] = []
    run_stats: list[dict[str, Any]] = []
    for city in selected:
        city_start = args.start_date or start_dates.get(city, date(2025, 1, 1))
        if args.end_date < city_start:
            parser.error(f"end date precedes start date for {city}: {city_start}")
        rows, stats, interrupted = process_city(
            client,
            city,
            city_start,
            args.end_date,
            cache_dir=args.cache_dir,
            resume=args.resume,
            fidelity=args.fidelity,
            stop_after_batches=args.stop_after_price_batches,
            progress_every_batches=args.progress_every_batches,
        )
        run_stats.append(stats)
        if interrupted:
            print("RUN_STATS " + json.dumps({"interrupted": True, "cities": run_stats, "requests": client.requests, "retries": client.retries}))
            return 75
        combined.extend(row for row in rows.values() if row.get("status") != "pending")
        write_csv(args.output, combined)
        print("CITY_DONE " + json.dumps(stats, ensure_ascii=False))

    status_counts = Counter(str(row.get("status")) for row in combined)
    summary = {
        "interrupted": False,
        "cities": run_stats,
        "rows": len(combined),
        "reversals_70": sum(bool(row.get("reversal_70")) for row in combined),
        "reversals_80": sum(bool(row.get("reversal_80")) for row in combined),
        "reversals_90": sum(bool(row.get("reversal_90")) for row in combined),
        "statuses": dict(sorted(status_counts.items())),
        "requests": client.requests,
        "retries": client.retries,
        "output": str(args.output.resolve()),
    }
    print("RUN_STATS " + json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

