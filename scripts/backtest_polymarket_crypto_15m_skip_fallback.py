#!/usr/bin/env python3
"""Replay one-entry 15-minute threshold policies with skip-only fallbacks.

For a fixed threshold H and ordered takeover minutes, the first minute whose
fresh favourite price is strictly below H owns the market through settlement.
If the favourite is already at or above H, that minute is skipped and the
market is offered to the next minute.  Once a minute owns a market, a later
minute never replaces it: the ordinary fixed-H rule runs until settlement.

This models policies such as ``10m/75 -> skipped: 11m/75 -> skipped: 12m/75``
without double-counting a market.  It deliberately retains the existing
threshold-fill proxy: a qualifying quote at or above H is assumed filled at H.
"""

from __future__ import annotations

import argparse
import json
import statistics
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any

import backtest_polymarket_crypto_15m_threshold_grid as fixed


SUMMARY_FIELDS = [
    "scope", "asset", "threshold_cents", "takeover_minutes", "takeover_minute",
    "total_markets", "eligible_signals", "signal_rate", "wins", "hit_rate",
    "mean_net_pnl_cents", "total_net_pnl_usd", "net_pnl_usd_per_day",
]

# One row per market, including skipped, unfilled, and data-insufficient
# markets.  The signals CSV intentionally contains only filled entries; this
# companion ledger makes the one-market/one-decision invariant auditable.
DECISION_FIELDS = [
    "asset", "event_slug", "event_title", "window_start_utc", "window_end_utc",
    "status", "takeover_minute", "threshold_cents", "fallback_minute", "fallback_threshold_cents",
    "skipped_minutes", "skipped_thresholds",
    "selected_outcome", "signal_time_utc", "signal_elapsed_minutes", "observed_trigger_price_cents",
    "assumed_entry_price_cents", "winning_outcome", "won", "fees_enabled",
    "estimated_taker_fee_cents", "gross_pnl_cents", "net_pnl_cents",
]


def parse_minutes(value: str) -> list[int]:
    return fixed.parse_int_grid(value, name="--takeover-minutes", lower=1, upper=14)


def fresh_favourite_price(
    event: dict[str, str],
    histories: dict[tuple[str, str, str], list[tuple[int, float]]],
    minute: int,
    max_staleness_seconds: int,
) -> float | None:
    """Return the fresh favourite quote at exactly one takeover minute."""
    try:
        start = int(datetime.fromisoformat(event["window_start_utc"]).timestamp())
    except (KeyError, ValueError):
        return None
    cutoff = start + minute * 60
    prices: list[float] = []
    for token_field in ("up_token_id", "down_token_id"):
        points = histories.get((event["asset"], event["event_slug"], event.get(token_field, "")), [])
        point = fixed.latest_point(points, cutoff, max_staleness_seconds)
        if point is None:
            return None
        prices.append(point[1])
    return max(prices)


def parse_threshold_path(value: str) -> list[int]:
    try:
        thresholds = [int(item.strip()) for item in value.split(",") if item.strip()]
    except ValueError as exc:
        raise argparse.ArgumentTypeError("--threshold-path must be comma-separated integers") from exc
    if not thresholds or any(not 1 <= threshold <= 99 for threshold in thresholds):
        raise argparse.ArgumentTypeError("--threshold-path values must be between 1 and 99")
    return thresholds


def replay_skip_fallback(
    event: dict[str, str],
    histories: dict[tuple[str, str, str], list[tuple[int, float]]],
    takeover_minutes: list[int],
    threshold_cents: int | list[int],
    max_staleness_seconds: int,
) -> dict[str, Any]:
    """Return one terminal result for an event under a fixed-H fallback policy."""
    if event.get("status") != "ready" or not event.get("winning_outcome"):
        return {"status": "invalid_event"}
    thresholds = (
        [threshold_cents] * len(takeover_minutes)
        if isinstance(threshold_cents, int)
        else threshold_cents
    )
    if len(thresholds) != len(takeover_minutes):
        raise ValueError("threshold path length must match takeover minutes")
    skipped_minutes: list[int] = []
    skipped_thresholds: list[int] = []
    for minute, current_threshold_cents in zip(takeover_minutes, thresholds):
        threshold = current_threshold_cents / 100
        favourite = fresh_favourite_price(event, histories, minute, max_staleness_seconds)
        if favourite is None:
            return {"status": "missing_fresh_price", "skipped_minutes": skipped_minutes}
        if favourite >= threshold:
            skipped_minutes.append(minute)
            skipped_thresholds.append(current_threshold_cents)
            continue
        # This minute is now the sole owner of the market through settlement.
        row = fixed.process_strategy(event, histories, minute, current_threshold_cents, max_staleness_seconds)
        row["fallback_minute"] = minute
        row["fallback_threshold_cents"] = current_threshold_cents
        row["skipped_minutes"] = ",".join(map(str, skipped_minutes))
        row["skipped_thresholds"] = ",".join(map(str, skipped_thresholds))
        return row
    return {
        "status": "skip_at_or_above_threshold_all_minutes",
        "skipped_minutes": skipped_minutes,
        "skipped_thresholds": skipped_thresholds,
    }


def metric_row(
    *, scope: str, asset: str, threshold_cents: int, minutes: list[int], rows: list[dict[str, Any]], days: int,
    takeover_minute: int | str = "",
) -> dict[str, Any]:
    signals = [row for row in rows if row.get("status") == "signal"]
    total = len(rows)
    count = len(signals)
    wins = sum(row["won"] == "true" for row in signals)
    net_total_cents = sum(float(row["net_pnl_cents"]) for row in signals)
    return {
        "scope": scope,
        "asset": asset,
        "threshold_cents": threshold_cents,
        "takeover_minutes": ",".join(map(str, minutes)),
        "takeover_minute": takeover_minute,
        "total_markets": total,
        "eligible_signals": count,
        "signal_rate": round(count / total, 6) if total else "",
        "wins": wins,
        "hit_rate": round(wins / count, 6) if count else "",
        "mean_net_pnl_cents": round(net_total_cents / count, 4) if count else "",
        "total_net_pnl_usd": round(net_total_cents / 100, 4),
        "net_pnl_usd_per_day": round(net_total_cents / (100 * days), 4),
    }


def output_paths(
    output_dir: Path, days: int, thresholds: list[int], minutes: list[int], assets: list[str],
) -> tuple[Path, Path, Path, Path]:
    label = (
        f"assets{'-'.join(assets).lower()}_h{'-'.join(map(str, thresholds))}"
        f"_m{'-'.join(map(str, minutes))}_last_{days}_days"
    )
    return (
        output_dir / f"polymarket_crypto_15m_skip_fallback_signals_{label}.csv",
        output_dir / f"polymarket_crypto_15m_skip_fallback_decisions_{label}.csv",
        output_dir / f"polymarket_crypto_15m_skip_fallback_summary_{label}.csv",
        output_dir / f"polymarket_crypto_15m_skip_fallback_metadata_{label}.json",
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("output/crypto/15m/raw"))
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto/15m/skip_fallback"))
    parser.add_argument("--days", type=int, default=60)
    parser.add_argument("--assets", type=fixed.parse_assets, default=["BTC", "ETH"])
    parser.add_argument("--takeover-minutes", type=parse_minutes, default=[10, 11, 12, 13, 14])
    threshold_group = parser.add_mutually_exclusive_group(required=True)
    threshold_group.add_argument("--threshold-cents", type=int, help="Use one H at every takeover minute")
    threshold_group.add_argument("--threshold-path", type=parse_threshold_path,
                                 help="Comma-separated H values aligned with --takeover-minutes")
    parser.add_argument(
        "--max-staleness-seconds", type=int, default=60,
        help="maximum age of a minute-level quote at a takeover gate or trigger (default: 60)",
    )
    args = parser.parse_args()
    thresholds = args.threshold_path or [args.threshold_cents] * len(args.takeover_minutes)
    if args.days < 1 or len(thresholds) != len(args.takeover_minutes) or args.max_staleness_seconds < 0:
        parser.error("--days and --threshold-cents must be positive; --max-staleness-seconds cannot be negative")

    events_path, prices_path, metadata_path = fixed.input_paths(args.data_dir, args.days)
    for path in (events_path, prices_path, metadata_path):
        if not path.exists():
            parser.error(f"input file not found: {path}")
    source_metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    assets = set(args.assets)
    events = [event for event in fixed.read_rows(events_path) if event.get("asset") in assets]
    histories = fixed.load_histories(prices_path, assets)
    terminal_rows: list[dict[str, Any]] = []
    for event in events:
        replay = replay_skip_fallback(
            event, histories, args.takeover_minutes, thresholds, args.max_staleness_seconds,
        )
        # Preserve the event identity even for terminal paths which never
        # construct a trade row, such as "all checkpoints skipped".
        terminal_rows.append({
            "asset": event.get("asset", ""),
            "event_slug": event.get("event_slug", ""),
            "event_title": event.get("event_title", ""),
            "window_start_utc": event.get("window_start_utc", ""),
            "window_end_utc": event.get("window_end_utc", ""),
            "winning_outcome": event.get("winning_outcome", ""),
            "fees_enabled": event.get("fees_enabled", ""),
            **replay,
        })

    signal_rows = [row for row in terminal_rows if row.get("status") == "signal"]
    signal_fields = [*fixed.SIGNAL_FIELDS, "fallback_minute", "fallback_threshold_cents", "skipped_minutes", "skipped_thresholds"]
    summaries: list[dict[str, Any]] = []
    for asset in [*args.assets, "ALL"]:
        subset = terminal_rows if asset == "ALL" else [row for row in terminal_rows if row["asset"] == asset]
        summaries.append(metric_row(
            scope="policy", asset=asset, threshold_cents=",".join(map(str, thresholds)),
            minutes=args.takeover_minutes, rows=subset, days=args.days,
        ))
        for minute, threshold in zip(args.takeover_minutes, thresholds):
            branch_rows = [row for row in subset if row.get("fallback_minute") == minute]
            summaries.append(metric_row(
                scope="branch", asset=asset, threshold_cents=threshold,
                minutes=args.takeover_minutes, rows=branch_rows, days=args.days, takeover_minute=minute,
            ))

    signals_path, decisions_path, summary_path, output_metadata_path = output_paths(
        args.output_dir, args.days, thresholds, args.takeover_minutes, args.assets
    )
    fixed.write_csv(signals_path, signal_fields, signal_rows)
    fixed.write_csv(decisions_path, DECISION_FIELDS, terminal_rows)
    fixed.write_csv(summary_path, SUMMARY_FIELDS, summaries)
    output_metadata_path.parent.mkdir(parents=True, exist_ok=True)
    status_counts = Counter(str(row.get("status")) for row in terminal_rows)
    output_metadata_path.write_text(json.dumps({
        "study": "15-minute fixed-H skip-only fallback replay",
        "input_window": source_metadata.get("window"), "assets": args.assets,
        "takeover_minutes": args.takeover_minutes, "threshold_cents": thresholds,
        "policy": "At each takeover minute, skip only if the fresh favourite is >= that minute's H. The first minute below its H owns the market through settlement; later minutes are fallbacks only for earlier skips.",
        "checkpoint_rule": "At T, use the latest Up and Down minute quote observed no later than T and no older than max_staleness_seconds; the favourite is max(Up, Down). Favourite < H owns the market, while favourite >= H skips to the next checkpoint.",
        "assumed_entry": "Only after the owning T, the first fresh outcome quote observed at or above H is filled at exactly H. A market can produce at most one signal.",
        "fee_model": "0.07 * p * (1-p) USDC/share at fixed H when Gamma marks fees enabled.",
        "historical_data_limit": "One-minute quote-history observations; not executable bid/ask or fill reconstruction.",
        "max_staleness_seconds": args.max_staleness_seconds,
        "events_loaded": len(events), "histories_loaded": len(histories), "status_counts": status_counts,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "signals_output": str(signals_path.resolve()), "decisions_output": str(decisions_path.resolve()),
        "summary_output": str(summary_path.resolve()),
        "metadata_output": str(output_metadata_path.resolve()), "events_loaded": len(events),
        "signal_rows": len(signal_rows), "status_counts": status_counts,
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
