#!/usr/bin/env python3
"""Audit the H5 rank universe comparison beyond headline portfolio returns."""

from __future__ import annotations

import json
import math
from pathlib import Path

import akshare as ak
import duckdb
import numpy as np
import pandas as pd
import pyarrow.dataset as pads


ROOT = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_universe_comparison\h5_rank_v1"
    r"\backtests_common_202504_202608"
)
MODEL = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_rank_label_audit\h5_v1\seasoned_model_run"
)
INDEX_MASK = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_universe_comparison\h5_rank_v1"
    r"\masks_common\membership_monthly.parquet"
)
ALL_A_MASK = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_liquidity_ablation\h5_rank_v1"
    r"\masks\membership_daily.parquet"
)
DAILY_RAW = Path(r"D:\CODE\stockdb\export\daily_raw")
QLIB = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_rank_label_audit\qlib_strict_non_st_overlay_v3"
)
UNIVERSES = ("all_a", "csi300", "csi500", "csi1000")
TOTAL_RETURN_CODES = {"csi300": "H00300", "csi500": "H00905", "csi1000": "H00852"}
START = pd.Timestamp("2025-04-01")
END = pd.Timestamp("2026-08-07")


def compound(values: pd.Series) -> float:
    return float((1.0 + values.fillna(0.0)).prod() - 1.0)


def annualized_information_ratio(active: pd.Series, periods: int = 238) -> float:
    std = float(active.std(ddof=1))
    return float(active.mean() / std * math.sqrt(periods)) if std > 0 else math.nan


def load_predictions() -> pd.DataFrame:
    dataset = pads.dataset(MODEL / "prediction_parts", format="parquet")
    expression = (pads.field("date") >= 20250401) & (pads.field("date") <= 20260807)
    frame = dataset.to_table(
        columns=["date", "symbol", "score", "label"], filter=expression
    ).to_pandas()
    return frame.dropna(subset=["score", "label"])


def filtered_predictions(predictions: pd.DataFrame, universe: str) -> pd.DataFrame:
    if universe == "all_a":
        membership = pd.read_parquet(
            ALL_A_MASK,
            filters=[("universe", "==", "all_eligible"), ("date", ">=", 20250401)],
            columns=["date", "instrument"],
        ).rename(columns={"instrument": "symbol"})
        return predictions.merge(membership, on=["date", "symbol"], how="inner")
    membership = pd.read_parquet(
        INDEX_MASK,
        filters=[("universe", "==", universe)],
        columns=["month", "instrument"],
    ).rename(columns={"instrument": "symbol"})
    frame = predictions.copy()
    frame["month"] = pd.to_datetime(frame["date"].astype(str)).dt.strftime("%Y-%m")
    return frame.merge(membership, on=["month", "symbol"], how="inner")


def rank_diagnostics(predictions: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    summaries = []
    daily_frames = []
    for universe in UNIVERSES:
        frame = filtered_predictions(predictions, universe)
        daily = frame.groupby("date", sort=True).apply(
            lambda group: pd.Series(
                {
                    "members": len(group),
                    "rank_ic": group["score"].corr(group["label"], method="spearman"),
                    "top10_mean_label": group.nlargest(10, "score")["label"].mean(),
                    "top10_above_80pct": (group.nlargest(10, "score")["label"] >= 0.8).mean(),
                }
            ),
            include_groups=False,
        ).reset_index()
        daily["universe"] = universe
        daily_frames.append(daily)
        summaries.append(
            {
                "universe": universe,
                "dates": len(daily),
                "members_mean": daily["members"].mean(),
                "members_min": daily["members"].min(),
                "members_max": daily["members"].max(),
                "rank_ic_mean": daily["rank_ic"].mean(),
                "rank_ic_median": daily["rank_ic"].median(),
                "positive_rank_ic_ratio": (daily["rank_ic"] > 0).mean(),
                "top10_mean_global_label_rank": daily["top10_mean_label"].mean(),
                "top10_above_global_80pct_ratio": daily["top10_above_80pct"].mean(),
            }
        )
    return pd.DataFrame(summaries), pd.concat(daily_frames, ignore_index=True)


def fetch_index_total_returns() -> pd.DataFrame:
    frames = []
    for universe, code in TOTAL_RETURN_CODES.items():
        frame = ak.stock_zh_index_hist_csindex(
            symbol=code, start_date="20250331", end_date="20260807"
        )[["日期", "收盘"]].copy()
        frame["date"] = pd.to_datetime(frame.pop("日期"))
        frame = frame.sort_values("date")
        frame["index_return"] = frame["收盘"].pct_change()
        frame["universe"] = universe
        frames.append(frame.loc[frame["date"].between(START, END), ["date", "universe", "index_return"]])
    return pd.concat(frames, ignore_index=True)


def benchmark_diagnostics(index_returns: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    summaries = []
    segments = []
    for universe in UNIVERSES:
        report = pd.read_parquet(ROOT / universe / "portfolio_daily.parquet").reset_index()
        report = report.rename(columns={report.columns[0]: "date"})
        report["date"] = pd.to_datetime(report["date"])
        if universe == "all_a":
            report["own_benchmark_return"] = report["bench"]
            benchmark_name = "dynamic_trainable_equal_weight"
        else:
            own = index_returns.loc[index_returns["universe"] == universe, ["date", "index_return"]]
            report = report.merge(own, on="date", how="left", validate="one_to_one")
            if report["index_return"].isna().any():
                raise RuntimeError(f"Missing total-return index dates for {universe}")
            report["own_benchmark_return"] = report.pop("index_return")
            benchmark_name = TOTAL_RETURN_CODES[universe]
        strategy_return = compound(report["return_after_cost"])
        own_return = compound(report["own_benchmark_return"])
        active = report["return_after_cost"] - report["own_benchmark_return"]
        summaries.append(
            {
                "universe": universe,
                "benchmark": benchmark_name,
                "strategy_total_return": strategy_return,
                "own_benchmark_total_return": own_return,
                "relative_compounded_return": (1.0 + strategy_return) / (1.0 + own_return) - 1.0,
                "active_information_ratio": annualized_information_ratio(active),
                "active_positive_day_ratio": float((active > 0).mean()),
            }
        )
        report["segment"] = np.where(report["date"].dt.year == 2025, "2025-04_to_12", "2026-01_to_08")
        for segment, group in report.groupby("segment", sort=True):
            strategy = compound(group["return_after_cost"])
            benchmark = compound(group["own_benchmark_return"])
            segments.append(
                {
                    "universe": universe,
                    "segment": segment,
                    "days": len(group),
                    "strategy_return": strategy,
                    "own_benchmark_return": benchmark,
                    "relative_compounded_return": (1 + strategy) / (1 + benchmark) - 1,
                }
            )
    return pd.DataFrame(summaries), pd.DataFrame(segments)


def trade_frame() -> pd.DataFrame:
    rows = []
    for universe in UNIVERSES:
        indicator = pd.read_pickle(ROOT / universe / "trade_indicators.pkl")["1day"][1]
        for date, order_indicator in indicator.order_indicator_his.items():
            data = order_indicator.data
            deal = data["deal_amount"].to_dict()
            direction = data["trade_dir"].to_dict()
            value = data["trade_value"].to_dict()
            fulfill = data["ffr"].to_dict()
            for symbol, amount in deal.items():
                rows.append(
                    {
                        "universe": universe,
                        "date": pd.Timestamp(date),
                        "date_int": int(pd.Timestamp(date).strftime("%Y%m%d")),
                        "symbol": symbol,
                        "code": symbol[2:],
                        "amount": float(amount),
                        "direction": float(direction[symbol]),
                        "value": float(value[symbol]),
                        "ffr": float(fulfill[symbol]),
                    }
                )
    return pd.DataFrame(rows)


def trade_diagnostics(trades: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    import qlib
    from qlib.config import REG_CN
    from qlib.data import D

    qlib.init(provider_uri=str(QLIB), region=REG_CN, kernels=1)
    liquidity = D.features(
        sorted(trades["symbol"].unique()),
        ["$amount"],
        start_time=trades["date"].min(),
        end_time=trades["date"].max(),
        freq="day",
    ).rename(columns={"$amount": "daily_amount"}).reset_index()
    trades = trades.merge(
        liquidity,
        left_on=["symbol", "date"],
        right_on=["instrument", "datetime"],
        how="left",
    ).drop(columns=["instrument", "datetime"])
    trades["participation"] = trades["value"].abs() / trades["daily_amount"]

    parquet_glob = (DAILY_RAW / "year=*" / "*.parquet").as_posix()
    keys = trades[["date_int", "code"]].drop_duplicates().rename(columns={"date_int": "date"})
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
    trades = trades.merge(
        raw, left_on=["date_int", "code"], right_on=["date", "code"], how="left"
    ).drop(columns=["date_y"]).rename(columns={"date_x": "date"})
    # ``name`` may be the security's latest name copied onto historical rows;
    # use the date-specific flag for a point-in-time historical trade audit.
    trades["forbidden_st_or_delisting"] = trades["is_st"].fillna(True).astype(bool)

    summaries = []
    for universe, frame in trades.groupby("universe", sort=False):
        buys = frame.loc[frame["direction"] == 1.0]
        participation = buys["participation"].replace([np.inf, -np.inf], np.nan).dropna()
        summaries.append(
            {
                "universe": universe,
                "transactions": len(frame),
                "buy_transactions": len(buys),
                "all_recorded_orders_fully_filled": bool((frame["ffr"] == 1.0).all()),
                "forbidden_buys": int(buys["forbidden_st_or_delisting"].sum()),
                "participation_p50": participation.quantile(0.50),
                "participation_p95": participation.quantile(0.95),
                "participation_p99": participation.quantile(0.99),
                "participation_max": participation.max(),
                "buys_above_1pct_daily_amount": int((participation > 0.01).sum()),
                "buys_above_5pct_daily_amount": int((participation > 0.05).sum()),
            }
        )
    return pd.DataFrame(summaries), trades


def main() -> int:
    predictions = load_predictions()
    rank_summary, rank_daily = rank_diagnostics(predictions)
    index_returns = fetch_index_total_returns()
    benchmark_summary, segment_summary = benchmark_diagnostics(index_returns)
    trades = trade_frame()
    trade_summary, trades = trade_diagnostics(trades)

    rank_summary.to_csv(ROOT / "rank_diagnostics.csv", index=False)
    rank_daily.to_parquet(ROOT / "rank_diagnostics_daily.parquet", index=False, compression="zstd")
    index_returns.to_parquet(ROOT / "index_total_return_daily.parquet", index=False, compression="zstd")
    benchmark_summary.to_csv(ROOT / "benchmark_comparison.csv", index=False)
    segment_summary.to_csv(ROOT / "segment_comparison.csv", index=False)
    trade_summary.to_csv(ROOT / "capacity_and_st_audit.csv", index=False)
    trades.to_parquet(ROOT / "trades_audited.parquet", index=False, compression="zstd")
    audit = {
        "status": "complete",
        "start": START.strftime("%Y-%m-%d"),
        "end": END.strftime("%Y-%m-%d"),
        "rank": rank_summary.to_dict("records"),
        "benchmark": benchmark_summary.to_dict("records"),
        "segments": segment_summary.to_dict("records"),
        "trades": trade_summary.to_dict("records"),
    }
    (ROOT / "audit.json").write_text(
        json.dumps(audit, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print("RANK\n", rank_summary.to_string(index=False), flush=True)
    print("BENCHMARK\n", benchmark_summary.to_string(index=False), flush=True)
    print("SEGMENTS\n", segment_summary.to_string(index=False), flush=True)
    print("TRADES\n", trade_summary.to_string(index=False), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
