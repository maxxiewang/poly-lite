#!/usr/bin/env python3
"""Offline signal-proxy study for public Polymarket BTC 5m wallet activity.

The study joins the downloaded public activity CSV to Binance BTCUSDT 1-minute
candles.  It is research only: Binance is a spot-price proxy, not evidence of
the oracle/reference price used by Polymarket market resolution.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import statistics
import time
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError


BINANCE_KLINES = "https://api.binance.com/api/v3/klines"
EPOCH_RE = re.compile(r"btc-updown-5m-(\d{10})")


def fetch_candles(start: int, end: int) -> list[dict[str, float]]:
    query = urlencode({"symbol": "BTCUSDT", "interval": "1m", "startTime": (start - 600) * 1000, "endTime": end * 1000, "limit": 25})
    request = Request(f"{BINANCE_KLINES}?{query}", headers={"User-Agent": "poly-lite-wallet-signal-study/1.0"})
    payload: Any = None
    for attempt in range(5):
        try:
            with urlopen(request, timeout=30) as response:
                payload = json.load(response)
            break
        except (HTTPError, URLError, TimeoutError, ConnectionResetError, json.JSONDecodeError) as exc:
            if attempt == 4:
                raise RuntimeError(f"Binance candle request failed for {start}: {exc}") from exc
            time.sleep(min(10.0, 1.0 * (2 ** attempt)))
    if not isinstance(payload, list):
        raise RuntimeError("Unexpected Binance candle response")
    return [{"open_time": int(row[0]) // 1000, "open": float(row[1]), "close": float(row[4])} for row in payload]


def close_at_or_before(candles: list[dict[str, float]], timestamp: int) -> float | None:
    # A 1m close is knowable only after the entire candle has completed.
    # Using an in-progress candle's eventual close would introduce look-ahead.
    eligible = [item["close"] for item in candles if item["open_time"] + 60 <= timestamp]
    return eligible[-1] if eligible else None


def bps(new: float | None, old: float | None) -> float | None:
    if not new or not old:
        return None
    return (new / old - 1.0) * 10_000


def parse_timestamp(value: str) -> int:
    return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp())


def median(values: list[float]) -> float | None:
    return round(statistics.median(values), 3) if values else None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("activity_csv", type=Path)
    parser.add_argument("--output-dir", type=Path, default=Path("output/wallet_analysis/btc_5m_signal_proxy"))
    args = parser.parse_args()
    with args.activity_csv.open(newline="", encoding="utf-8") as handle:
        activity = list(csv.DictReader(handle))
    grouped: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in activity:
        if "btc-updown-5m-" in row.get("slug", ""):
            grouped[row["condition_id"]].append(row)

    results: list[dict[str, Any]] = []
    for index, rows in enumerate(grouped.values(), start=1):
        trades = sorted((row for row in rows if row["activity_type"] == "TRADE"), key=lambda row: row["timestamp_utc"])
        if not trades:
            continue
        match = EPOCH_RE.search(trades[0]["slug"])
        if not match:
            continue
        start = int(match.group(1))
        end = start + 300
        first = trades[0]
        first_ts = parse_timestamp(first["timestamp_utc"])
        candles = fetch_candles(start, end)
        at_start = close_at_or_before(candles, start)
        at_entry = close_at_or_before(candles, first_ts)
        previous_minute = close_at_or_before(candles, first_ts - 60)
        # The future market-window anchor is not available for a pre-window
        # trade, so never use it in that cohort.
        move_from_start = bps(at_entry, at_start) if first_ts >= start else None
        move_last_minute = bps(at_entry, previous_minute)
        direction = first["outcome"].lower()
        aligned = None
        if move_last_minute is not None and abs(move_last_minute) >= 1:
            aligned = (direction == "up" and move_last_minute > 0) or (direction == "down" and move_last_minute < 0)
        buy = sum(float(row["usdc_size"] or 0) for row in trades)
        redeem = sum(float(row["usdc_size"] or 0) for row in rows if row["activity_type"] == "REDEEM")
        outcomes = sorted({row["outcome"] for row in trades})
        results.append({
            "condition_id": first["condition_id"], "title": first["title"], "window_start_utc": datetime.fromtimestamp(start, UTC).isoformat(),
            "first_entry_utc": first["timestamp_utc"], "first_entry_second": first_ts - start,
            "first_direction": first["outcome"], "outcomes_bought": ",".join(outcomes), "two_sided": len(outcomes) > 1,
            "first_fill_price": float(first["price"]), "buy_usdc": round(buy, 2), "redeem_usdc": round(redeem, 2),
            "net_usdc": round(redeem - buy, 2), "roi_on_cost": round((redeem - buy) / buy, 4) if buy else None,
            "spot_start": at_start, "spot_at_first_entry": at_entry, "spot_move_from_start_bps": round(move_from_start, 3) if move_from_start is not None else None,
            "spot_move_last_minute_bps": round(move_last_minute, 3) if move_last_minute is not None else None, "first_direction_aligned_with_spot_move": aligned,
        })
        if index % 20 == 0:
            print(f"Fetched spot candles for {index}/{len(grouped)} markets")
        time.sleep(0.08)

    def cohort(key: str, value: Any) -> dict[str, Any]:
        items = [row for row in results if row.get(key) == value]
        buy = sum(row["buy_usdc"] for row in items)
        net = sum(row["net_usdc"] for row in items)
        return {"markets": len(items), "buy_usdc": round(buy, 2), "net_usdc": round(net, 2), "roi_on_cost": round(net / buy, 4) if buy else None,
                "positive_markets": sum(row["net_usdc"] > 0 for row in items), "median_first_entry_second": median([row["first_entry_second"] for row in items])}

    output = {
        "generated_at_utc": datetime.now(UTC).isoformat(),
        "method": "First executed buy is joined to completed (non-look-ahead) Binance BTCUSDT 1-minute close prices. Alignment is with the preceding one-minute spot move. This tests a spot-momentum proxy, not the Polymarket oracle or an executable strategy.",
        "markets": len(results),
        "cohorts_first_direction_vs_spot_move": {"aligned": cohort("first_direction_aligned_with_spot_move", True), "contrarian": cohort("first_direction_aligned_with_spot_move", False), "near_flat_or_unknown": cohort("first_direction_aligned_with_spot_move", None)},
        "all_markets": results,
    }
    args.output_dir.mkdir(parents=True, exist_ok=True)
    fields = list(results[0]) if results else []
    with (args.output_dir / "market_signal_proxy.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(results)
    (args.output_dir / "summary.json").write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(output["cohorts_first_direction_vs_spot_move"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
