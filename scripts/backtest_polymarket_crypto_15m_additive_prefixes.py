#!/usr/bin/env python3
"""Compare every prefix of independent late-checkpoint additions.

The base is the one-entry skip-only fallback.  For each prefix of additive
minutes, emit both the mechanically independent result and the result after
removing an identical prior signal (same outcome, timestamp and fixed H).
The latter is the meaningful production comparison: it still allows a later,
distinct re-entry signal within an event, but does not duplicate one crossing
because two monitors saw it at the same instant.
"""

from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path
from typing import Any

import backtest_polymarket_crypto_15m_additive_checkpoints as additive
import backtest_polymarket_crypto_15m_threshold_grid as fixed


SUMMARY_FIELDS = [
    "scope", "asset", "threshold_cents", "base_minutes", "additive_minutes",
    "total_markets", "trade_count", "trades_per_day", "wins", "hit_rate",
    "mean_net_pnl_cents", "total_net_pnl_usd", "net_pnl_usd_per_day", "duplicate_signal_count", "opposite_signal_count",
]
LEDGER_FIELDS = [
    "leg", *fixed.SIGNAL_FIELDS, "fallback_minute", "fallback_threshold_cents",
    "skipped_minutes", "skipped_thresholds", "duplicate_prior_leg",
]


def replay_all_legs(
    event: dict[str, str], histories: dict[tuple[str, str, str], list[tuple[int, float]]],
    base_minutes: list[int], additive_minutes: list[int], threshold_cents: int, max_staleness_seconds: int,
) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    prior_signatures: set[tuple[str, str, str]] = set()
    for leg, row in additive.replay_event(event, histories, base_minutes, additive_minutes,
                                          threshold_cents, max_staleness_seconds):
        signature = (str(row["selected_outcome"]), str(row["signal_time_utc"]), str(row["assumed_entry_price_cents"]))
        entries.append({"leg": leg, **row, "duplicate_prior_leg": str(signature in prior_signatures).lower()})
        prior_signatures.add(signature)
    return entries


def apply_production_direction_policy(rows: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], int, int]:
    """Keep only distinct signals in the event's first claimed direction.

    This mirrors the live coordinator/ledger contract: an exact repeated
    crossing is one order, while a later same-direction re-entry remains
    valid.  Once a direction is claimed, a later opposite crossing is
    auditable but cannot become an order.
    """
    kept: list[dict[str, Any]] = []
    duplicate_count = 0
    opposite_count = 0
    by_condition: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        # Downloaded historical Gamma rows are keyed by event_slug (they do
        # not carry the live conditionId).  Production ledger rows use the
        # condition id, so support both representations without collapsing
        # an entire 60-day sample into one synthetic event.
        event_key = str(row.get("condition_id") or row.get("event_slug") or "")
        by_condition.setdefault(event_key, []).append(row)
    for condition_rows in by_condition.values():
        signatures: set[tuple[str, str, str]] = set()
        locked_outcome: str | None = None
        for row in sorted(condition_rows, key=lambda item: (
            str(item["signal_time_utc"]), str(item["selected_outcome"]), str(item["leg"]),
        )):
            signature = (str(row["selected_outcome"]), str(row["signal_time_utc"]), str(row["assumed_entry_price_cents"]))
            if signature in signatures:
                duplicate_count += 1
                continue
            signatures.add(signature)
            outcome = str(row["selected_outcome"])
            if locked_outcome is not None and outcome != locked_outcome:
                opposite_count += 1
                continue
            locked_outcome = outcome
            kept.append(row)
    return kept, duplicate_count, opposite_count


def summarize_prefixes(
    *, asset: str, rows: list[dict[str, Any]], total_markets: int, base_minutes: list[int],
    additive_minutes: list[int], threshold_cents: int, days: int,
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    base_rows = [row for row in rows if row["leg"] == "base"]
    all_prefixes: list[list[int]] = [[]] + [additive_minutes[:index] for index in range(1, len(additive_minutes) + 1)]
    for prefix in all_prefixes:
        selected_legs = {"base", *(f"additive_{minute}m" for minute in prefix)}
        selected = [row for row in rows if row["leg"] in selected_legs]
        dedup = [row for row in selected if row["duplicate_prior_leg"] != "true"]
        production, production_duplicates, production_opposites = apply_production_direction_policy(selected)
        if not prefix:
            results.append(additive.summarize(
                scope="base_one_entry", asset=asset, rows=base_rows, total_markets=total_markets,
                threshold_cents=threshold_cents, base_minutes=base_minutes, additive_minutes=[], days=days,
            ) | {"duplicate_signal_count": 0})
            continue
        results.append(additive.summarize(
            scope="base_plus_prefix_independent", asset=asset, rows=selected, total_markets=total_markets,
            threshold_cents=threshold_cents, base_minutes=base_minutes, additive_minutes=prefix, days=days,
        ) | {"duplicate_signal_count": sum(row["duplicate_prior_leg"] == "true" for row in selected)})
        results.append(additive.summarize(
            scope="base_plus_prefix_production_same_direction", asset=asset, rows=production, total_markets=total_markets,
            threshold_cents=threshold_cents, base_minutes=base_minutes, additive_minutes=prefix, days=days,
        ) | {"duplicate_signal_count": production_duplicates, "opposite_signal_count": production_opposites})
        results.append(additive.summarize(
            scope="base_plus_prefix_dedup_same_signal", asset=asset, rows=dedup, total_markets=total_markets,
            threshold_cents=threshold_cents, base_minutes=base_minutes, additive_minutes=prefix, days=days,
        ) | {"duplicate_signal_count": sum(row["duplicate_prior_leg"] == "true" for row in selected)})
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("output/crypto/15m/raw"))
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto/15m/additive_prefixes"))
    parser.add_argument("--days", type=int, default=60)
    parser.add_argument("--assets", type=fixed.parse_assets, default=["ETH"])
    parser.add_argument("--base-minutes", type=additive.parse_minutes, default=[10, 11, 12, 13, 14])
    parser.add_argument("--additive-minutes", type=additive.parse_minutes, default=[11, 12, 13, 14])
    parser.add_argument("--threshold-cents", type=int, default=75)
    parser.add_argument("--max-staleness-seconds", type=int, default=60)
    args = parser.parse_args()
    if args.days < 1 or not 1 <= args.threshold_cents <= 99 or args.max_staleness_seconds < 0:
        parser.error("invalid days, threshold, or max staleness")
    events_path, prices_path, metadata_path = fixed.input_paths(args.data_dir, args.days)
    for path in (events_path, prices_path, metadata_path):
        if not path.exists():
            parser.error(f"input file not found: {path}")
    source_metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    assets = set(args.assets)
    events = [event for event in fixed.read_rows(events_path) if event.get("asset") in assets]
    histories = fixed.load_histories(prices_path, assets)
    by_asset: dict[str, list[dict[str, Any]]] = {asset: [] for asset in args.assets}
    ledger: list[dict[str, Any]] = []
    status_counts: Counter[str] = Counter()
    for event in events:
        entries = replay_all_legs(event, histories, args.base_minutes, args.additive_minutes,
                                  args.threshold_cents, args.max_staleness_seconds)
        status_counts["events_with_trade" if entries else "events_without_trade"] += 1
        ledger.extend(entries)
        by_asset[event["asset"]].extend(entries)

    summaries: list[dict[str, Any]] = []
    for asset in [*args.assets, "ALL"]:
        rows = ledger if asset == "ALL" else by_asset[asset]
        total = len(events) if asset == "ALL" else sum(event["asset"] == asset for event in events)
        summaries.extend(summarize_prefixes(asset=asset, rows=rows, total_markets=total,
                                            base_minutes=args.base_minutes, additive_minutes=args.additive_minutes,
                                            threshold_cents=args.threshold_cents, days=args.days))

    label = f"assets{'-'.join(args.assets).lower()}_h{args.threshold_cents}_base{'-'.join(map(str, args.base_minutes))}_prefix{'-'.join(map(str, args.additive_minutes))}_last_{args.days}_days"
    ledger_path = args.output_dir / f"polymarket_crypto_15m_additive_prefixes_ledger_{label}.csv"
    summary_path = args.output_dir / f"polymarket_crypto_15m_additive_prefixes_summary_{label}.csv"
    metadata_output_path = args.output_dir / f"polymarket_crypto_15m_additive_prefixes_metadata_{label}.json"
    fixed.write_csv(ledger_path, LEDGER_FIELDS, ledger)
    fixed.write_csv(summary_path, SUMMARY_FIELDS, summaries)
    metadata_output_path.parent.mkdir(parents=True, exist_ok=True)
    metadata_output_path.write_text(json.dumps({
        "study": "15-minute additive checkpoint prefix comparison", "input_window": source_metadata.get("window"),
        "assets": args.assets, "threshold_cents": args.threshold_cents, "base_minutes": args.base_minutes,
        "additive_prefix_order": args.additive_minutes,
        "dedup_rule": "Remove only a later leg with the same outcome, signal timestamp and fixed H as a prior leg.",
        "production_direction_rule": "After exact-signal de-duplication, retain only the first claimed outcome per event; later opposite-direction signals are suppressed while later same-direction signals are retained.",
        "fee_model": "0.07 * p * (1-p) USDC/share at fixed H when Gamma marks fees enabled.",
        "max_staleness_seconds": args.max_staleness_seconds, "events_loaded": len(events),
        "status_counts": status_counts, "duplicate_prior_leg_trades": sum(row["duplicate_prior_leg"] == "true" for row in ledger),
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"ledger_output": str(ledger_path.resolve()), "summary_output": str(summary_path.resolve()),
                      "metadata_output": str(metadata_output_path.resolve()), "events_loaded": len(events)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
