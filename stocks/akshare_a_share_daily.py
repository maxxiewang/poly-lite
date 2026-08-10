#!/usr/bin/env python3
"""Download a liquid, non-ST A-share daily universe from AKShare.

The default universe contains the 500 stocks with the largest latest turnover
amount from Shanghai main board, Shenzhen main board, and ChiNext.  Prices are
stored unadjusted so incremental updates do not rewrite history after future
corporate actions.
"""

from __future__ import annotations

import argparse
import json
import os
import random
import re
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Optional

try:
    import pandas as pd
except ImportError as exc:  # pragma: no cover - exercised by users without deps
    raise SystemExit("Missing pandas. Install dependencies from requirements-akshare.txt") from exc


SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_OUTPUT = SCRIPT_DIR / "data" / "akshare"
TRADING_DAYS_PER_YEAR = 244

RAW_COLUMNS = {
    "日期": "date",
    "股票代码": "instrument",
    "开盘": "open",
    "收盘": "close",
    "最高": "high",
    "最低": "low",
    "成交量": "volume_lot",
    "成交额": "amount",
    "振幅": "amplitude_pct",
    "涨跌幅": "pct_change",
    "涨跌额": "change",
    "换手率": "turnover_rate",
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Download non-ST SH-main, SZ-main and ChiNext daily data"
    )
    parser.add_argument("--limit", type=int, default=500, help="Universe size (default: 500)")
    parser.add_argument("--years", type=int, default=10, help="History in years (default: 10)")
    parser.add_argument("--start", help="Explicit start date, YYYYMMDD")
    parser.add_argument("--end", help="End date, YYYYMMDD (default: today)")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--delay", type=float, default=0.25, help="Delay between requests")
    parser.add_argument("--retries", type=int, default=2)
    parser.add_argument(
        "--use-system-proxy",
        action="store_true",
        help="Use macOS/environment proxies (direct connections are the default)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Build the universe and estimate size without downloading history",
    )
    parser.add_argument(
        "--refresh-universe",
        action="store_true",
        help="Rebuild the liquidity-ranked universe instead of reusing the frozen file",
    )
    return parser.parse_args()


def classify_market(code: str) -> Optional[str]:
    """Return one of the requested A-share boards, excluding STAR and Beijing."""
    code = str(code).strip().zfill(6)
    if code.startswith("60"):
        return "sh_main"
    if code.startswith("00"):
        return "sz_main"
    if code.startswith("30"):
        return "chinext"
    return None


def is_st_name(name: str) -> bool:
    """Match ST, *ST and S*ST names without excluding ordinary names containing 'st'."""
    compact = re.sub(r"\s+", "", str(name)).upper()
    return bool(re.match(r"^(?:S\*)?\*?ST", compact))


def market_instrument(code: str, market: str) -> str:
    prefix = "sh" if market == "sh_main" else "sz"
    return f"{prefix}{str(code).zfill(6)}"


def resolve_dates(args: argparse.Namespace) -> tuple[str, str]:
    if args.end:
        end = datetime.strptime(args.end, "%Y%m%d").date()
    else:
        now = datetime.now()
        # AKShare documents that the daily endpoint should be used after close.
        # Asking for yesterday on an early session also naturally skips weekends.
        end = now.date() if now.hour >= 17 else now.date() - timedelta(days=1)
    if args.start:
        start = datetime.strptime(args.start, "%Y%m%d").date()
    else:
        try:
            start = end.replace(year=end.year - args.years)
        except ValueError:  # February 29
            start = end.replace(year=end.year - args.years, day=28)
    if start > end:
        raise ValueError("start date must not be after end date")
    return start.strftime("%Y%m%d"), end.strftime("%Y%m%d")


def build_universe(spot: pd.DataFrame, limit: int) -> pd.DataFrame:
    required = {"代码", "名称", "成交额"}
    missing = required - set(spot.columns)
    if missing:
        raise ValueError(f"AKShare spot response missing columns: {sorted(missing)}")

    universe = spot[["代码", "名称", "成交额"]].copy()
    universe.columns = ["code", "name", "latest_amount"]
    universe["code"] = universe["code"].astype(str).str.extract(r"(\d{6})", expand=False)
    universe = universe.dropna(subset=["code"])
    universe["market"] = universe["code"].map(classify_market)
    universe = universe[universe["market"].notna()]
    universe = universe[~universe["name"].map(is_st_name)]
    universe["latest_amount"] = pd.to_numeric(universe["latest_amount"], errors="coerce").fillna(0)
    universe = universe.sort_values(
        ["latest_amount", "code"], ascending=[False, True]
    ).drop_duplicates("code")
    if limit > 0:
        universe = universe.head(limit)
    universe["instrument"] = [
        market_instrument(code, market)
        for code, market in zip(universe["code"], universe["market"])
    ]
    universe.insert(0, "liquidity_rank", range(1, len(universe) + 1))
    return universe.reset_index(drop=True)


def normalise_history(raw: pd.DataFrame, instrument: str, source: str) -> pd.DataFrame:
    frame = raw.rename(columns=RAW_COLUMNS).copy()
    is_sina = source == "sina"
    if is_sina:
        # Sina already reports volume in shares and turnover as a fraction.
        frame["volume"] = pd.to_numeric(frame.get("volume"), errors="coerce")
        if "turnover" in frame:
            frame["turnover_rate"] = pd.to_numeric(frame["turnover"], errors="coerce") * 100
        frame["pct_change"] = pd.to_numeric(frame["close"], errors="coerce").pct_change() * 100
        frame["change"] = pd.to_numeric(frame["close"], errors="coerce").diff()
        previous_close = pd.to_numeric(frame["close"], errors="coerce").shift(1)
        frame["amplitude_pct"] = (
            (pd.to_numeric(frame["high"], errors="coerce") - pd.to_numeric(frame["low"], errors="coerce"))
            / previous_close
            * 100
        )
    required = {"date", "open", "high", "low", "close", "volume_lot", "amount"}
    if is_sina:
        required = {"date", "open", "high", "low", "close", "volume", "amount"}
    missing = required - set(frame.columns)
    if missing:
        raise ValueError(f"history response missing columns: {sorted(missing)}")
    frame["instrument"] = instrument
    frame["date"] = pd.to_datetime(frame["date"], errors="coerce").dt.normalize()
    numeric = [
        "open", "high", "low", "close", "volume", "volume_lot", "amount",
        "amplitude_pct", "pct_change", "change", "turnover_rate",
    ]
    for column in numeric:
        if column in frame:
            frame[column] = pd.to_numeric(frame[column], errors="coerce")
    if not is_sina:
        # Eastmoney reports A-share volume in lots; one lot equals 100 shares.
        frame["volume"] = frame["volume_lot"] * 100.0
        frame = frame.drop(columns=["volume_lot"])
    frame["source"] = source
    frame = frame.dropna(subset=["date"])
    ordered = [
        "instrument", "date", "open", "high", "low", "close", "volume", "amount",
        "turnover_rate", "pct_change", "change", "amplitude_pct", "source",
    ]
    frame = frame[[column for column in ordered if column in frame.columns]]
    return frame.sort_values("date").drop_duplicates("date", keep="last").reset_index(drop=True)


def validate_history(frame: pd.DataFrame, instrument: str) -> None:
    if frame.empty:
        raise ValueError(f"{instrument}: empty history")
    if frame["date"].duplicated().any():
        raise ValueError(f"{instrument}: duplicate dates")
    prices = frame[["open", "high", "low", "close"]]
    if prices.isna().any().any():
        raise ValueError(f"{instrument}: missing OHLC values")
    if (frame["high"] < prices[["open", "low", "close"]].max(axis=1)).any():
        raise ValueError(f"{instrument}: invalid high price")
    if (frame["low"] > prices[["open", "high", "close"]].min(axis=1)).any():
        raise ValueError(f"{instrument}: invalid low price")
    if (frame[["volume", "amount"]] < 0).any().any():
        raise ValueError(f"{instrument}: negative volume or amount")


def fetch_with_retry(
    ak, code: str, instrument: str, start: str, end: str, retries: int, delay: float
) -> tuple[pd.DataFrame, str]:
    error: Optional[Exception] = None
    for attempt in range(1, retries + 1):
        try:
            frame = ak.stock_zh_a_hist(
                symbol=code,
                period="daily",
                start_date=start,
                end_date=end,
                adjust="",
                timeout=30,
            )
            if not frame.empty:
                return frame, "eastmoney"
            error = RuntimeError("Eastmoney returned no rows")
        except Exception as exc:  # AKShare wraps several request exception types
            error = exc
            if attempt < retries:
                time.sleep(delay + min(8.0, 2 ** (attempt - 1)) + random.random())
    # Sina is slower for the all-market snapshot, but its per-symbol history is
    # an effective fallback when Eastmoney intermittently closes connections.
    for attempt in range(1, retries + 1):
        try:
            frame = ak.stock_zh_a_daily(
                symbol=instrument,
                start_date=start,
                end_date=end,
                adjust="",
            )
            if not frame.empty:
                return frame, "sina"
            error = RuntimeError("Sina returned no rows")
        except Exception as exc:
            error = exc
        if attempt < retries:
            time.sleep(delay + min(8.0, 2 ** (attempt - 1)) + random.random())
    raise RuntimeError(f"Eastmoney and Sina failed after {retries} attempts each: {error}")


def write_parquet_atomic(frame: pd.DataFrame, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp.parquet")
    frame.to_parquet(temporary, index=False, compression="zstd")
    temporary.replace(path)


def write_json_atomic(value: dict, path: Path) -> None:
    temporary = path.with_suffix(".tmp.json")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(path)


def download_one(ak, row, daily_dir: Path, requested_start: str, requested_end: str,
                 retries: int, delay: float) -> tuple[int, str]:
    instrument = row.instrument
    path = daily_dir / f"{instrument}.parquet"
    coverage_path = daily_dir / f"{instrument}.coverage.json"
    existing: Optional[pd.DataFrame] = None
    fetch_start = requested_start

    if path.exists():
        existing = pd.read_parquet(path)
        if not existing.empty:
            existing["date"] = pd.to_datetime(existing["date"]).dt.normalize()
            old_start = existing["date"].min().strftime("%Y%m%d")
            old_end = existing["date"].max().strftime("%Y%m%d")
            if coverage_path.exists():
                coverage = json.loads(coverage_path.read_text(encoding="utf-8"))
                covered_start = str(coverage.get("requested_start", "99999999"))
                trailing_gap = pd.Timestamp(requested_end) - existing["date"].max()
                if covered_start <= requested_start and timedelta(0) <= trailing_gap <= timedelta(days=7):
                    return len(existing), "cached"
            if old_start <= requested_start and old_end >= requested_end:
                return len(existing), "cached"
            if old_start <= requested_start:
                # The requested end may be a weekend or exchange holiday.  A
                # recently completed bar is therefore a valid cache boundary.
                trailing_gap = pd.Timestamp(requested_end) - existing["date"].max()
                if timedelta(0) <= trailing_gap <= timedelta(days=7):
                    return len(existing), "cached"
                fetch_start = (existing["date"].max().date() + timedelta(days=1)).strftime("%Y%m%d")

    if fetch_start > requested_end:
        return len(existing) if existing is not None else 0, "cached"

    raw, source = fetch_with_retry(
        ak, row.code, instrument, fetch_start, requested_end, retries, delay
    )
    fresh = normalise_history(raw, instrument, source)
    combined = pd.concat([existing, fresh], ignore_index=True) if existing is not None else fresh
    combined = combined.sort_values("date").drop_duplicates("date", keep="last").reset_index(drop=True)
    validate_history(combined, instrument)
    write_parquet_atomic(combined, path)
    write_json_atomic(
        {
            "requested_start": requested_start,
            "requested_end": requested_end,
            "actual_start": combined["date"].min().strftime("%Y%m%d"),
            "actual_end": combined["date"].max().strftime("%Y%m%d"),
            "rows": len(combined),
            "last_source": source,
        },
        coverage_path,
    )
    return len(combined), "updated" if existing is not None else "downloaded"


def print_estimate(count: int, years: int) -> None:
    rows = count * years * TRADING_DAYS_PER_YEAR
    print(f"Estimated rows: {rows:,}")
    print(f"Estimated compressed Parquet: {rows * 50 / 1024**2:.0f}-{rows * 125 / 1024**2:.0f} MiB")
    print("Recommended free disk for raw data + Qlib conversion: at least 1 GiB")


def fetch_spot(ak) -> pd.DataFrame:
    """Use Sina for the broad snapshot; its endpoint works when EM's list host does not."""
    return ak.stock_zh_a_spot()


def main() -> None:
    args = parse_args()
    if args.limit <= 0 or args.years <= 0 or args.retries <= 0 or args.delay < 0:
        raise SystemExit("limit, years and retries must be positive; delay must be non-negative")
    start, end = resolve_dates(args)

    if not args.use_system_proxy:
        # requests also discovers macOS system proxies outside environment variables.
        # NO_PROXY only affects this child process and leaves system settings untouched.
        os.environ["NO_PROXY"] = "*"
        os.environ["no_proxy"] = "*"

    try:
        import akshare as ak
    except ImportError as exc:
        raise SystemExit(
            "Missing AKShare/pyarrow. Install: python -m pip install -r requirements-akshare.txt"
        ) from exc

    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    universe_path = output / "universe.parquet"
    if universe_path.exists() and not args.refresh_universe:
        universe = pd.read_parquet(universe_path)
        if len(universe) != args.limit:
            raise RuntimeError(
                f"Frozen universe has {len(universe)} stocks, but --limit is {args.limit}; "
                "use --refresh-universe to rebuild it"
            )
        print(f"Reusing frozen universe: {universe_path}")
    else:
        print("Fetching latest A-share snapshot for universe selection...")
        spot = fetch_spot(ak)
        universe = build_universe(spot, args.limit)
    if universe.empty:
        raise RuntimeError("The filtered universe is empty")

    counts = universe.groupby("market").size().to_dict()
    print(f"Universe: {len(universe)} | boards: {counts}")
    print(f"Range: {start} to {end} | adjustment: none")
    print_estimate(len(universe), args.years)

    write_parquet_atomic(universe, output / "universe.parquet")
    universe.to_csv(output / "universe.csv", index=False, encoding="utf-8-sig")
    if args.dry_run:
        print(f"Dry run complete. Universe saved to {output}")
        return

    daily_dir = output / "daily"
    failures = []
    total_rows = 0
    started = time.monotonic()
    for index, row in enumerate(universe.itertuples(index=False), 1):
        try:
            rows, status = download_one(
                ak, row, daily_dir, start, end, args.retries, args.delay
            )
            total_rows += rows
            print(f"[{index:>3}/{len(universe)}] {row.instrument} {row.name}: {rows:,} ({status})")
        except Exception as exc:
            failures.append({"instrument": row.instrument, "name": row.name, "error": str(exc)})
            print(f"[{index:>3}/{len(universe)}] {row.instrument} {row.name}: FAILED: {exc}", file=sys.stderr)
        time.sleep(args.delay)

    parquet_files = list(daily_dir.glob("*.parquet"))
    bytes_used = sum(path.stat().st_size for path in parquet_files)
    summary = {
        "created_at": datetime.now().astimezone().isoformat(),
        "start_date": start,
        "end_date": end,
        "adjustment": "none",
        "universe_size": len(universe),
        "downloaded_files": len(parquet_files),
        "total_rows_seen": total_rows,
        "parquet_bytes": bytes_used,
        "elapsed_seconds": round(time.monotonic() - started, 2),
        "failures": failures,
    }
    write_json_atomic(summary, output / "download_summary.json")
    print(f"Complete: {len(parquet_files)} files, {bytes_used / 1024**2:.1f} MiB")
    print(f"Failures: {len(failures)} | summary: {output / 'download_summary.json'}")
    if failures:
        raise SystemExit(2)


if __name__ == "__main__":
    main()
