#!/usr/bin/env python3
"""Replay BTC/ETH 15-minute one-entry threshold policies with a stop-loss exit.

The entry leg is the existing skip-only 10m->14m fallback policy.  After its
single threshold-priced entry, the selected outcome is monitored.  On the
first *later* one-minute observation at or below S, it exits with no re-entry.
The fill can be modeled at S (optimistic) or that first observed price
(conservative one-minute proxy).  Otherwise the position is held through
settlement.  Both entry and stop exits include the same fee model.

This remains a price-history proxy.  The source has no executable CLOB bid
history, so an observed quote below S can neither prove an executable sale at
S nor reconstruct the actual FAK fill.
"""

from __future__ import annotations

import argparse
import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import backtest_polymarket_crypto_15m_skip_fallback as fallback
import backtest_polymarket_crypto_15m_threshold_grid as fixed


SUMMARY_FIELDS = [
    "scope", "asset", "stop_cents", "stop_fill_mode", "threshold_cents", "takeover_minutes", "takeover_minute",
    "total_markets", "trade_count", "trades_per_day", "settlement_wins", "settlement_hit_rate",
    "stopped_out_count", "stop_rate", "stopped_would_have_won", "stopped_would_have_lost",
    "realized_profitable_trades", "realized_profit_rate", "mean_entry_fee_cents", "mean_exit_fee_cents",
    "mean_net_pnl_cents", "total_net_pnl_usd", "net_pnl_usd_per_day", "delta_total_net_pnl_usd_vs_no_stop",
]
LEDGER_FIELDS = [
    "asset", "event_slug", "event_title", "window_start_utc", "window_end_utc", "status",
    "fallback_minute", "fallback_threshold_cents", "skipped_minutes", "skipped_thresholds",
    "selected_outcome", "signal_time_utc", "signal_elapsed_minutes", "observed_trigger_price_cents",
    "assumed_entry_price_cents", "winning_outcome", "settlement_won", "fees_enabled",
    "stop_cents", "stop_fill_mode", "exit_status", "exit_time_utc", "observed_exit_price_cents", "assumed_exit_price_cents",
    "entry_fee_cents", "exit_fee_cents", "total_fee_cents", "gross_pnl_cents", "net_pnl_cents",
    "post_entry_observations", "stopped_would_have_won",
]


def parse_stop_cents(value: str) -> list[int]:
    return fixed.parse_int_grid(value, name="--stop-cents", lower=1, upper=98)


def outcome_token(event: dict[str, str], outcome: str) -> str:
    return str(event["up_token_id"] if outcome == "Up" else event["down_token_id"])


def replay_stop_loss(
    event: dict[str, str], histories: dict[tuple[str, str, str], list[tuple[int, float]]],
    takeover_minutes: list[int], thresholds: list[int], max_staleness_seconds: int,
    stop_cents: int | None, stop_fill_mode: str,
) -> dict[str, Any]:
    """Run one one-entry policy, with an optional first-touch stop exit."""
    row = fallback.replay_skip_fallback(
        event, histories, takeover_minutes, thresholds, max_staleness_seconds,
    )
    if row.get("status") != "signal":
        return row

    entry_price = float(row["assumed_entry_price_cents"]) / 100
    entry_fee = fixed.fee_cents(entry_price, fixed.truthy(event.get("fees_enabled")))
    row.update({
        "settlement_won": row["won"],
        "stop_cents": "none" if stop_cents is None else stop_cents, "stop_fill_mode": stop_fill_mode,
        "exit_status": "settled",
        "exit_time_utc": event["window_end_utc"],
        "observed_exit_price_cents": "",
        "assumed_exit_price_cents": "",
        "entry_fee_cents": round(entry_fee, 4),
        "exit_fee_cents": 0.0,
        "total_fee_cents": round(entry_fee, 4),
        "post_entry_observations": 0,
        "stopped_would_have_won": "",
    })
    if stop_cents is None:
        return row

    signal_time = int(datetime.fromisoformat(str(row["signal_time_utc"])).timestamp())
    stop_price = stop_cents / 100
    points = histories.get((event["asset"], event["event_slug"], outcome_token(event, str(row["selected_outcome"]))), [])
    later_points = [(timestamp, price) for timestamp, price in points if timestamp > signal_time]
    row["post_entry_observations"] = len(later_points)
    for timestamp, observed_price in later_points:
        if observed_price > stop_price:
            continue
        assumed_exit_price = stop_price if stop_fill_mode == "stop" else observed_price
        exit_fee = fixed.fee_cents(assumed_exit_price, fixed.truthy(event.get("fees_enabled")))
        row.update({
            "exit_status": "stopped_out",
            "exit_time_utc": datetime.fromtimestamp(timestamp, timezone.utc).isoformat(),
            "observed_exit_price_cents": round(observed_price * 100, 4),
            "assumed_exit_price_cents": round(assumed_exit_price * 100, 4),
            "exit_fee_cents": round(exit_fee, 4),
            "total_fee_cents": round(entry_fee + exit_fee, 4),
            "gross_pnl_cents": round((assumed_exit_price - entry_price) * 100, 4),
            "net_pnl_cents": round((assumed_exit_price - entry_price) * 100 - entry_fee - exit_fee, 4),
            "stopped_would_have_won": row["settlement_won"],
        })
        return row
    return row


def summarize(
    *, scope: str, asset: str, rows: list[dict[str, Any]], total_markets: int, stop_cents: int | None,
    thresholds: list[int], takeover_minutes: list[int], days: int, baseline_total_cents: float, stop_fill_mode: str,
    takeover_minute: int | str = "",
) -> dict[str, Any]:
    trades = [row for row in rows if row.get("status") == "signal"]
    count = len(trades)
    settlement_wins = sum(row["settlement_won"] == "true" for row in trades)
    stopped = [row for row in trades if row.get("exit_status") == "stopped_out"]
    stopped_would_have_won = sum(row["stopped_would_have_won"] == "true" for row in stopped)
    net_total_cents = sum(float(row["net_pnl_cents"]) for row in trades)
    return {
        "scope": scope, "asset": asset, "stop_cents": "none" if stop_cents is None else stop_cents, "stop_fill_mode": stop_fill_mode,
        "threshold_cents": ",".join(map(str, thresholds)), "takeover_minutes": ",".join(map(str, takeover_minutes)),
        "takeover_minute": takeover_minute, "total_markets": total_markets, "trade_count": count,
        "trades_per_day": round(count / days, 4), "settlement_wins": settlement_wins,
        "settlement_hit_rate": round(settlement_wins / count, 6) if count else "",
        "stopped_out_count": len(stopped), "stop_rate": round(len(stopped) / count, 6) if count else "",
        "stopped_would_have_won": stopped_would_have_won,
        "stopped_would_have_lost": len(stopped) - stopped_would_have_won,
        "realized_profitable_trades": sum(float(row["net_pnl_cents"]) > 0 for row in trades),
        "realized_profit_rate": round(sum(float(row["net_pnl_cents"]) > 0 for row in trades) / count, 6) if count else "",
        "mean_entry_fee_cents": round(sum(float(row["entry_fee_cents"]) for row in trades) / count, 4) if count else "",
        "mean_exit_fee_cents": round(sum(float(row["exit_fee_cents"]) for row in trades) / count, 4) if count else "",
        "mean_net_pnl_cents": round(net_total_cents / count, 4) if count else "",
        "total_net_pnl_usd": round(net_total_cents / 100, 4),
        "net_pnl_usd_per_day": round(net_total_cents / (100 * days), 4),
        "delta_total_net_pnl_usd_vs_no_stop": round((net_total_cents - baseline_total_cents) / 100, 4),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("output/crypto/15m/raw"))
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto/15m/stop_loss"))
    parser.add_argument("--days", type=int, default=60)
    parser.add_argument("--assets", type=fixed.parse_assets, default=["BTC"])
    parser.add_argument("--takeover-minutes", type=fallback.parse_minutes, default=[10, 11, 12, 13, 14])
    parser.add_argument("--threshold-path", type=fallback.parse_threshold_path, default=[65, 65, 65, 65, 65])
    parser.add_argument("--stop-cents", type=parse_stop_cents, default=[60, 55, 50, 45, 40])
    parser.add_argument("--stop-fill-mode", choices=["stop", "observed"], default="stop",
                        help="fill at S or the first observed price at/below S")
    parser.add_argument("--max-staleness-seconds", type=int, default=60)
    args = parser.parse_args()
    if args.days < 1 or len(args.threshold_path) != len(args.takeover_minutes) or args.max_staleness_seconds < 0:
        parser.error("invalid days, threshold path, or max staleness")
    if any(stop >= min(args.threshold_path) for stop in args.stop_cents):
        parser.error("each stop must be strictly below every entry threshold")

    events_path, prices_path, metadata_path = fixed.input_paths(args.data_dir, args.days)
    for path in (events_path, prices_path, metadata_path):
        if not path.exists():
            parser.error(f"input file not found: {path}")
    source_metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    assets = set(args.assets)
    events = [event for event in fixed.read_rows(events_path) if event.get("asset") in assets]
    histories = fixed.load_histories(prices_path, assets)

    all_rows: dict[int | None, list[dict[str, Any]]] = {}
    for stop in [None, *args.stop_cents]:
        all_rows[stop] = [{
            "asset": event.get("asset", ""), "event_slug": event.get("event_slug", ""),
            "event_title": event.get("event_title", ""), "window_start_utc": event.get("window_start_utc", ""),
            "window_end_utc": event.get("window_end_utc", ""), "winning_outcome": event.get("winning_outcome", ""),
            "fees_enabled": event.get("fees_enabled", ""), "stop_cents": "none" if stop is None else stop,
            "stop_fill_mode": args.stop_fill_mode,
            **replay_stop_loss(event, histories, args.takeover_minutes, args.threshold_path,
                                args.max_staleness_seconds, stop, args.stop_fill_mode),
        } for event in events]

    summaries: list[dict[str, Any]] = []
    ledger: list[dict[str, Any]] = []
    for asset in [*args.assets, "ALL"]:
        for stop, rows in all_rows.items():
            subset = rows if asset == "ALL" else [row for row in rows if row.get("asset") == asset]
            baseline = sum(float(row["net_pnl_cents"]) for row in (all_rows[None] if asset == "ALL" else [row for row in all_rows[None] if row.get("asset") == asset]) if row.get("status") == "signal")
            total = len(events) if asset == "ALL" else sum(event.get("asset") == asset for event in events)
            summaries.append(summarize(scope="policy", asset=asset, rows=subset, total_markets=total, stop_cents=stop,
                                       thresholds=args.threshold_path, takeover_minutes=args.takeover_minutes, days=args.days,
                                       baseline_total_cents=baseline, stop_fill_mode=args.stop_fill_mode))
            for minute in args.takeover_minutes:
                branch = [row for row in subset if row.get("fallback_minute") == minute]
                baseline_branch = sum(float(row["net_pnl_cents"]) for row in (all_rows[None] if asset == "ALL" else [row for row in all_rows[None] if row.get("asset") == asset]) if row.get("fallback_minute") == minute and row.get("status") == "signal")
                summaries.append(summarize(scope="branch", asset=asset, rows=branch, total_markets=len(branch), stop_cents=stop,
                                           thresholds=args.threshold_path, takeover_minutes=args.takeover_minutes, days=args.days,
                                           baseline_total_cents=baseline_branch, stop_fill_mode=args.stop_fill_mode, takeover_minute=minute))
        if asset != "ALL":
            for stop, rows in all_rows.items():
                for row in rows:
                    if row.get("asset") == asset:
                        ledger.append(row)

    label = f"assets{'-'.join(args.assets).lower()}_h{'-'.join(map(str, args.threshold_path))}_m{'-'.join(map(str, args.takeover_minutes))}_fill{args.stop_fill_mode}_last_{args.days}_days"
    output_dir = args.output_dir
    ledger_path = output_dir / f"polymarket_crypto_15m_stop_loss_ledger_{label}.csv"
    summary_path = output_dir / f"polymarket_crypto_15m_stop_loss_summary_{label}.csv"
    metadata_path = output_dir / f"polymarket_crypto_15m_stop_loss_metadata_{label}.json"
    fixed.write_csv(ledger_path, LEDGER_FIELDS, [{field: row.get(field, "") for field in LEDGER_FIELDS} for row in ledger])
    fixed.write_csv(summary_path, SUMMARY_FIELDS, summaries)
    metadata_path.parent.mkdir(parents=True, exist_ok=True)
    metadata_path.write_text(json.dumps({
        "study": "15-minute fixed-H skip-only fallback with stop-loss exit", "input_window": source_metadata.get("window"),
        "assets": args.assets, "takeover_minutes": args.takeover_minutes, "threshold_cents": args.threshold_path,
        "stop_cents": ["none", *args.stop_cents], "stop_fill_mode": args.stop_fill_mode,
        "entry_policy": "Existing one-entry skip-only fallback. The first checkpoint whose fresh favourite is below H owns the event.",
        "stop_policy": "After entry, the first later selected-outcome observation at or below S exits with no re-entry.",
        "fee_model": "Entry fee is 0.07*p*(1-p) USDC/share at H; stop exit applies the same formula at S when Gamma marks fees enabled.",
        "historical_data_limit": "One-minute price observations, not executable CLOB bid/ask or fill history. Even observed-price exits are not fill reconstruction.",
        "max_staleness_seconds": args.max_staleness_seconds,
        "events_loaded": len(events), "status_counts_no_stop": Counter(str(row.get("status")) for row in all_rows[None]),
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"ledger_output": str(ledger_path.resolve()), "summary_output": str(summary_path.resolve()),
                      "metadata_output": str(metadata_path.resolve()), "events_loaded": len(events)}, ensure_ascii=False, default=str))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
