#!/usr/bin/env python3
"""Download and replay recent plus random full 60-day hourly BTC/ETH studies.

Both windows end on UTC midnights, which avoids partial unresolved current-day
markets.  The random window is contiguous and selected from a fixed seed, so
the same command reproduces the identical out-of-sample sample.
"""

from __future__ import annotations

import argparse
import json
import random
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DOWNLOAD_SCRIPT = ROOT / "scripts" / "download_polymarket_crypto_hourly_history.py"
REPLAY_SCRIPT = ROOT / "scripts" / "backtest_polymarket_crypto_hourly_production_replay.py"


def parse_utc(value: str) -> datetime:
    try:
        result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise argparse.ArgumentTypeError("timestamps must be ISO-8601 with a timezone") from exc
    if result.tzinfo is None:
        raise argparse.ArgumentTypeError("timestamps must include a timezone")
    return result.astimezone(timezone.utc)


def day_floor(value: datetime) -> datetime:
    return value.replace(hour=0, minute=0, second=0, microsecond=0)


def select_random_window(history_start: datetime, end_exclusive: datetime, days: int, seed: int) -> tuple[datetime, datetime]:
    history_start, end_exclusive = day_floor(history_start), day_floor(end_exclusive)
    available_days = (end_exclusive - history_start).days
    if days < 1 or available_days < days:
        raise ValueError(f"need {days} complete days, but only {available_days} are available")
    offset = random.Random(seed).randrange(available_days - days + 1)
    start = history_start + timedelta(days=offset)
    return start, start + timedelta(days=days)


def run(command: list[str], *, dry_run: bool) -> None:
    print("$ " + " ".join(command), flush=True)
    if not dry_run:
        subprocess.run(command, cwd=ROOT, check=True)


def download_and_replay(*, name: str, start: datetime, end: datetime, args: argparse.Namespace) -> dict[str, str]:
    tag = f"{name}_{start:%Y%m%d}_{end:%Y%m%d}_{args.days}d"
    run_dir = args.output_dir / tag
    raw_dir, results_dir = run_dir / "raw", run_dir / "results"
    run([
        sys.executable, str(DOWNLOAD_SCRIPT), "--assets", "BTC,ETH", "--days", str(args.days),
        "--end-utc", end.isoformat().replace("+00:00", "Z"), "--output-dir", str(raw_dir),
        "--request-delay", str(args.request_delay),
    ], dry_run=args.dry_run)
    run([
        sys.executable, str(REPLAY_SCRIPT), "--data-dir", str(raw_dir), "--output-dir", str(results_dir),
        "--days", str(args.days), "--assets", "BTC,ETH", "--snapshot-minutes", args.snapshot_minutes,
        "--threshold-cents", args.threshold_cents, "--max-staleness-seconds", str(args.max_staleness_seconds),
    ], dry_run=args.dry_run)
    return {"name": name, "start_utc": start.isoformat().replace("+00:00", "Z"), "end_utc": end.isoformat().replace("+00:00", "Z"), "run_dir": str(run_dir.resolve())}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--history-start-utc", type=parse_utc, default=parse_utc("2025-09-12T00:00:00Z"))
    parser.add_argument("--end-utc", type=parse_utc, help="Exclusive end; defaults to the current UTC day")
    parser.add_argument("--days", type=int, default=60)
    parser.add_argument("--seed", type=int, default=20260910)
    parser.add_argument("--snapshot-minutes", default="45,46,47,48,49,50")
    parser.add_argument("--threshold-cents", default="60,65,70,75,80,85,90")
    parser.add_argument("--max-staleness-seconds", type=int, default=120)
    parser.add_argument("--request-delay", type=float, default=0.25)
    parser.add_argument("--output-dir", type=Path, default=Path("output/crypto/hourly/60d_studies"))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    if args.days < 1 or args.request_delay < 0 or args.max_staleness_seconds < 0:
        parser.error("days must be positive; request delay and staleness must be non-negative")
    end = day_floor(args.end_utc) if args.end_utc else day_floor(datetime.now(timezone.utc))
    recent_start = end - timedelta(days=args.days)
    try:
        random_start, random_end = select_random_window(args.history_start_utc, end, args.days, args.seed)
    except ValueError as exc:
        parser.error(str(exc))
    studies = [
        download_and_replay(name="recent", start=recent_start, end=end, args=args),
        download_and_replay(name=f"random_seed{args.seed}", start=random_start, end=random_end, args=args),
    ]
    manifest = {
        "study": "two 60-day BTC/ETH hourly research windows", "days": args.days, "random_seed": args.seed,
        "history_start_utc": args.history_start_utc.isoformat().replace("+00:00", "Z"),
        "sampling_end_exclusive_utc": end.isoformat().replace("+00:00", "Z"), "studies": studies,
        "production_configuration": {"prewarm_minute": 45, "snapshot_minute": 48, "target_price_cents": 60},
        "research_grid": {"snapshot_minutes": args.snapshot_minutes, "threshold_cents": args.threshold_cents},
        "method": "The 48m/60c cell matches the production state-machine rules, but uses minute price proxies rather than executable historical asks. Other grid cells are controlled parameter studies using the same proxy semantics.",
    }
    if not args.dry_run:
        args.output_dir.mkdir(parents=True, exist_ok=True)
        (args.output_dir / "hourly_60d_studies_manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
