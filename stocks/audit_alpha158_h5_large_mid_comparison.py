#!/usr/bin/env python3
"""Audit long-window H5 rank universe backtests against investable benchmarks."""

from __future__ import annotations

import json
import math
from pathlib import Path

import akshare as ak
import duckdb
import numpy as np
import pandas as pd


ROOT = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_universe_comparison\h5_rank_v1"
    r"\backtests_large_mid_202201_202608"
)
ALL_A = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_liquidity_ablation\h5_rank_v1"
    r"\backtests\all_eligible"
)
DAILY_RAW = Path(r"D:\CODE\stockdb\export\daily_raw")
TOTAL_RETURN_CODES = {"csi300": "H00300", "csi500": "H00905"}
BACKTESTS = {"all_a": ALL_A, "csi300": ROOT / "csi300", "csi500": ROOT / "csi500"}
START = pd.Timestamp("2022-01-04")
END = pd.Timestamp("2026-08-07")
PERIODS_PER_YEAR = 238


def compound(values: pd.Series) -> float:
    return float((1.0 + values.fillna(0.0)).prod() - 1.0)


def annualized_information_ratio(active: pd.Series) -> float:
    std = float(active.std(ddof=1))
    return (
        float(active.mean() / std * math.sqrt(PERIODS_PER_YEAR))
        if std > 0
        else math.nan
    )


def fetch_index_total_returns() -> pd.DataFrame:
    frames = []
    for universe, code in TOTAL_RETURN_CODES.items():
        frame = ak.stock_zh_index_hist_csindex(
            symbol=code, start_date="20211231", end_date="20260807"
        )[["日期", "收盘"]].copy()
        frame["date"] = pd.to_datetime(frame.pop("日期"))
        frame = frame.sort_values("date")
        frame["benchmark_return"] = frame["收盘"].pct_change()
        frame["universe"] = universe
        frames.append(
            frame.loc[
                frame["date"].between(START, END),
                ["date", "universe", "benchmark_return"],
            ]
        )
    return pd.concat(frames, ignore_index=True)


def portfolio_frame(path: Path) -> pd.DataFrame:
    frame = pd.read_parquet(path / "portfolio_daily.parquet").reset_index()
    frame = frame.rename(columns={frame.columns[0]: "date"})
    frame["date"] = pd.to_datetime(frame["date"])
    return frame


def benchmark_audit(index_returns: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    summary_rows = []
    yearly_rows = []
    for universe, path in BACKTESTS.items():
        frame = portfolio_frame(path)
        if universe == "all_a":
            frame["own_benchmark_return"] = frame["bench"]
            benchmark = "dynamic_trainable_equal_weight"
        else:
            own = index_returns.loc[
                index_returns["universe"] == universe,
                ["date", "benchmark_return"],
            ]
            frame = frame.merge(own, on="date", how="left", validate="one_to_one")
            if frame["benchmark_return"].isna().any():
                missing = frame.loc[frame["benchmark_return"].isna(), "date"].tolist()
                raise RuntimeError(f"Missing {universe} benchmark dates: {missing[:5]}")
            frame["own_benchmark_return"] = frame.pop("benchmark_return")
            benchmark = TOTAL_RETURN_CODES[universe]

        strategy = compound(frame["return_after_cost"])
        own = compound(frame["own_benchmark_return"])
        active = frame["return_after_cost"] - frame["own_benchmark_return"]
        days = len(frame)
        summary_rows.append(
            {
                "universe": universe,
                "benchmark": benchmark,
                "days": days,
                "strategy_total_return": strategy,
                "strategy_cagr": (1.0 + strategy) ** (PERIODS_PER_YEAR / days) - 1.0,
                "own_benchmark_total_return": own,
                "own_benchmark_cagr": (1.0 + own) ** (PERIODS_PER_YEAR / days) - 1.0,
                "relative_compounded_return": (1.0 + strategy) / (1.0 + own) - 1.0,
                "active_information_ratio": annualized_information_ratio(active),
            }
        )
        for year, group in frame.groupby(frame["date"].dt.year, sort=True):
            strategy_year = compound(group["return_after_cost"])
            own_year = compound(group["own_benchmark_return"])
            yearly_rows.append(
                {
                    "universe": universe,
                    "year": int(year),
                    "days": len(group),
                    "strategy_return": strategy_year,
                    "own_benchmark_return": own_year,
                    "relative_compounded_return":
                        (1.0 + strategy_year) / (1.0 + own_year) - 1.0,
                }
            )
    return pd.DataFrame(summary_rows), pd.DataFrame(yearly_rows)


def trade_frame() -> pd.DataFrame:
    rows = []
    for universe, path in BACKTESTS.items():
        indicator = pd.read_pickle(path / "trade_indicators.pkl")["1day"][1]
        for date, order_indicator in indicator.order_indicator_his.items():
            data = order_indicator.data
            for symbol, amount in data["deal_amount"].to_dict().items():
                rows.append(
                    {
                        "universe": universe,
                        "date": pd.Timestamp(date),
                        "date_int": int(pd.Timestamp(date).strftime("%Y%m%d")),
                        "symbol": symbol,
                        "code": symbol[2:],
                        "amount": float(amount),
                        "direction": float(data["trade_dir"].to_dict()[symbol]),
                        "value": float(data["trade_value"].to_dict()[symbol]),
                        "ffr": float(data["ffr"].to_dict()[symbol]),
                    }
                )
    return pd.DataFrame(rows)


def st_audit(trades: pd.DataFrame) -> pd.DataFrame:
    parquet_glob = (DAILY_RAW / "year=*" / "*.parquet").as_posix()
    keys = trades[["date_int", "code"]].drop_duplicates().rename(
        columns={"date_int": "date"}
    )
    con = duckdb.connect()
    try:
        con.register("trade_keys", keys)
        raw = con.execute(
            f"""
            SELECT r.date, r.code, r.name, r.is_st
            FROM read_parquet('{parquet_glob}', hive_partitioning=true) r
            INNER JOIN trade_keys k USING(date, code)
            """
        ).fetchdf()
    finally:
        con.close()
    audited = trades.merge(
        raw,
        left_on=["date_int", "code"],
        right_on=["date", "code"],
        how="left",
    ).drop(columns=["date_y"]).rename(columns={"date_x": "date"})
    # StockDB's ``name`` can contain the security's latest name on historical
    # rows (for example, a 2025 delisting name copied onto a normal 2022 row).
    # It is therefore not point-in-time evidence.  Audit historical trades by
    # the date-specific is_st flag; delisting-name filtering remains a live
    # candidate-pool rule, not a retrospective historical-name rule.
    audited["forbidden_st_or_delisting"] = audited["is_st"].fillna(True).astype(bool)
    rows = []
    for universe, frame in audited.groupby("universe", sort=False):
        buys = frame.loc[frame["direction"] == 1.0]
        rows.append(
            {
                "universe": universe,
                "transactions": len(frame),
                "buy_transactions": len(buys),
                "zero_value_order_records": int((frame["value"] == 0.0).sum()),
                "executed_orders_fully_filled": bool(
                    (frame.loc[frame["value"] != 0.0, "ffr"] == 1.0).all()
                ),
                "forbidden_buys": int(buys["forbidden_st_or_delisting"].sum()),
            }
        )
    audited.to_parquet(ROOT / "trades_long_audited.parquet", index=False, compression="zstd")
    return pd.DataFrame(rows)


def main() -> int:
    index_returns = fetch_index_total_returns()
    summary, yearly = benchmark_audit(index_returns)
    trades = trade_frame()
    st_summary = st_audit(trades)

    index_returns.to_parquet(
        ROOT / "index_total_return_long_daily.parquet", index=False, compression="zstd"
    )
    summary.to_csv(ROOT / "benchmark_comparison_long.csv", index=False)
    yearly.to_csv(ROOT / "yearly_comparison_long.csv", index=False)
    st_summary.to_csv(ROOT / "st_audit_long.csv", index=False)
    audit = {
        "status": "complete",
        "start": START.strftime("%Y-%m-%d"),
        "end": END.strftime("%Y-%m-%d"),
        "benchmark": summary.to_dict("records"),
        "yearly": yearly.to_dict("records"),
        "st": st_summary.to_dict("records"),
    }
    (ROOT / "audit_long.json").write_text(
        json.dumps(audit, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print("BENCHMARK\n", summary.to_string(index=False), flush=True)
    print("YEARLY\n", yearly.to_string(index=False), flush=True)
    print("ST\n", st_summary.to_string(index=False), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
