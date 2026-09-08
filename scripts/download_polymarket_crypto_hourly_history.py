#!/usr/bin/env python3
"""Download resumable BTC/ETH hourly Polymarket price histories to local CSV.

This intentionally reuses the event discovery and CLOB batch-history approach
from ``backtest_polymarket_crypto_hourly_70.py``.  It performs no strategy
calculation: later threshold-grid research can run entirely from these CSVs.
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from backtest_polymarket_crypto_hourly_70 import (  # noqa: E402
    ASSETS,
    discover_hourly_events,
    outcome_tokens,
    parse_assets,
    truthy,
)
from export_polymarket_temperature_reversals import (  # noqa: E402
    ApiClient,
    fetch_price_batch,
    group_price_batches,
    parse_time,
)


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
        "events": output_dir / f"polymarket_crypto_hourly_events_{suffix}.csv",
        "prices": output_dir / f"polymarket_crypto_hourly_price_points_{suffix}.csv",
        "status": output_dir / f"polymarket_crypto_hourly_download_status_{suffix}.csv",
        "metadata": output_dir / f"polymarket_crypto_hourly_download_metadata_{suffix}.json",
    }


def prepare_asset(asset: str, events: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    event_rows: list[dict[str, Any]] = []
    token_rows: list[dict[str, Any]] = []
    for event in events:
        slug = str(event.get("slug") or "")
        end = parse_time(event.get("endDate"))
        start = end - 3600 if end is not None else None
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
        market = markets[0]
        try:
            tokens = outcome_tokens(market)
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
            "fees_enabled": str(truthy(market.get("feesEnabled"))).lower(),
            "status": "ready" if len(winners) == 1 else "no_unique_final_winner",
        })
        event_rows.append(row)
        for outcome, token, _ in tokens:
            token_rows.append({
                "_asset": asset,
                "_event_slug": slug,
                "_outcome": outcome,
                "_token": token,
                "_start_ts": start,
                "_end_ts": end,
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


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=parse_assets, default=["BTC", "ETH"])
    parser.add_argument("--days", type=int, default=90)
    parser.add_argument("--end-utc", default="")
    parser.add_argument("--fidelity", type=int, default=1)
    parser.add_argument("--request-delay", type=float, default=0.08)
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto/raw"))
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
        events = discover_hourly_events(client, asset, start_ts, end_ts)
        events_by_asset[asset] = len(events)
        current_events, current_tokens = prepare_asset(asset, events)
        event_rows.extend(current_events)
        token_rows.extend(current_tokens)
        print(f"{asset}: discovered {len(events)} resolved hourly events", file=sys.stderr)

    write_csv_atomic(paths["events"], EVENT_FIELDS, event_rows)
    paths["metadata"].parent.mkdir(parents=True, exist_ok=True)
    paths["metadata"].write_text(json.dumps({
        "study": "BTC/ETH Polymarket hourly raw price download",
        "requested_days": args.days,
        "window": {
            "start_utc": datetime.fromtimestamp(start_ts, timezone.utc).isoformat(),
            "end_utc": datetime.fromtimestamp(end_ts, timezone.utc).isoformat(),
        },
        "assets": args.assets,
        "events_discovered": events_by_asset,
        "batching": {"max_tokens": 20, "max_span_days": 1, "fidelity": args.fidelity},
        "download_complete": False,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    done = completed_tokens(paths["status"]) if args.resume else set()
    pending = [
        row for row in token_rows
        if (row["_asset"], row["_event_slug"], row["_token"]) not in done
    ]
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
                    "asset": token_row["_asset"],
                    "event_slug": token_row["_event_slug"],
                    "token_id": token,
                    "outcome": token_row["_outcome"],
                    "observed_at_utc": datetime.fromtimestamp(timestamp, timezone.utc).isoformat(),
                    "observed_ts": timestamp,
                    "price_cents": round(price * 100, 4),
                })
            status_rows.append({
                "asset": token_row["_asset"],
                "event_slug": token_row["_event_slug"],
                "token_id": token,
                "outcome": token_row["_outcome"],
                "status": "ok" if valid_points else "price_history_empty",
                "points_downloaded": len(valid_points),
            })
        append_csv(paths["prices"], PRICE_FIELDS, price_rows)
        append_csv(paths["status"], STATUS_FIELDS, status_rows)
        if index == 1 or index == len(batches) or index % 25 == 0:
            print(f"fetched history batch {index}/{len(batches)}", file=sys.stderr)

    paths["metadata"].write_text(json.dumps({
        "study": "BTC/ETH Polymarket hourly raw price download",
        "requested_days": args.days,
        "window": {
            "start_utc": datetime.fromtimestamp(start_ts, timezone.utc).isoformat(),
            "end_utc": datetime.fromtimestamp(end_ts, timezone.utc).isoformat(),
        },
        "assets": args.assets,
        "events_discovered": events_by_asset,
        "event_rows": len(event_rows),
        "token_rows": len(token_rows),
        "batching": {"max_tokens": 20, "max_span_days": 1, "fidelity": args.fidelity},
        "api_requests": client.requests,
        "api_retries": client.retries,
        "download_complete": True,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({key: str(value.resolve()) for key, value in paths.items()}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
