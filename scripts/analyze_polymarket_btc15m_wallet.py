#!/usr/bin/env python3
"""Read-only analysis of all public Polymarket activity for one wallet.

This is an observational tool, not a signal copier or a trading program.  It
downloads only public Data API activity, classifies visible behaviour, and
produces enough raw data to audit every conclusion. BTC 15m is a segment in
the report, not a filter.

Examples:
  python scripts/analyze_polymarket_btc15m_wallet.py 0xYOUR_WALLET
  python scripts/analyze_polymarket_btc15m_wallet.py 0xYOUR_WALLET --days 90

Outputs are local CSV/JSON/Markdown files.  No wallet credentials, private
keys, orders, production database, or production worker are used.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import statistics
import sys
import time
from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Iterable
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


DATA_API = "https://data-api.polymarket.com"
USER_AGENT = "poly-lite-wallet-style-analysis/1.0"
ADDRESS_RE = re.compile(r"^0x[a-fA-F0-9]{40}$")
# Current BTC 15m slugs normally include an epoch start, e.g. btc-updown-15m-...
WINDOW_EPOCH_RE = re.compile(r"(?:btc|bitcoin).*?(?:15m|15-min)[^0-9]*(\d{10})(?:\D|$)", re.I)


def request_json(url: str, attempts: int = 4) -> Any:
    """Fetch public JSON with bounded retry on transient failures only."""
    request = Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(attempts):
        try:
            with urlopen(request, timeout=45) as response:
                return json.load(response)
        except HTTPError as exc:
            retryable = exc.code == 429 or exc.code >= 500
            if not retryable or attempt + 1 == attempts:
                body = exc.read().decode("utf-8", errors="replace") if exc.fp else ""
                raise RuntimeError(f"Data API returned HTTP {exc.code}: {body}") from exc
        except (URLError, TimeoutError, json.JSONDecodeError) as exc:
            if attempt + 1 == attempts:
                raise RuntimeError(f"Data API request failed: {exc}") from exc
        delay = min(15.0, 2.0 ** attempt)
        print(f"Transient API error; retrying in {delay:.0f}s", file=sys.stderr)
        time.sleep(delay)
    raise AssertionError("unreachable")


def api_url(path: str, **params: Any) -> str:
    return f"{DATA_API}{path}?{urlencode({key: value for key, value in params.items() if value is not None})}"


def fetch_activity(wallet: str, start: int | None, end: int | None) -> list[dict[str, Any]]:
    """Fetch v2 activity with its opaque cursor pagination."""
    rows: list[dict[str, Any]] = []
    cursor: str | None = None
    while True:
        payload = request_json(api_url("/v2/activity", user=wallet, limit=500, start=start, end=end, cursor=cursor))
        if isinstance(payload, dict):
            page = payload.get("data", payload.get("activity", []))
        else:
            page = payload
        if not isinstance(page, list):
            raise RuntimeError("Unexpected /v2/activity response; expected an activity list")
        rows.extend(item for item in page if isinstance(item, dict))
        pagination = payload.get("pagination", {}) if isinstance(payload, dict) else {}
        next_cursor = pagination.get("next_cursor") if isinstance(pagination, dict) else None
        if not next_cursor:
            return rows
        cursor = str(next_cursor)


def chunks_by_days(days: int, max_days: int = 30) -> Iterable[tuple[int, int]]:
    now = datetime.now(UTC)
    cursor = now - timedelta(days=days)
    while cursor < now:
        next_cursor = min(cursor + timedelta(days=max_days), now)
        yield int(cursor.timestamp()), int(next_cursor.timestamp())
        cursor = next_cursor


def is_btc_15m(row: dict[str, Any]) -> bool:
    text = " ".join(str(row.get(key, "")) for key in ("title", "slug", "eventSlug", "event_slug", "marketSlug")).lower()
    is_btc = "btc" in text or "bitcoin" in text
    is_15m = any(token in text for token in ("15m", "15 min", "15-min", "15 minute", "15-minute"))
    return is_btc and is_15m


def epoch_window_start(row: dict[str, Any]) -> int | None:
    text = " ".join(str(row.get(key, "")) for key in ("slug", "eventSlug", "event_slug", "marketSlug"))
    matched = WINDOW_EPOCH_RE.search(text)
    return int(matched.group(1)) if matched else None


def as_float(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def field(row: dict[str, Any], camel: str, snake: str) -> Any:
    """Data API v1 used camelCase and v2 uses snake_case."""
    return row.get(snake, row.get(camel))


def normalized_rows(rows: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    normalized = []
    for row in rows:
        timestamp = as_float(row.get("timestamp"))
        if timestamp is None:
            continue
        start = epoch_window_start(row)
        seconds_into_window = int(timestamp) - start if start is not None else None
        normalized.append({
            "timestamp": int(timestamp),
            "timestamp_utc": datetime.fromtimestamp(timestamp, UTC).isoformat(),
            "activity_type": str(row.get("type", "")).upper(),
            "condition_id": field(row, "conditionId", "condition_id") or "",
            "asset": field(row, "asset", "token_id") or "",
            "side": str(row.get("side", "")).upper(),
            "outcome": row.get("outcome", ""),
            "price": as_float(row.get("price")),
            "size": as_float(row.get("size")),
            "usdc_size": as_float(field(row, "usdcSize", "usdc_size")),
            "title": row.get("title", ""),
            "slug": row.get("slug") or field(row, "eventSlug", "event_slug") or row.get("marketSlug") or "",
            "transaction_hash": field(row, "transactionHash", "transaction_hash") or "",
            "window_start_utc": datetime.fromtimestamp(start, UTC).isoformat() if start else "",
            "seconds_into_window": seconds_into_window,
            "minute_bucket": (seconds_into_window // 60) if seconds_into_window is not None else None,
        })
    return sorted(normalized, key=lambda item: (item["timestamp"], str(item["condition_id"]), str(item["asset"])))


def pct(values: list[float], q: float) -> float | None:
    if not values:
        return None
    return round(statistics.quantiles(values, n=100, method="inclusive")[max(0, min(99, int(q * 100) - 1))], 4)


def build_report(wallet: str, activities: list[dict[str, Any]], rows: list[dict[str, Any]]) -> dict[str, Any]:
    trades = [item for item in rows if item["activity_type"] == "TRADE"]
    btc15m = [item for item in trades if is_btc_15m(item)]
    prices = [item["price"] for item in trades if item["price"] is not None]
    notionals = [item["usdc_size"] for item in trades if item["usdc_size"] is not None]
    minute_counts = Counter(str(item["minute_bucket"]) for item in trades if item["minute_bucket"] is not None)
    direction = Counter(f"{item['side']} {item['outcome']}" for item in trades)
    per_market: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in trades:
        per_market[str(item["condition_id"] or item["slug"])].append(item)
    top_markets = sorted(
        (
            {
                "title": next((str(row["title"]) for row in market_rows if row["title"]), "(untitled)"),
                "slug": next((str(row["slug"]) for row in market_rows if row["slug"]), ""),
                "trade_count": len(market_rows),
                "notional_usdc": round(sum(row["usdc_size"] or 0.0 for row in market_rows), 2),
            }
            for market_rows in per_market.values()
        ),
        key=lambda item: (item["notional_usdc"], item["trade_count"]), reverse=True,
    )[:20]
    buy_price_by_minute: dict[str, list[float]] = defaultdict(list)
    for item in trades:
        if item["side"] == "BUY" and item["price"] is not None and item["minute_bucket"] is not None:
            buy_price_by_minute[str(item["minute_bucket"])].append(item["price"])
    patterns = []
    for minute, values in sorted(buy_price_by_minute.items(), key=lambda item: int(item[0])):
        patterns.append({"minute": int(minute), "buy_count": len(values), "median_buy_price": round(statistics.median(values), 4)})
    unknown_window = sum(item["seconds_into_window"] is None for item in trades)
    return {
        "generated_at_utc": datetime.now(UTC).isoformat(),
        "wallet": wallet,
        "scope": "Public Data API v2 activity only; no cancelled/unfilled orders and no causal BTC-price inference.",
        "all_activity_records": len(activities),
        "all_normalized_records": len(rows),
        "activity_types": dict(Counter(item["activity_type"] for item in rows)),
        "trade_records": len(trades),
        "traded_markets": len(per_market),
        "btc_15m_trade_records": len(btc15m),
        "btc_15m_markets": len({item["condition_id"] or item["slug"] for item in btc15m}),
        "records_without_slug_window_time": unknown_window,
        "sides_and_outcomes": dict(direction),
        "top_traded_markets": top_markets,
        "price": {"median": round(statistics.median(prices), 4) if prices else None, "p25": pct(prices, .25), "p75": pct(prices, .75)},
        "notional_usdc": {"total": round(sum(notionals), 2), "median": round(statistics.median(notionals), 2) if notionals else None},
        "trade_minutes": dict(sorted(minute_counts.items(), key=lambda item: int(item[0]))),
        "buy_price_patterns_by_minute": patterns,
        "interpretation": [
            "A concentration in particular minute buckets is a candidate timing rule, not proof of a signal.",
            "Buy-price bands show the probability thresholds the wallet accepts; compare them against your own market-price history before changing a strategy.",
            "Trades only show executions. Resting, cancelled, and rejected orders are not observable from this public wallet feed.",
        ],
    }


def write_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    fields = ["timestamp_utc", "activity_type", "condition_id", "asset", "side", "outcome", "price", "size", "usdc_size", "title", "slug", "window_start_utc", "seconds_into_window", "minute_bucket", "transaction_hash"]
    with path.open("w", newline="", encoding="utf-8") as handle:
        # `timestamp` is intentionally retained in memory for stable sorting,
        # but its human-readable UTC equivalent is what belongs in the CSV.
        writer = csv.DictWriter(handle, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


def write_markdown(path: Path, report: dict[str, Any]) -> None:
    median_notional = report["notional_usdc"]["median"]
    ticket = f"${median_notional:.2f}" if median_notional is not None else "n/a"
    lines = [f"# Public wallet activity — {report['wallet']}", "", f"Generated: {report['generated_at_utc']}", "", "## Observed activity", "", f"- {report['all_normalized_records']} records: {report['activity_types']}.", f"- {report['trade_records']} trades across {report['traded_markets']} markets; {report['btc_15m_trade_records']} are likely BTC 15m trades across {report['btc_15m_markets']} markets.", f"- Accepted-price median: {report['price']['median']}; interquartile range: {report['price']['p25']}–{report['price']['p75']}.", f"- Total observed trade notional: ${report['notional_usdc']['total']:.2f}; median ticket: {ticket}.", "", "## Candidate BTC 15m timing pattern", ""]
    for item in report["buy_price_patterns_by_minute"]:
        lines.append(f"- Minute {item['minute']:02d}: {item['buy_count']} buys, median accepted price {item['median_buy_price']:.4f}.")
    lines.extend(["", "## Largest observed markets", ""])
    for item in report["top_traded_markets"][:10]:
        lines.append(f"- ${item['notional_usdc']:.2f} across {item['trade_count']} trades — {item['title']}")
    lines.extend(["", "## Limits", "", *[f"- {text}" for text in report["interpretation"]], ""])
    path.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("wallet", help="Public Polymarket proxy/deposit wallet address (0x...)")
    parser.add_argument("--days", type=int, default=30, help="History depth (default: 30; fetched in <=30-day windows)")
    parser.add_argument("--output-dir", type=Path, default=Path("output/wallet_analysis"))
    args = parser.parse_args()
    if not ADDRESS_RE.fullmatch(args.wallet):
        parser.error("wallet must be a 0x-prefixed 40-hex-character address")
    if args.days < 1 or args.days > 365:
        parser.error("--days must be between 1 and 365")
    activities: list[dict[str, Any]] = []
    for start, end in chunks_by_days(args.days):
        activities.extend(fetch_activity(args.wallet, start, end))
    # Duplicate boundary rows are possible when API timestamps have second precision.
    unique = {(field(item, "transactionHash", "transaction_hash"), field(item, "asset", "token_id"), item.get("timestamp"), item.get("side")): item for item in activities}
    activities = list(unique.values())
    normalized = normalized_rows(activities)
    report = build_report(args.wallet, activities, normalized)
    output_dir = args.output_dir / args.wallet.lower()
    output_dir.mkdir(parents=True, exist_ok=True)
    write_csv(output_dir / "all_activity.csv", normalized)
    (output_dir / "summary.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    write_markdown(output_dir / "report.md", report)
    print(json.dumps({"output_dir": str(output_dir), "records": len(normalized), "trades": report["trade_records"], "btc_15m_trades": report["btc_15m_trade_records"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
