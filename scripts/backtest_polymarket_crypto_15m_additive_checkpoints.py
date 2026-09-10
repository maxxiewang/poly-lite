#!/usr/bin/env python3
"""Replay an original one-entry fallback policy plus additive late checkpoints.

The base leg is the existing skip-only 10m→14m policy: it creates at most one
trade per 15-minute event.  Each additive checkpoint then independently
replays the same fixed-H rule for its minute even when the base leg, or an
earlier additive leg, already traded.  This intentionally permits multiple
orders for one event and makes the incremental 13m/14m P&L explicit.
"""

from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path
from typing import Any

import backtest_polymarket_crypto_15m_skip_fallback as fallback
import backtest_polymarket_crypto_15m_threshold_grid as fixed


SUMMARY_FIELDS = [
    "scope", "asset", "threshold_cents", "base_minutes", "additive_minutes",
    "total_markets", "trade_count", "trades_per_day", "wins", "hit_rate",
    "mean_net_pnl_cents", "total_net_pnl_usd", "net_pnl_usd_per_day",
]
LEDGER_FIELDS = [
    "leg", *fixed.SIGNAL_FIELDS, "fallback_minute", "fallback_threshold_cents",
    "skipped_minutes", "skipped_thresholds", "duplicate_prior_leg",
]


def parse_minutes(value: str) -> list[int]:
    return fixed.parse_int_grid(value, name="--additive-minutes", lower=1, upper=14)


def signal_or_none(row: dict[str, Any]) -> dict[str, Any] | None:
    return row if row.get("status") == "signal" else None


def summarize(*, scope: str, asset: str, rows: list[dict[str, Any]], total_markets: int,
              threshold_cents: int, base_minutes: list[int], additive_minutes: list[int], days: int) -> dict[str, Any]:
    count = len(rows)
    wins = sum(row["won"] == "true" for row in rows)
    net_cents = sum(float(row["net_pnl_cents"]) for row in rows)
    return {
        "scope": scope, "asset": asset, "threshold_cents": threshold_cents,
        "base_minutes": ",".join(map(str, base_minutes)),
        "additive_minutes": ",".join(map(str, additive_minutes)),
        "total_markets": total_markets, "trade_count": count,
        "trades_per_day": round(count / days, 4), "wins": wins,
        "hit_rate": round(wins / count, 6) if count else "",
        "mean_net_pnl_cents": round(net_cents / count, 4) if count else "",
        "total_net_pnl_usd": round(net_cents / 100, 4),
        "net_pnl_usd_per_day": round(net_cents / (100 * days), 4),
    }


def replay_event(event: dict[str, str], histories: dict[tuple[str, str, str], list[tuple[int, float]]],
                 base_minutes: list[int], additive_minutes: list[int], threshold_cents: int,
                 max_staleness_seconds: int) -> list[tuple[str, dict[str, Any]]]:
    base = fallback.replay_skip_fallback(
        event, histories, base_minutes, threshold_cents, max_staleness_seconds,
    )
    rows: list[tuple[str, dict[str, Any]]] = []
    if signal_or_none(base):
        rows.append(("base", base))
    for minute in additive_minutes:
        row = fixed.process_strategy(event, histories, minute, threshold_cents, max_staleness_seconds)
        if signal_or_none(row):
            rows.append((f"additive_{minute}m", row))
    return rows


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("output/crypto/15m/raw"))
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto/15m/additive_checkpoints"))
    parser.add_argument("--days", type=int, default=60)
    parser.add_argument("--assets", type=fixed.parse_assets, default=["BTC"])
    parser.add_argument("--base-minutes", type=parse_minutes, default=[10, 11, 12, 13, 14])
    parser.add_argument("--additive-minutes", type=parse_minutes, default=[13, 14])
    parser.add_argument("--threshold-cents", type=int, default=65)
    parser.add_argument("--max-staleness-seconds", type=int, default=90)
    args = parser.parse_args()
    if args.days < 1 or not 1 <= args.threshold_cents <= 99 or args.max_staleness_seconds < 0:
        parser.error("invalid --days, --threshold-cents, or --max-staleness-seconds")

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
        legs = replay_event(event, histories, args.base_minutes, args.additive_minutes,
                            args.threshold_cents, args.max_staleness_seconds)
        status_counts["events_with_trade" if legs else "events_without_trade"] += 1
        prior_signatures: set[tuple[str, str, str]] = set()
        for leg, row in legs:
            signature = (str(row["selected_outcome"]), str(row["signal_time_utc"]), str(row["assumed_entry_price_cents"]))
            entry = {"leg": leg, **row, "duplicate_prior_leg": str(signature in prior_signatures).lower()}
            ledger.append(entry)
            by_asset[event["asset"]].append(entry)
            prior_signatures.add(signature)

    summaries: list[dict[str, Any]] = []
    for asset in [*args.assets, "ALL"]:
        rows = ledger if asset == "ALL" else by_asset[asset]
        total = len(events) if asset == "ALL" else sum(event["asset"] == asset for event in events)
        base_rows = [row for row in rows if row["leg"] == "base"]
        plus_13 = [row for row in rows if row["leg"] in {"base", "additive_13m"}]
        plus_all = rows
        plus_13_dedup = [row for row in plus_13 if row["duplicate_prior_leg"] != "true"]
        plus_all_dedup = [row for row in plus_all if row["duplicate_prior_leg"] != "true"]
        summaries.extend([
            summarize(scope="base_one_entry", asset=asset, rows=base_rows, total_markets=total,
                      threshold_cents=args.threshold_cents, base_minutes=args.base_minutes,
                      additive_minutes=[], days=args.days),
            summarize(scope="base_plus_13m_independent", asset=asset, rows=plus_13, total_markets=total,
                      threshold_cents=args.threshold_cents, base_minutes=args.base_minutes,
                      additive_minutes=[13], days=args.days),
            summarize(scope="base_plus_13m_14m_independent", asset=asset, rows=plus_all, total_markets=total,
                      threshold_cents=args.threshold_cents, base_minutes=args.base_minutes,
                      additive_minutes=args.additive_minutes, days=args.days),
            summarize(scope="base_plus_13m_dedup_same_signal", asset=asset, rows=plus_13_dedup, total_markets=total,
                      threshold_cents=args.threshold_cents, base_minutes=args.base_minutes,
                      additive_minutes=[13], days=args.days),
            summarize(scope="base_plus_13m_14m_dedup_same_signal", asset=asset, rows=plus_all_dedup, total_markets=total,
                      threshold_cents=args.threshold_cents, base_minutes=args.base_minutes,
                      additive_minutes=args.additive_minutes, days=args.days),
        ])
        for leg in ["base", *(f"additive_{minute}m" for minute in args.additive_minutes)]:
            summaries.append(summarize(scope="leg", asset=asset, rows=[row for row in rows if row["leg"] == leg], total_markets=total,
                                       threshold_cents=args.threshold_cents, base_minutes=args.base_minutes,
                                       additive_minutes=args.additive_minutes, days=args.days) | {"leg": leg})
            if leg != "base":
                summaries.append(summarize(scope="leg_dedup_same_signal", asset=asset,
                                           rows=[row for row in rows if row["leg"] == leg and row["duplicate_prior_leg"] != "true"], total_markets=total,
                                           threshold_cents=args.threshold_cents, base_minutes=args.base_minutes,
                                           additive_minutes=args.additive_minutes, days=args.days) | {"leg": leg})

    label = f"assets{'-'.join(args.assets).lower()}_h{args.threshold_cents}_base{'-'.join(map(str, args.base_minutes))}_add{'-'.join(map(str, args.additive_minutes))}_last_{args.days}_days"
    args.output_dir.mkdir(parents=True, exist_ok=True)
    ledger_path = args.output_dir / f"polymarket_crypto_15m_additive_ledger_{label}.csv"
    summary_path = args.output_dir / f"polymarket_crypto_15m_additive_summary_{label}.csv"
    metadata_output_path = args.output_dir / f"polymarket_crypto_15m_additive_metadata_{label}.json"
    fixed.write_csv(ledger_path, LEDGER_FIELDS, ledger)
    fixed.write_csv(summary_path, [*SUMMARY_FIELDS, "leg"], summaries)
    metadata_output_path.write_text(json.dumps({
        "study": "15-minute additive late-checkpoint replay", "input_window": source_metadata.get("window"),
        "assets": args.assets, "threshold_cents": args.threshold_cents,
        "base_policy": "Existing one-entry skip-only fallback across base_minutes.",
        "additive_policy": "Each additive minute independently runs the identical gate and first-to-H entry rule even after another leg has traded. This can intentionally produce duplicate same-time orders.",
        "assumed_entry": "A qualifying leg fills at H; one-minute historical price proxy, not executable fill reconstruction.",
        "fee_model": "0.07 * p * (1-p) USDC/share at fixed H when Gamma marks fees enabled.",
        "max_staleness_seconds": args.max_staleness_seconds, "events_loaded": len(events),
        "status_counts": status_counts, "duplicate_prior_leg_trades": sum(row["duplicate_prior_leg"] == "true" for row in ledger),
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"ledger_output": str(ledger_path.resolve()), "summary_output": str(summary_path.resolve()),
                      "metadata_output": str(metadata_output_path.resolve()), "events_loaded": len(events), "trades": len(ledger)}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
