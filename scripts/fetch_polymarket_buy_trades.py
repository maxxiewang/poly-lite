#!/usr/bin/env python3
"""Fetch a Polymarket user's BUY activity and export timestamps in Beijing time.

This script uses only Python's standard library.  The activity API is paged
with ``offset`` so that BUY records can be collected beyond the first page.
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo


API_URL = "https://data-api.polymarket.com/activity"
DEFAULT_USER = "0x6011655c4afb76f36dd1b08a137a1ba73466b31e"


def get_page(user: str, limit: int, offset: int, attempts: int = 4) -> list[dict[str, Any]]:
    """Request one API page, retrying transient connection/rate-limit failures."""
    query = urlencode(
        {
            "limit": limit,
            "offset": offset,
            "sortBy": "TIMESTAMP",
            "sortDirection": "DESC",
            "user": user,
        }
    )
    request = Request(f"{API_URL}?{query}", headers={"User-Agent": "polymarket-buy-export/1.0"})
    for attempt in range(1, attempts + 1):
        try:
            with urlopen(request, timeout=30) as response:
                payload = json.load(response)
            if not isinstance(payload, list):
                raise ValueError(f"API returned {type(payload).__name__}, expected a list")
            return [item for item in payload if isinstance(item, dict)]
        except (HTTPError, URLError, TimeoutError, json.JSONDecodeError, ValueError) as exc:
            if attempt == attempts:
                raise RuntimeError(f"Failed to fetch offset {offset}: {exc}") from exc
            delay = 2 ** (attempt - 1)
            print(f"Request offset {offset} failed ({exc}); retrying in {delay}s...", file=sys.stderr)
            time.sleep(delay)
    raise AssertionError("unreachable")


def beijing_time(value: Any) -> str:
    """Return an ISO-8601 Beijing time string while retaining the source timestamp separately."""
    try:
        seconds = int(float(value))
        return datetime.fromtimestamp(seconds, tz=timezone.utc).astimezone(ZoneInfo("Asia/Shanghai")).isoformat()
    except (TypeError, ValueError, OSError, OverflowError):
        return ""


def export_rows(rows: list[dict[str, Any]], output: Path) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    # Write a temporary file first, so an interrupted run never leaves a partial export.
    temporary = output.with_suffix(output.suffix + ".tmp")
    with temporary.open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=["timestamp", "beijing_time", "side", "transaction_hash", "title", "slug", "raw_record"],
        )
        writer.writeheader()
        for record in rows:
            writer.writerow(
                {
                    "timestamp": record.get("timestamp", ""),
                    "beijing_time": beijing_time(record.get("timestamp")),
                    "side": record.get("side", ""),
                    "transaction_hash": record.get("transactionHash", ""),
                    "title": record.get("title", ""),
                    "slug": record.get("slug", ""),
                    "raw_record": json.dumps(record, ensure_ascii=False, separators=(",", ":")),
                }
            )
    temporary.replace(output)


def main() -> int:
    parser = argparse.ArgumentParser(description="Export Polymarket BUY activity with Beijing timestamps.")
    parser.add_argument("--user", default=DEFAULT_USER, help="Polymarket wallet address")
    parser.add_argument("--target", type=int, default=120, help="Desired minimum number of BUY records (default: 120)")
    parser.add_argument("--page-size", type=int, default=500, help="API records per request, 1-500 (default: 500)")
    parser.add_argument("--max-pages", type=int, default=100, help="Safety limit on API pages (default: 100)")
    parser.add_argument("--output", type=Path, default=Path("output/polymarket_buy_trades.csv"), help="CSV output path")
    args = parser.parse_args()
    if args.target < 1 or not 1 <= args.page_size <= 500 or args.max_pages < 1:
        parser.error("target/max-pages must be positive and page-size must be from 1 to 500")

    buy_records: list[dict[str, Any]] = []
    for page_number in range(args.max_pages):
        offset = page_number * args.page_size
        page = get_page(args.user, args.page_size, offset)
        buy_records.extend(item for item in page if str(item.get("side", "")).upper() == "BUY")
        print(f"Page {page_number + 1}: {len(page)} activities; {len(buy_records)} BUY records collected.")
        if len(buy_records) >= args.target or len(page) < args.page_size:
            break

    export_rows(buy_records, args.output)
    print(f"Exported {len(buy_records)} BUY records to {args.output.resolve()}")
    if len(buy_records) < args.target:
        print("The API returned fewer BUY records than requested before its activity list ended.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
