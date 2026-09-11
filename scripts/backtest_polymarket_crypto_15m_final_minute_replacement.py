#!/usr/bin/env python3
"""Compare the 15m additive baseline with a final-minute touch replacement.

Baseline: independent 10/11/12/13/14-minute checkpoint monitors at the
asset's existing threshold (BTC 65c, ETH 75c). Candidate: keep 10--13
unchanged, replace the 14-minute checkpoint with a 14:00--15:00 continuous
touch monitor at a candidate threshold. All legs may trade in one market;
only the same outcome, timestamp, and threshold is deduplicated, matching the
worker's durable crossing identity.
"""

from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import backtest_polymarket_crypto_15m_final_minute_touch as final_touch
import backtest_polymarket_crypto_15m_threshold_grid as fixed


ASSET_BASE_THRESHOLDS = {"BTC": 65, "ETH": 75}
SUMMARY_FIELDS = [
    "strategy", "asset", "base_threshold_cents", "final_touch_threshold_cents",
    "total_markets", "trade_count", "trades_per_day", "wins", "hit_rate",
    "mean_net_pnl_cents", "total_net_pnl_usd", "net_pnl_usd_per_day",
    "final_touch_trade_count", "final_touch_net_pnl_usd",
    "delta_trade_count_vs_baseline", "delta_total_net_pnl_usd_vs_baseline",
    "delta_net_pnl_usd_per_day_vs_baseline",
]
LEDGER_FIELDS = [
    "strategy", "leg", "duplicate_suppressed", *fixed.SIGNAL_FIELDS,
    "window_end_minute", "entry_mode", "initial_price_cents", "previous_price_cents",
]


def checkpoint_row(
    event: dict[str, str], histories: dict[tuple[str, str, str], list[tuple[int, float]]],
    minute: int, threshold_cents: int, max_staleness_seconds: int,
) -> dict[str, Any]:
    """One independent production-style checkpoint monitor."""
    row = fixed.base_row(event, minute, threshold_cents)
    if event.get("status") != "ready" or not event.get("winning_outcome"):
        row["status"] = "invalid_event"
        return row
    try:
        start = int(datetime.fromisoformat(event["window_start_utc"]).timestamp())
    except (KeyError, ValueError):
        row["status"] = "invalid_event"
        return row
    cutoff, end = start + minute * 60, start + 15 * 60
    threshold = threshold_cents / 100
    current: dict[str, tuple[int, float]] = {}
    points_by_outcome: dict[str, list[tuple[int, float]]] = {}
    for outcome, token_field in (("Up", "up_token_id"), ("Down", "down_token_id")):
        points = histories.get((event["asset"], event["event_slug"], event.get(token_field, "")), [])
        point = fixed.latest_point(points, cutoff, max_staleness_seconds)
        if point is None:
            row["status"] = "missing_fresh_price"
            return row
        current[outcome] = point
        points_by_outcome[outcome] = points
    if max(price for _, price in current.values()) >= threshold:
        row["status"] = "skip_at_or_above_threshold"
        return row

    updates: dict[int, list[tuple[str, float]]] = defaultdict(list)
    for outcome, points in points_by_outcome.items():
        for timestamp, price in points:
            if cutoff < timestamp < end:
                updates[timestamp].append((outcome, price))
    for timestamp in sorted(updates):
        candidates: list[tuple[str, float]] = []
        for outcome, price in updates[timestamp]:
            previous_price = current[outcome][1]
            if previous_price < threshold <= price:
                candidates.append((outcome, price))
            current[outcome] = (timestamp, price)
        if any(timestamp - point[0] > max_staleness_seconds for point in current.values()):
            continue
        if candidates:
            outcome, observed_price = sorted(candidates, key=lambda item: item[0])[0]
            won = outcome == event["winning_outcome"]
            fee = fixed.fee_cents(threshold, fixed.truthy(event.get("fees_enabled")))
            gross = (float(won) - threshold) * 100
            row.update({
                "status": "signal",
                "signal_elapsed_minutes": round((timestamp - start) / 60, 4),
                "signal_time_utc": datetime.fromtimestamp(timestamp, timezone.utc).isoformat(),
                "selected_outcome": outcome,
                "observed_trigger_price_cents": round(observed_price * 100, 4),
                "won": str(won).lower(),
                "estimated_taker_fee_cents": round(fee, 4),
                "gross_pnl_cents": round(gross, 4),
                "net_pnl_cents": round(gross - fee, 4),
            })
            return row
    row["status"] = "never_reached_threshold"
    return row


def deduplicate(entries: list[tuple[str, dict[str, Any]]]) -> list[dict[str, Any]]:
    """Keep the earliest configured monitor for one identical durable crossing."""
    seen: set[tuple[str, str, int]] = set()
    result: list[dict[str, Any]] = []
    for leg, row in entries:
        if row.get("status") != "signal":
            continue
        signature = (str(row["selected_outcome"]), str(row["signal_time_utc"]), int(row["threshold_cents"]))
        output = {"leg": leg, "duplicate_suppressed": str(signature in seen).lower(), **row}
        if signature not in seen:
            seen.add(signature)
            result.append(output)
        else:
            result.append(output)
    return result


def selected_entries(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [entry for entry in entries if entry["duplicate_suppressed"] == "false"]


def metrics(entries: list[dict[str, Any]], total_markets: int, days: int) -> dict[str, Any]:
    count = len(entries)
    wins = sum(entry["won"] == "true" for entry in entries)
    net_cents = sum(float(entry["net_pnl_cents"]) for entry in entries)
    return {
        "total_markets": total_markets, "trade_count": count,
        "trades_per_day": round(count / days, 4), "wins": wins,
        "hit_rate": round(wins / count, 6) if count else "",
        "mean_net_pnl_cents": round(net_cents / count, 4) if count else "",
        "total_net_pnl_usd": round(net_cents / 100, 4),
        "net_pnl_usd_per_day": round(net_cents / (100 * days), 4),
    }


def strategy_entries(
    event: dict[str, str], histories: dict[tuple[str, str, str], list[tuple[int, float]]],
    base_threshold: int, final_threshold: int | None, max_staleness_seconds: int,
) -> list[dict[str, Any]]:
    rows = [(f"checkpoint_{minute}m", checkpoint_row(
        event, histories, minute, base_threshold, max_staleness_seconds,
    )) for minute in range(10, 15 if final_threshold is None else 14)]
    if final_threshold is not None:
        rows.append(("final_touch_14_15m", final_touch.replay_event(
            event, histories, 14, 15, final_threshold, max_staleness_seconds,
        )))
    return deduplicate(rows)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("output/crypto/15m/raw"))
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto/15m/final_minute_replacement"))
    parser.add_argument("--days", type=int, default=60)
    parser.add_argument("--assets", type=fixed.parse_assets, default=["BTC", "ETH"])
    parser.add_argument("--final-threshold-cents", default="60,65,75,80,85")
    parser.add_argument("--max-staleness-seconds", type=int, default=90)
    args = parser.parse_args()
    if args.days < 1 or args.max_staleness_seconds < 0:
        parser.error("--days must be positive and --max-staleness-seconds cannot be negative")
    thresholds = fixed.parse_int_grid(args.final_threshold_cents, name="--final-threshold-cents", lower=1, upper=99)
    events_path, prices_path, metadata_path = fixed.input_paths(args.data_dir, args.days)
    for path in (events_path, prices_path, metadata_path):
        if not path.exists():
            parser.error(f"input file not found: {path}")
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    assets = set(args.assets)
    events = [event for event in fixed.read_rows(events_path) if event.get("asset") in assets]
    histories = fixed.load_histories(prices_path, assets)

    ledger: list[dict[str, Any]] = []
    grouped: dict[tuple[str, str, int | None], list[dict[str, Any]]] = defaultdict(list)
    total_by_asset = Counter(event["asset"] for event in events)
    for event in events:
        asset = event["asset"]
        base_threshold = ASSET_BASE_THRESHOLDS[asset]
        baseline = strategy_entries(event, histories, base_threshold, None, args.max_staleness_seconds)
        grouped[(asset, "baseline", None)].extend(selected_entries(baseline))
        ledger.extend({"strategy": "baseline_10_14_checkpoints", **entry} for entry in baseline)
        for final_threshold in thresholds:
            candidate = strategy_entries(event, histories, base_threshold, final_threshold, args.max_staleness_seconds)
            grouped[(asset, "candidate", final_threshold)].extend(selected_entries(candidate))
            ledger.extend({"strategy": f"replace_14m_with_final_touch_{final_threshold}c", **entry} for entry in candidate)

    summary: list[dict[str, Any]] = []
    for asset in args.assets:
        base_threshold = ASSET_BASE_THRESHOLDS[asset]
        baseline_entries = grouped[(asset, "baseline", None)]
        baseline_metrics = metrics(baseline_entries, total_by_asset[asset], args.days)
        summary.append({
            "strategy": "baseline_10_14_checkpoints", "asset": asset,
            "base_threshold_cents": base_threshold, "final_touch_threshold_cents": "",
            **baseline_metrics, "final_touch_trade_count": "", "final_touch_net_pnl_usd": "",
            "delta_trade_count_vs_baseline": 0, "delta_total_net_pnl_usd_vs_baseline": 0,
            "delta_net_pnl_usd_per_day_vs_baseline": 0,
        })
        for final_threshold in thresholds:
            candidate_entries = grouped[(asset, "candidate", final_threshold)]
            candidate_metrics = metrics(candidate_entries, total_by_asset[asset], args.days)
            final_entries = [entry for entry in candidate_entries if entry["leg"] == "final_touch_14_15m"]
            final_metrics = metrics(final_entries, total_by_asset[asset], args.days)
            summary.append({
                "strategy": "replace_14m_with_final_touch", "asset": asset,
                "base_threshold_cents": base_threshold, "final_touch_threshold_cents": final_threshold,
                **candidate_metrics,
                "final_touch_trade_count": final_metrics["trade_count"],
                "final_touch_net_pnl_usd": final_metrics["total_net_pnl_usd"],
                "delta_trade_count_vs_baseline": candidate_metrics["trade_count"] - baseline_metrics["trade_count"],
                "delta_total_net_pnl_usd_vs_baseline": round(candidate_metrics["total_net_pnl_usd"] - baseline_metrics["total_net_pnl_usd"], 4),
                "delta_net_pnl_usd_per_day_vs_baseline": round(candidate_metrics["net_pnl_usd_per_day"] - baseline_metrics["net_pnl_usd_per_day"], 4),
            })

    label = f"assets{'-'.join(args.assets).lower()}_final{'-'.join(map(str, thresholds))}_last_{args.days}_days"
    args.output_dir.mkdir(parents=True, exist_ok=True)
    ledger_path = args.output_dir / f"polymarket_crypto_15m_final_minute_replacement_ledger_{label}.csv"
    summary_path = args.output_dir / f"polymarket_crypto_15m_final_minute_replacement_summary_{label}.csv"
    metadata_output_path = args.output_dir / f"polymarket_crypto_15m_final_minute_replacement_metadata_{label}.json"
    fixed.write_csv(ledger_path, LEDGER_FIELDS, ledger)
    fixed.write_csv(summary_path, SUMMARY_FIELDS, summary)
    metadata_output_path.write_text(json.dumps({
        "study": "15m additive final-minute replacement comparison",
        "input_window": metadata.get("window"), "assets": args.assets,
        "baseline": {"BTC": "10/11/12/13/14m independent 65c", "ETH": "10/11/12/13/14m independent 75c"},
        "candidate": "Keep 10/11/12/13m base threshold checkpoints; replace only 14m with a 14:00--15:00 continuous touch at each candidate threshold.",
        "deduplication": "Same outcome + observed timestamp + threshold is one durable crossing. Different thresholds and directions remain independent orders.",
        "assumed_entry": "One share fills at configured threshold; no slippage, failure, or order-book depth model.",
        "fee_model": "0.07 * p * (1-p) USDC/share at fixed entry H when Gamma marks fees enabled.",
        "historical_data_limit": "One-minute quote-history observations; not executable bid/ask or fill reconstruction.",
        "events_loaded": len(events), "histories_loaded": len(histories),
        "final_touch_threshold_cents": thresholds, "max_staleness_seconds": args.max_staleness_seconds,
        "ledger_rows": len(ledger), "duplicate_rows": sum(row["duplicate_suppressed"] == "true" for row in ledger),
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "summary_output": str(summary_path.resolve()), "ledger_output": str(ledger_path.resolve()),
        "metadata_output": str(metadata_output_path.resolve()), "events_loaded": len(events),
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
