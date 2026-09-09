#!/usr/bin/env python3
"""Download and replay one reproducible random 60-day 15m crypto window.

The sampled window is contiguous by design: a robustness run should preserve
the chronological market sequence instead of stitching unrelated isolated
days together.  Re-run with different seeds to build a collection of
out-of-time windows.  Each run downloads its own raw data, then replays the
skip-only fallback policy with BTC H=65c and ETH H=75c by default.
"""

from __future__ import annotations

import argparse
import csv
import json
import random
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
DOWNLOAD_SCRIPT = ROOT / "scripts" / "download_polymarket_crypto_15m_history.py"
BACKTEST_SCRIPT = ROOT / "scripts" / "backtest_polymarket_crypto_15m_skip_fallback.py"


def parse_utc(value: str) -> datetime:
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise argparse.ArgumentTypeError("timestamps must be ISO-8601 with a timezone") from exc
    if parsed.tzinfo is None:
        raise argparse.ArgumentTypeError("timestamps must include a timezone")
    return parsed.astimezone(timezone.utc)


def day_floor(value: datetime) -> datetime:
    return value.replace(hour=0, minute=0, second=0, microsecond=0)


def select_window(history_start: datetime, end_exclusive: datetime, days: int, seed: int) -> tuple[datetime, datetime]:
    """Choose a reproducible full-day contiguous window in [start, end)."""
    start = day_floor(history_start)
    end = day_floor(end_exclusive)
    available_days = (end - start).days
    if days < 1 or available_days < days:
        raise ValueError(f"need {days} complete days, but only {available_days} are available")
    offset = random.Random(seed).randrange(available_days - days + 1)
    window_start = start + timedelta(days=offset)
    return window_start, window_start + timedelta(days=days)


def read_policy_summary(path: Path, asset: str) -> dict[str, Any]:
    with path.open("r", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            if row.get("scope") == "policy" and row.get("asset") == asset:
                return row
    raise ValueError(f"policy summary for {asset} not found in {path}")


def run(command: list[str], *, dry_run: bool) -> None:
    print("$ " + " ".join(command), flush=True)
    if not dry_run:
        subprocess.run(command, check=True, cwd=ROOT)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--history-start-utc", type=parse_utc, default=parse_utc("2025-09-12T00:00:00Z"))
    parser.add_argument(
        "--end-utc", type=parse_utc,
        help="Exclusive endpoint; defaults to the current UTC day so no partial current day is sampled",
    )
    parser.add_argument("--sample-days", type=int, default=60)
    parser.add_argument("--seed", type=int, default=20260909)
    parser.add_argument("--assets", default="BTC,ETH")
    parser.add_argument("--takeover-minutes", default="10,11,12,13,14")
    parser.add_argument("--btc-threshold-cents", type=int, default=65)
    parser.add_argument("--eth-threshold-cents", type=int, default=75)
    parser.add_argument("--max-staleness-seconds", type=int, default=60)
    parser.add_argument("--request-delay", type=float, default=0.08)
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto/15m/robustness"))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    assets = [item.strip().upper() for item in args.assets.split(",") if item.strip()]
    if assets != ["BTC", "ETH"]:
        parser.error("this paired robustness runner currently requires --assets BTC,ETH")
    if args.sample_days < 1 or args.request_delay < 0 or args.max_staleness_seconds < 0:
        parser.error("sample days must be positive; request delay and staleness must be non-negative")
    if not all(1 <= threshold <= 99 for threshold in (args.btc_threshold_cents, args.eth_threshold_cents)):
        parser.error("threshold cents must be between 1 and 99")

    end_exclusive = day_floor(args.end_utc) if args.end_utc else day_floor(datetime.now(timezone.utc))
    try:
        window_start, window_end = select_window(args.history_start_utc, end_exclusive, args.sample_days, args.seed)
    except ValueError as exc:
        parser.error(str(exc))
    tag = f"seed{args.seed}_{window_start:%Y%m%d}_{window_end:%Y%m%d}_{args.sample_days}d"
    run_dir = args.output_dir / tag
    raw_dir = run_dir / "raw"
    results_dir = run_dir / "results"

    downloader = [
        sys.executable, str(DOWNLOAD_SCRIPT), "--assets", "BTC,ETH", "--days", str(args.sample_days),
        "--end-utc", window_end.isoformat().replace("+00:00", "Z"), "--output-dir", str(raw_dir),
        "--request-delay", str(args.request_delay),
    ]
    run(downloader, dry_run=args.dry_run)
    summaries: dict[str, dict[str, Any]] = {}
    for asset, threshold in (("BTC", args.btc_threshold_cents), ("ETH", args.eth_threshold_cents)):
        backtest = [
            sys.executable, str(BACKTEST_SCRIPT), "--data-dir", str(raw_dir), "--output-dir", str(results_dir),
            "--days", str(args.sample_days), "--assets", asset, "--takeover-minutes", args.takeover_minutes,
            "--threshold-cents", str(threshold), "--max-staleness-seconds", str(args.max_staleness_seconds),
        ]
        run(backtest, dry_run=args.dry_run)
        if not args.dry_run:
            minute_label = args.takeover_minutes.replace(",", "-")
            threshold_label = "-".join([str(threshold)] * len(args.takeover_minutes.split(",")))
            summary_path = results_dir / (
                f"polymarket_crypto_15m_skip_fallback_summary_assets{asset.lower()}_h{threshold_label}"
                f"_m{minute_label}_last_{args.sample_days}_days.csv"
            )
            summaries[asset] = read_policy_summary(summary_path, asset)

    manifest = {
        "study": "random contiguous 15m crypto robustness window",
        "seed": args.seed,
        "sample_days": args.sample_days,
        "history_start_utc": args.history_start_utc.isoformat().replace("+00:00", "Z"),
        "sampling_end_exclusive_utc": end_exclusive.isoformat().replace("+00:00", "Z"),
        "sample_window": {
            "start_utc": window_start.isoformat().replace("+00:00", "Z"),
            "end_utc": window_end.isoformat().replace("+00:00", "Z"),
        },
        "assets": {"BTC": args.btc_threshold_cents, "ETH": args.eth_threshold_cents},
        "takeover_minutes": args.takeover_minutes,
        "max_staleness_seconds": args.max_staleness_seconds,
        "policy": "At each minute, a market is passed on only when its fresh favourite is already >= that asset's H. The first minute below H owns it through settlement.",
        "fixed_h_limit": "A qualifying quote at/above H is modeled as a fill at H; no order-book fill or slippage reconstruction.",
        "summaries": summaries,
    }
    if not args.dry_run:
        run_dir.mkdir(parents=True, exist_ok=True)
        (run_dir / "robustness_manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    print(json.dumps({"run_dir": str(run_dir.resolve()), **manifest}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
