#!/usr/bin/env python3
"""Audit the Alpha158 H5 cross-sectional rank-label walk-forward result."""

from __future__ import annotations

import argparse
import json
import math
import os
import shutil
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import pyarrow.dataset as pads


DEFAULT_MODEL_RUN = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_label_ablation\h5_v1"
    r"\cross_sectional_percentile_rank_raw"
)
DEFAULT_QLIB_DIR = Path(r"D:\CODE\stockdb\export\qlib_bin")
DEFAULT_OUTPUT = Path(r"D:\CODE\stockdb\artifacts\alpha158_rank_label_audit\h5_v1")


def board(symbol: str) -> str:
    if symbol.startswith("BJ"):
        return "BJ"
    if symbol.startswith("SH688"):
        return "STAR"
    if symbol.startswith(("SZ300", "SZ301")):
        return "CHINEXT"
    return "MAIN"


def stitched(backtests: list[dict[str, Any]]) -> dict[str, float]:
    days = sum(int(item["days"]) for item in backtests)
    strategy = math.prod(1.0 + float(item["total_return_after_cost"]) for item in backtests) - 1.0
    benchmark = math.prod(1.0 + float(item["benchmark_total_return"]) for item in backtests) - 1.0
    return {
        "trading_days": days,
        "strategy_total_return_after_cost": strategy,
        "benchmark_total_return": benchmark,
        "strategy_cagr": (1.0 + strategy) ** (238.0 / days) - 1.0,
        "benchmark_cagr": (1.0 + benchmark) ** (238.0 / days) - 1.0,
        "relative_total_return": (1.0 + strategy) / (1.0 + benchmark) - 1.0,
    }


def active_dates(qlib_dir: Path, minimum_observations: int) -> pd.DataFrame:
    calendar = pd.to_datetime(
        (qlib_dir / "calendars" / "day.txt").read_text(encoding="utf-8").splitlines()
    )
    rows = []
    for directory in sorted((qlib_dir / "features").iterdir()):
        path = directory / "paused.day.bin"
        if not path.exists():
            continue
        payload = np.fromfile(path, dtype="<f4")
        start = int(payload[0])
        eligible = np.flatnonzero(payload[1:] == 0)
        if len(eligible) >= minimum_observations:
            first_eligible = calendar[start + eligible[0]]
            seasoned = calendar[start + eligible[minimum_observations - 1]]
            rows.append((directory.name.upper(), first_eligible, seasoned, len(eligible)))
    return pd.DataFrame(
        rows, columns=["symbol", "first_eligible_date", "seasoned_date", "eligible_observations"]
    )


def link_model_metadata(model_run: Path, audit_run: Path) -> None:
    audit_run.mkdir(parents=True)
    for name in ("config.json", "metrics.json"):
        source = model_run / name
        target = audit_run / name
        try:
            os.link(source, target)
        except OSError:
            shutil.copy2(source, target)


def filtered_predictions(
    model_run: Path, audit_run: Path, seasoning: pd.DataFrame
) -> dict[str, int]:
    source = pads.dataset(model_run / "prediction_parts", format="parquet").to_table().to_pandas()
    source["datetime"] = pd.to_datetime(source["date"].astype(str), format="%Y%m%d")
    filtered = source.merge(seasoning[["symbol", "seasoned_date"]], on="symbol", how="inner")
    removed = filtered[filtered["datetime"] < filtered["seasoned_date"]]
    filtered = filtered[filtered["datetime"] >= filtered["seasoned_date"]]
    root = audit_run / "prediction_parts"
    root.mkdir()
    for year, group in filtered.groupby(filtered["datetime"].dt.year, sort=True):
        group.drop(columns=["datetime", "seasoned_date"]).to_parquet(
            root / f"test_{year}.parquet", index=False, compression="zstd"
        )
    return {
        "source_prediction_rows": int(len(source)),
        "filtered_prediction_rows": int(len(filtered)),
        "removed_pre_120_prediction_rows": int(len(removed)),
        "removed_symbols": int(removed["symbol"].nunique()),
    }


def collect_original_metrics(model_run: Path) -> tuple[list[dict[str, Any]], pd.DataFrame]:
    metrics = []
    daily = []
    for path in sorted((model_run / "backtests").glob("test_*")):
        metrics.append(json.loads((path / "metrics.json").read_text(encoding="utf-8")))
        frame = pd.read_parquet(path / "portfolio_daily.parquet")
        frame["fold"] = path.name
        daily.append(frame.reset_index())
    return metrics, pd.concat(daily, ignore_index=True)


def holdings_and_trades(model_run: Path) -> tuple[pd.DataFrame, pd.DataFrame]:
    holdings = []
    trades = []
    for path in sorted((model_run / "backtests").glob("test_*")):
        for date, position in pd.read_pickle(path / "positions.pkl").items():
            for symbol in position.get_stock_list():
                record = position.position[symbol]
                weight = record.get("weight")
                if weight is None:
                    weight = record["amount"] * record["price"] / record["now_account_value"]
                holdings.append((date, symbol, board(symbol), float(weight)))
        indicator = pd.read_pickle(path / "trade_indicators.pkl")["1day"][1]
        for date, order_indicator in indicator.order_indicator_his.items():
            data = order_indicator.data
            deal = data["deal_amount"].to_dict()
            if not deal:
                continue
            direction = data["trade_dir"].to_dict()
            value = data["trade_value"].to_dict()
            cost = data["trade_cost"].to_dict()
            fulfill = data["ffr"].to_dict()
            for symbol, amount in deal.items():
                trades.append(
                    (
                        date,
                        symbol,
                        board(symbol),
                        float(amount),
                        float(direction[symbol]),
                        float(value[symbol]),
                        float(cost[symbol]),
                        float(fulfill[symbol]),
                    )
                )
    return (
        pd.DataFrame(holdings, columns=["date", "symbol", "board", "weight"]),
        pd.DataFrame(
            trades,
            columns=["date", "symbol", "board", "amount", "direction", "value", "cost", "ffr"],
        ),
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-run", type=Path, default=DEFAULT_MODEL_RUN)
    parser.add_argument("--qlib-dir", type=Path, default=DEFAULT_QLIB_DIR)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--minimum-observations", type=int, default=120)
    args = parser.parse_args()
    model_run = args.model_run.resolve()
    qlib_dir = args.qlib_dir.resolve()
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists: {output}")
    output.mkdir(parents=True)

    seasoning = active_dates(qlib_dir, args.minimum_observations)
    seasoning.to_parquet(output / "point_in_time_seasoning.parquet", index=False, compression="zstd")
    audit_run = output / "seasoned_model_run"
    link_model_metadata(model_run, audit_run)
    prediction_audit = filtered_predictions(model_run, audit_run, seasoning)

    original_metrics, original_daily = collect_original_metrics(model_run)
    holdings, trades = holdings_and_trades(model_run)
    holdings = holdings.merge(seasoning[["symbol", "seasoned_date"]], on="symbol", how="left")
    holdings["pre_120"] = holdings["date"] < holdings["seasoned_date"]

    import qlib
    from qlib.config import REG_CN
    from qlib.data import D

    qlib.init(provider_uri=str(qlib_dir), region=REG_CN, kernels=1)
    liquidity = D.features(
        sorted(trades["symbol"].unique()),
        ["$amount"],
        start_time=trades["date"].min(),
        end_time=trades["date"].max(),
        freq="day",
    ).rename(columns={"$amount": "daily_amount"}).reset_index()
    trades = trades.merge(
        liquidity, left_on=["symbol", "date"], right_on=["instrument", "datetime"], how="left"
    ).drop(columns=["instrument", "datetime"])
    trades["participation"] = trades["value"].abs() / trades["daily_amount"]
    trades.to_parquet(output / "trades_audited.parquet", index=False, compression="zstd")
    holdings.to_parquet(output / "holdings_audited.parquet", index=False, compression="zstd")

    nav_checks = []
    for path in sorted((model_run / "backtests").glob("test_*")):
        positions = pd.read_pickle(path / "positions.pkl")
        report = pd.read_parquet(path / "portfolio_daily.parquet")
        for date, position in positions.items():
            reconstructed = position.get_cash() + sum(
                position.get_stock_amount(symbol) * position.get_stock_price(symbol)
                for symbol in position.get_stock_list()
            )
            nav_checks.append(
                abs(reconstructed - float(position.position["now_account_value"]))
            )
        account_return = report["account"].pct_change()
        reported_return = report["return"] - report["cost"]
        nav_checks.extend((account_return - reported_return).dropna().abs().tolist())

    board_weight = (
        holdings.groupby(["date", "board"], observed=True)["weight"]
        .sum()
        .unstack(fill_value=0)
        .mean()
        .to_dict()
    )
    participation = trades["participation"].replace([np.inf, -np.inf], np.nan).dropna()
    recorded_ffr = trades["ffr"].dropna()
    audit = {
        "status": "awaiting_seasoned_backtest",
        "model_run": str(model_run),
        "label_definition": json.loads((model_run / "config.json").read_text(encoding="utf-8"))[
            "label_definition"
        ],
        "original_stitched": stitched(original_metrics),
        "time_alignment": {
            "signal_date": "T close with Alpha158 data available through T",
            "execution_date": "T+1 close; Qlib strategy requests signal with shift=1",
            "label_window": "T+1 close to T+6 close (five close-to-close returns)",
            "purged_walk_forward": True,
        },
        "point_in_time_universe": {
            **prediction_audit,
            "held_stock_days_before_120": int(holdings["pre_120"].sum()),
            "total_held_stock_days": int(len(holdings)),
            "unique_pre_120_held_symbols": int(holdings.loc[holdings["pre_120"], "symbol"].nunique()),
        },
        "implementation": {
            "maximum_nav_reconciliation_error": float(max(nav_checks)),
            "transactions": int(len(trades)),
            "transactions_with_recorded_fill_rate": int(len(recorded_ffr)),
            "transactions_without_recorded_fill_rate": int(trades["ffr"].isna().sum()),
            "all_recorded_orders_fully_filled": bool((recorded_ffr == 1.0).all()),
            "average_portfolio_weight_by_board": board_weight,
            "participation_rate_p50": float(participation.quantile(0.50)),
            "participation_rate_p95": float(participation.quantile(0.95)),
            "participation_rate_max": float(participation.max()),
            "transactions_above_1pct_daily_amount": int((participation > 0.01).sum()),
            "transactions_above_5pct_daily_amount": int((participation > 0.05).sum()),
        },
        "known_limitations": [
            "No volume-participation limit or market-impact/slippage model; close-price fills are optimistic for illiquid orders.",
            "Board-aware limit_rate handles main/STAR/ChiNext but treats Beijing stocks as 9.5%; IPO no-limit windows and historical special exceptions are not encoded.",
            "ST rows are excluded, which is an intentional research-universe choice but can prevent modeling forced ST liquidation risk.",
        ],
    }
    (output / "audit_intermediate.json").write_text(
        json.dumps(audit, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    original_daily.to_parquet(output / "original_portfolio_daily.parquet", index=False, compression="zstd")
    print(json.dumps(audit, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
