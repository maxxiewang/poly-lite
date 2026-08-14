from __future__ import annotations

import argparse
import json
from pathlib import Path

import pandas as pd

from check_alpha158_industry_shadow import maturity_status, read_calendar


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Evaluate a frozen industry shadow decision after its full H5 horizon."
    )
    parser.add_argument("--shadow-run", type=Path, required=True)
    parser.add_argument("--qlib-dir", type=Path, required=True)
    parser.add_argument("--horizon", type=int, default=5)
    parser.add_argument("--output", type=Path)
    return parser.parse_args()


def position_value(cash: float, holdings: dict[str, float], prices: dict[str, float]) -> float:
    missing = sorted(set(holdings) - set(prices))
    if missing:
        raise ValueError(f"Missing valuation prices: {missing}")
    return float(cash + sum(float(amount) * float(prices[symbol]) for symbol, amount in holdings.items()))


def maturity_prices(
    qlib_dir: Path,
    instruments: list[str],
    trade_date: pd.Timestamp,
    maturity_date: pd.Timestamp,
    fallback: dict[str, float],
) -> tuple[dict[str, float], dict[str, str]]:
    import qlib
    from qlib.config import REG_CN
    from qlib.data import D

    qlib.init(provider_uri=str(qlib_dir.resolve()), region=REG_CN, kernels=1)
    frame = D.features(
        instruments,
        ["$close"],
        start_time=trade_date,
        end_time=maturity_date,
        freq="day",
    ).iloc[:, 0]
    prices: dict[str, float] = {}
    price_dates: dict[str, str] = {}
    for instrument in instruments:
        try:
            series = frame.xs(instrument, level="instrument").dropna()
        except KeyError:
            series = pd.Series(dtype="float64")
        series = series.loc[series.index <= maturity_date]
        if series.empty:
            prices[instrument] = float(fallback[instrument])
            price_dates[instrument] = trade_date.strftime("%Y-%m-%d") + " (fallback)"
        else:
            prices[instrument] = float(series.iloc[-1])
            price_dates[instrument] = pd.Timestamp(series.index[-1]).strftime("%Y-%m-%d")
    return prices, price_dates


def main() -> int:
    args = parse_args()
    summary = json.loads((args.shadow_run / "summary.json").read_text(encoding="utf-8"))
    trade_dates = {run["trade_date"] for run in summary["runs"]}
    if len(trade_dates) != 1:
        raise SystemExit(f"Expected one common trade date, got {sorted(trade_dates)}")
    trade_date = pd.Timestamp(next(iter(trade_dates)))
    status = maturity_status(
        read_calendar(args.qlib_dir / "calendars" / "day.txt"),
        trade_date,
        args.horizon,
    )
    output = args.output or (args.shadow_run / "h5_outcome.json")
    if status["status"] != "ready_for_h5_evaluation":
        pending = {
            **status,
            "shadow_run": str(args.shadow_run.resolve()),
            "result": None,
            "interpretation": "No partial-period return is reported as an H5 result.",
        }
        output.write_text(json.dumps(pending, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps(pending, ensure_ascii=False, indent=2))
        return 0

    maturity_date = pd.Timestamp(status["maturity_date"])
    results = []
    for run in summary["runs"]:
        strategy = run["strategy"]
        positions = pd.read_pickle(args.shadow_run / strategy / "positions.pkl")
        position = positions[max(positions)]
        instruments = sorted(position.get_stock_list())
        holdings = {
            instrument: float(position.position[instrument]["amount"])
            for instrument in instruments
        }
        fallback = {
            instrument: float(position.position[instrument]["price"])
            for instrument in instruments
        }
        prices, price_dates = maturity_prices(
            args.qlib_dir, instruments, trade_date, maturity_date, fallback
        )
        start_value = float(position.calculate_value())
        end_value = position_value(float(position.get_cash()), holdings, prices)
        results.append(
            {
                "strategy": strategy,
                "industry_cap": run["industry_cap"],
                "trade_date": trade_date.strftime("%Y-%m-%d"),
                "maturity_date": maturity_date.strftime("%Y-%m-%d"),
                "post_trade_start_value": start_value,
                "maturity_value": end_value,
                "h5_post_trade_return": end_value / start_value - 1.0,
                "holdings": instruments,
                "valuation_price_dates": price_dates,
                "fallback_price_count": sum("fallback" in value for value in price_dates.values()),
            }
        )
    by_name = {item["strategy"]: item for item in results}
    payload = {
        **status,
        "shadow_run": str(args.shadow_run.resolve()),
        "valuation": "fixed post-trade holdings marked from execution close to H5 maturity close",
        "results": results,
        "cap_2_minus_baseline_h5_return": (
            by_name["cap_2"]["h5_post_trade_return"]
            - by_name["baseline"]["h5_post_trade_return"]
        ),
    }
    output.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
