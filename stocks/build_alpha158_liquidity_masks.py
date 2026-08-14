#!/usr/bin/env python3
"""Build daily point-in-time liquidity masks for Alpha158 prediction dates."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import duckdb
import pandas as pd
import pyarrow.dataset as pads


DEFAULT_MODEL_RUN = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_rank_label_audit\h5_v1\seasoned_model_run"
)
DEFAULT_DAILY_RAW = Path(r"D:\CODE\stockdb\export\daily_raw")
DEFAULT_OUTPUT = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_liquidity_ablation\h5_rank_v1\masks"
)


def qlib_symbol(code: str) -> str:
    code = str(code).zfill(6)
    if code.startswith("6"):
        return f"SH{code}"
    if code.startswith(("0", "3")):
        return f"SZ{code}"
    if code.startswith("9"):
        return f"BJ{code}"
    raise ValueError(f"Unsupported A-share code: {code}")


def prediction_bounds(model_run: Path) -> tuple[int, int]:
    dataset = pads.dataset(model_run / "prediction_parts", format="parquet")
    dates = dataset.to_table(columns=["date"]).column("date").to_numpy()
    if not len(dates):
        raise RuntimeError("Prediction store is empty")
    return int(dates.min()), int(dates.max())


def build_masks(
    daily_raw: Path,
    model_run: Path,
    window: int,
    thresholds: tuple[float, ...],
) -> tuple[pd.DataFrame, pd.DataFrame, dict]:
    start, end = prediction_bounds(model_run)
    parquet_glob = (daily_raw / "year=*" / "*.parquet").as_posix()
    prediction_glob = (model_run / "prediction_parts" / "*.parquet").as_posix()
    con = duckdb.connect()
    try:
        con.execute("SET threads=2")
        con.execute("SET memory_limit='2GB'")
        con.execute("SET preserve_insertion_order=false")
        # A market-calendar spine makes missing/suspended observations contribute
        # zero instead of silently shrinking the rolling denominator.
        query = f"""
            WITH prediction_dates AS (
                SELECT DISTINCT date
                FROM read_parquet('{prediction_glob}')
                WHERE date BETWEEN {start} AND {end}
            ),
            calendar AS (
                SELECT date
                FROM (
                    SELECT DISTINCT date
                    FROM read_parquet('{parquet_glob}', hive_partitioning=true)
                    WHERE date <= {end}
                )
                QUALIFY row_number() OVER (ORDER BY date DESC) <=
                    ((SELECT count(*) FROM prediction_dates) + {window + 10})
            ),
            prediction_symbols AS (
                SELECT DISTINCT substr(symbol, 3) AS code
                FROM read_parquet('{prediction_glob}')
            ),
            raw AS (
                SELECT date, code, name, is_st, open, high, low, close, volume, amount
                FROM read_parquet('{parquet_glob}', hive_partitioning=true)
                WHERE date IN (SELECT date FROM calendar)
                  AND code IN (SELECT code FROM prediction_symbols)
            ),
            spine AS (
                SELECT c.date, s.code, coalesce(r.amount, 0.0) AS amount
                FROM calendar c
                CROSS JOIN prediction_symbols s
                LEFT JOIN raw r USING (date, code)
            ),
            rolling AS (
                SELECT
                    date,
                    code,
                    avg(amount) OVER (
                        PARTITION BY code ORDER BY date
                        ROWS BETWEEN {window - 1} PRECEDING AND CURRENT ROW
                    ) AS amount_mean,
                    count(*) OVER (
                        PARTITION BY code ORDER BY date
                        ROWS BETWEEN {window - 1} PRECEDING AND CURRENT ROW
                    ) AS observations
                FROM spine
            )
            SELECT
                r.date,
                r.code,
                r.amount_mean,
                raw.name,
                raw.is_st,
                raw.open,
                raw.high,
                raw.low,
                raw.close,
                raw.volume
            FROM rolling r
            INNER JOIN prediction_dates p USING (date)
            LEFT JOIN raw USING (date, code)
            WHERE r.observations = {window}
            ORDER BY r.date, r.code
        """
        rolling = con.execute(query).fetchdf()
    finally:
        con.close()
    rolling["instrument"] = rolling["code"].map(qlib_symbol)
    name = rolling["name"].astype("string").str.upper()
    eligible = (
        ~rolling["is_st"].fillna(True).astype(bool)
        & ~name.str.contains("ST", regex=False, na=False)
        & ~name.str.contains("退", regex=False, na=False)
        & rolling[["open", "high", "low", "close", "volume"]].notna().all(axis=1)
        & (rolling[["open", "high", "low", "close", "volume"]] > 0).all(axis=1)
    )
    rolling = rolling.loc[eligible].copy()
    rows = []
    audit_rows = []
    definitions = [("all_eligible", None)] + [
        (f"adv20_ge_{int(threshold / 10_000):d}w", threshold)
        for threshold in thresholds
    ]
    for universe, threshold in definitions:
        selected_mask = (
            pd.Series(True, index=rolling.index)
            if threshold is None
            else rolling["amount_mean"] >= threshold
        )
        selected = rolling.loc[
            selected_mask,
            ["date", "instrument"],
        ].copy()
        selected["universe"] = universe
        rows.append(selected)
        daily = selected.groupby("date").size()
        audit_rows.append(
            {
                "universe": universe,
                "threshold_cny": threshold,
                "dates": int(daily.size),
                "minimum_members": int(daily.min()),
                "median_members": float(daily.median()),
                "mean_members": float(daily.mean()),
                "maximum_members": int(daily.max()),
                "membership_rows": int(len(selected)),
            }
        )
    membership = pd.concat(rows, ignore_index=True).sort_values(
        ["universe", "date", "instrument"], kind="stable"
    )
    audit = pd.DataFrame(audit_rows)
    manifest = {
        "status": "complete",
        "start": str(start),
        "end": str(end),
        "window_market_sessions": window,
        "metric": "mean daily traded amount in CNY over current signal day and prior 19 market sessions",
        "missing_or_suspended_session_amount": 0.0,
        "point_in_time": True,
        "thresholds_cny": list(thresholds),
        "shared_candidate_rules": [
            "prediction exists after point-in-time 120-session seasoning",
            "current raw session has positive OHLC and volume",
            "is_st is false and name does not contain ST",
            "name does not contain 退",
        ],
        "membership_resolution": "daily",
    }
    return membership, audit, manifest


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-run", type=Path, default=DEFAULT_MODEL_RUN)
    parser.add_argument("--daily-raw", type=Path, default=DEFAULT_DAILY_RAW)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--window", type=int, default=20)
    parser.add_argument("--threshold", type=float, nargs="+", default=[20_000_000, 50_000_000])
    args = parser.parse_args()
    if args.window <= 0 or any(value <= 0 for value in args.threshold):
        raise SystemExit("window and thresholds must be positive")
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists: {output}")
    output.mkdir(parents=True)
    membership, audit, manifest = build_masks(
        args.daily_raw.resolve(),
        args.model_run.resolve(),
        args.window,
        tuple(args.threshold),
    )
    membership.to_parquet(output / "membership_daily.parquet", index=False, compression="zstd")
    audit.to_csv(output / "audit.csv", index=False)
    (output / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(audit.to_string(index=False), flush=True)
    print(json.dumps(manifest, ensure_ascii=False, indent=2), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
