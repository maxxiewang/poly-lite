#!/usr/bin/env python3
"""Download resumable BTC/ETH 15-minute Polymarket price histories to local CSV.

The downloader deliberately only collects resolved 15-minute Up/Down markets
and their CLOB minute-fidelity price histories.  It does not decide a trade;
the threshold backtest can therefore be rerun locally from the resulting CSVs.
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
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
FIFTEEN_MINUTE_SERIES_IDS = {"BTC": "10192", "ETH": "10191"}
WINDOW_SECONDS = 15 * 60

EVENT_FIELDS = [
    "asset", "event_slug", "event_title", "window_start_utc", "window_end_utc",
    "up_token_id", "down_token_id", "winning_outcome", "fees_enabled", "status",
]
PRICE_FIELDS = [
    "asset", "event_slug", "token_id", "outcome", "observed_at_utc", "observed_ts", "price_cents",
]
STATUS_FIELDS = [
    "asset", "event_slug", "token_id", "outcome", "status", "points_downloaded",
]


def parse_assets(value: str) -> list[str]:
    items = [item.strip().upper() for item in value.split(",") if item.strip()]
    unknown = sorted(set(items) - ASSETS.keys())
    if not items or unknown:
        raise argparse.ArgumentTypeError(f"--assets must be drawn from {', '.join(ASSETS)}")
    return list(dict.fromkeys(items))


def truthy(value: Any) -> bool:
    return value is True or str(value).casefold() == "true"


def outcome_tokens(market: dict[str, Any]) -> list[tuple[str, str, float]]:
    outcomes = parse_json_array(market.get("outcomes"))
    prices = parse_json_array(market.get("outcomePrices"))
    tokens = parse_json_array(market.get("clobTokenIds"))
    if len(outcomes) != 2 or len(prices) != 2 or len(tokens) != 2:
        raise ValueError("expected a binary market")
    parsed = [(str(outcome), str(token), float(price)) for outcome, token, price in zip(outcomes, tokens, prices)]
    if {outcome.casefold() for outcome, _, _ in parsed} != {"up", "down"}:
        raise ValueError("expected Up and Down outcomes")
    return parsed


def as_gamma_utc(timestamp: int) -> str:
    return datetime.fromtimestamp(timestamp, timezone.utc).isoformat().replace("+00:00", "Z")


def discover_15m_events(client: ApiClient, asset: str, start_ts: int, end_ts: int) -> list[dict[str, Any]]:
    """Find closed events whose 15-minute resolution window starts in range."""
    found: dict[str, dict[str, Any]] = {}
    cursor = ""
    seen_cursors: set[str] = set()
    while True:
        params: dict[str, Any] = {
            "series_id": FIFTEEN_MINUTE_SERIES_IDS[asset],
            "closed": "true",
            "limit": 500,
            "order": "endDate",
            "ascending": "false",
            # An event's tradable resolution window begins 15 minutes before endDate.
            "end_date_min": as_gamma_utc(start_ts),
            "end_date_max": as_gamma_utc(end_ts + WINDOW_SECONDS),
        }
        if cursor:
            params["after_cursor"] = cursor
        payload = client.json(f"{GAMMA_EVENTS_KEYSET_API}?{urlencode(params)}")
        if not isinstance(payload, dict) or not isinstance(payload.get("events"), list):
            raise ValueError("unexpected Gamma keyset response")
        for event in payload["events"]:
            if not isinstance(event, dict) or not truthy(event.get("closed")):
                continue
            slug = str(event.get("slug") or "")
            end = parse_time(event.get("endDate"))
            if not slug or end is None:
                continue
            window_start = end - WINDOW_SECONDS
            if start_ts <= window_start < end_ts:
                found[slug] = event
        next_cursor = str(payload.get("next_cursor") or "")
        if not next_cursor or next_cursor in seen_cursors:
            break
        seen_cursors.add(next_cursor)
        cursor = next_cursor
    return sorted(found.values(), key=lambda event: (parse_time(event.get("endDate")) or 0, str(event.get("slug") or "")))


def write_csv_atomic(path: Path, fields: list[str], rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(f"{path.suffix}.tmp")
    with temporary.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)
    temporary.replace(path)


def append_csv(path: Path, fields: list[str], rows: list[dict[str, Any]]) -> None:
    if not rows:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    write_header = not path.exists() or path.stat().st_size == 0
    with path.open("a", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        if write_header:
            writer.writeheader()
        writer.writerows(rows)
        handle.flush()


def completed_tokens(path: Path) -> set[tuple[str, str, str]]:
    if not path.exists():
        return set()
    with path.open("r", encoding="utf-8", newline="") as handle:
        return {
            (str(row["asset"]), str(row["event_slug"]), str(row["token_id"]))
            for row in csv.DictReader(handle)
            if row.get("status") in {"ok", "price_history_empty"}
        }


def parse_utc(value: str) -> int:
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise argparse.ArgumentTypeError("--end-utc must be an ISO-8601 UTC timestamp") from exc
    if parsed.tzinfo is None:
        raise argparse.ArgumentTypeError("--end-utc must include a timezone")
    return int(parsed.timestamp())


def output_paths(output_dir: Path, days: int) -> dict[str, Path]:
    suffix = f"last_{days}_days"
    return {
        "events": output_dir / f"polymarket_crypto_15m_events_{suffix}.csv",
        "prices": output_dir / f"polymarket_crypto_15m_price_points_{suffix}.csv",
        "status": output_dir / f"polymarket_crypto_15m_download_status_{suffix}.csv",
        "metadata": output_dir / f"polymarket_crypto_15m_download_metadata_{suffix}.json",
    }


def prepare_asset(asset: str, events: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    event_rows: list[dict[str, Any]] = []
    token_rows: list[dict[str, Any]] = []
    for event in events:
        slug = str(event.get("slug") or "")
        end = parse_time(event.get("endDate"))
        start = end - WINDOW_SECONDS if end is not None else None
        row: dict[str, Any] = {
            "asset": asset,
            "event_slug": slug,
            "event_title": str(event.get("title") or ""),
            "window_start_utc": datetime.fromtimestamp(start, timezone.utc).isoformat() if start else "",
            "window_end_utc": datetime.fromtimestamp(end, timezone.utc).isoformat() if end else "",
            "up_token_id": "",
            "down_token_id": "",
            "winning_outcome": "",
            "fees_enabled": "",
            "status": "pending",
        }
        markets = [market for market in event.get("markets", []) if isinstance(market, dict)]
        if start is None or len(markets) != 1:
            row["status"] = "market_shape_invalid"
            event_rows.append(row)
            continue
        try:
            tokens = outcome_tokens(markets[0])
        except (ValueError, TypeError, json.JSONDecodeError):
            row["status"] = "outcome_data_invalid"
            event_rows.append(row)
            continue
        by_outcome = {outcome.casefold(): token for outcome, token, _ in tokens}
        winners = [outcome for outcome, _, price in tokens if price >= 0.99]
        row.update({
            "up_token_id": by_outcome["up"],
            "down_token_id": by_outcome["down"],
            "winning_outcome": winners[0] if len(winners) == 1 else "",
            "fees_enabled": str(truthy(markets[0].get("feesEnabled"))).lower(),
            "status": "ready" if len(winners) == 1 else "no_unique_final_winner",
        })
        event_rows.append(row)
        for outcome, token, _ in tokens:
            token_rows.append({
                "_asset": asset, "_event_slug": slug, "_outcome": outcome, "_token": token,
                "_start_ts": start, "_end_ts": end,
            })
    return event_rows, token_rows


def select_window(args: argparse.Namespace, metadata_path: Path) -> tuple[int, int]:
    if args.end_utc:
        end_ts = parse_utc(args.end_utc)
        return end_ts - args.days * 86400, end_ts
    if args.resume and metadata_path.exists():
        try:
            previous = json.loads(metadata_path.read_text(encoding="utf-8"))
            window = previous["window"]
            if previous.get("requested_days") == args.days and previous.get("assets") == args.assets:
                return parse_utc(window["start_utc"]), parse_utc(window["end_utc"])
        except (KeyError, TypeError, ValueError, json.JSONDecodeError):
            pass
    end_ts = int(datetime.now(timezone.utc).timestamp())
    return end_ts - args.days * 86400, end_ts


def metadata_payload(
    args: argparse.Namespace, start_ts: int, end_ts: int, events_by_asset: dict[str, int], *, complete: bool,
    event_rows: int | None = None, token_rows: int | None = None, client: ApiClient | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "study": "BTC/ETH Polymarket 15-minute raw price download",
        "requested_days": args.days,
        "window": {"start_utc": as_gamma_utc(start_ts), "end_utc": as_gamma_utc(end_ts)},
        "assets": args.assets,
        "series_ids": {asset: FIFTEEN_MINUTE_SERIES_IDS[asset] for asset in args.assets},
        "market_duration_seconds": WINDOW_SECONDS,
        "price_history_fidelity_minutes": args.fidelity,
        "batching": {"max_tokens": 20, "max_span_days": 1},
        "download_complete": complete,
    }
    if complete:
        payload.update({
            "events_discovered": events_by_asset, "event_rows": event_rows, "token_rows": token_rows,
            "api_requests": client.requests if client else 0, "api_retries": client.retries if client else 0,
        })
    else:
        payload["events_discovered"] = events_by_asset
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=parse_assets, default=["BTC", "ETH"])
    parser.add_argument("--days", type=int, default=60)
    parser.add_argument("--end-utc", default="")
    parser.add_argument("--fidelity", type=int, default=1, help="CLOB history point spacing in minutes")
    parser.add_argument("--request-delay", type=float, default=0.08)
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto/15m/raw"))
    parser.add_argument("--resume", action=argparse.BooleanOptionalAction, default=True)
    args = parser.parse_args()
    if args.days < 1 or args.fidelity < 1 or args.request_delay < 0:
        parser.error("--days and --fidelity must be positive; --request-delay must be non-negative")

    paths = output_paths(args.output_dir, args.days)
    start_ts, end_ts = select_window(args, paths["metadata"])
    client = ApiClient(request_delay=args.request_delay)
    events_by_asset: dict[str, int] = {}
    event_rows: list[dict[str, Any]] = []
    token_rows: list[dict[str, Any]] = []
    for asset in args.assets:
        events = discover_15m_events(client, asset, start_ts, end_ts)
        events_by_asset[asset] = len(events)
        current_events, current_tokens = prepare_asset(asset, events)
        event_rows.extend(current_events)
        token_rows.extend(current_tokens)
        print(f"{asset}: discovered {len(events)} resolved 15-minute events", file=sys.stderr)

    write_csv_atomic(paths["events"], EVENT_FIELDS, event_rows)
    paths["metadata"].parent.mkdir(parents=True, exist_ok=True)
    paths["metadata"].write_text(
        json.dumps(metadata_payload(args, start_ts, end_ts, events_by_asset, complete=False), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    done = completed_tokens(paths["status"]) if args.resume else set()
    pending = [row for row in token_rows if (row["_asset"], row["_event_slug"], row["_token"]) not in done]
    batches = group_price_batches(pending, max_size=20, max_span_days=1)
    print(f"price histories: {len(done)} cached tokens; {len(pending)} pending across {len(batches)} batches", file=sys.stderr)
    for index, batch in enumerate(batches, start=1):
        histories = fetch_price_batch(client, batch, args.fidelity)
        price_rows: list[dict[str, Any]] = []
        status_rows: list[dict[str, Any]] = []
        for token_row in batch:
            token = str(token_row["_token"])
            valid_points: list[tuple[int, float]] = []
            for point in histories.get(token, []):
                try:
                    timestamp, price = int(point["t"]), float(point["p"])
                except (KeyError, TypeError, ValueError):
                    continue
                if int(token_row["_start_ts"]) <= timestamp <= int(token_row["_end_ts"]) and 0 <= price <= 1:
                    valid_points.append((timestamp, price))
            for timestamp, price in valid_points:
                price_rows.append({
                    "asset": token_row["_asset"], "event_slug": token_row["_event_slug"], "token_id": token,
                    "outcome": token_row["_outcome"],
                    "observed_at_utc": datetime.fromtimestamp(timestamp, timezone.utc).isoformat(),
                    "observed_ts": timestamp, "price_cents": round(price * 100, 4),
                })
            status_rows.append({
                "asset": token_row["_asset"], "event_slug": token_row["_event_slug"], "token_id": token,
                "outcome": token_row["_outcome"], "status": "ok" if valid_points else "price_history_empty",
                "points_downloaded": len(valid_points),
            })
        append_csv(paths["prices"], PRICE_FIELDS, price_rows)
        append_csv(paths["status"], STATUS_FIELDS, status_rows)
        if index == 1 or index == len(batches) or index % 25 == 0:
            print(f"fetched history batch {index}/{len(batches)}", file=sys.stderr)

    paths["metadata"].write_text(
        json.dumps(
            metadata_payload(args, start_ts, end_ts, events_by_asset, complete=True,
                             event_rows=len(event_rows), token_rows=len(token_rows), client=client),
            ensure_ascii=False, indent=2,
        ) + "\n",
        encoding="utf-8",
    )
    print(json.dumps({key: str(value.resolve()) for key, value in paths.items()}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
