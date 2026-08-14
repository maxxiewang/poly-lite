from __future__ import annotations

import copy
import json
import sys
from pathlib import Path

import pandas as pd


WORKSPACE = Path(r"D:\CODE\poly-lite\stocks")
STOCKDB_SCRIPTS = Path(r"D:\CODE\stockdb\scripts")
if str(STOCKDB_SCRIPTS) not in sys.path:
    sys.path.insert(0, str(STOCKDB_SCRIPTS))

from backtest_alpha158_topk import load_signal, summarise_report  # noqa: E402


QLIB_DIR = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_rank_label_audit\qlib_strict_non_st_overlay_v3"
)
MODEL_RUN = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_rank_label_audit\h5_v1\seasoned_model_run"
)
INDUSTRY = Path(
    r"D:\CODE\stockdb\reference_data\sw_industry\sw_l1_membership_intervals_research_symbols.parquet"
)
OUTPUT = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_industry_constraint\continuous_baseline_vs_cap2"
)


def strategy_config(signal: pd.Series, cap: int | None, diagnostics: Path) -> dict:
    constrained = cap is not None
    return {
        "class": (
            "IndustryConstrainedStrictNonStPeriodicTopkDropoutStrategy"
            if constrained
            else "StrictNonStPeriodicTopkDropoutStrategy"
        ),
        "module_path": (
            "industry_constrained_topk_strategy"
            if constrained
            else "periodic_topk_strategy"
        ),
        "kwargs": {
            "signal": signal,
            "topk": 10,
            "n_drop": 2,
            "hold_thresh": 1,
            "risk_degree": 0.95,
            "only_tradable": True,
            "forbid_all_trade_at_limit": True,
            "rebalance_weeks": 1,
            "rebalance_days": 0,
            "rebalance_months": 0,
            "rebalance_offset": 0,
            **(
                {
                    "industry_membership_path": str(INDUSTRY),
                    "max_industry_holdings": cap,
                    "industry_diagnostics_path": str(diagnostics),
                }
                if constrained
                else {}
            ),
        },
    }


def carry_account(position) -> tuple[dict, float]:
    account = {"cash": float(position.get_cash())}
    for stock in position.get_stock_list():
        row = position.position[stock]
        account[stock] = {
            "amount": float(row["amount"]),
            "price": float(row["price"]),
            "count_day": int(row.get("count_day", 0)),
        }
    return account, float(position.calculate_value())


def main() -> int:
    if OUTPUT.exists():
        raise SystemExit(f"Output already exists: {OUTPUT}")
    OUTPUT.mkdir(parents=True)

    import qlib
    from qlib.backtest import backtest, get_exchange, get_strategy_executor
    from qlib.backtest.backtest import backtest_loop
    from qlib.config import REG_CN
    from qlib.contrib.evaluate import risk_analysis
    from qlib.data import D

    qlib.init(provider_uri=str(QLIB_DIR), region=REG_CN, kernels=1)
    calendar = pd.DatetimeIndex(D.calendar(freq="day"))
    executor = {
        "class": "SimulatorExecutor",
        "module_path": "qlib.backtest.executor",
        "kwargs": {
            "time_per_step": "day",
            "generate_portfolio_metrics": True,
            "verbose": False,
        },
    }
    periods = {
        2022: (pd.Timestamp("2022-01-01"), pd.Timestamp("2022-12-31")),
        2023: (pd.Timestamp("2023-01-01"), pd.Timestamp("2023-12-31")),
        2024: (pd.Timestamp("2024-01-01"), pd.Timestamp("2024-12-31")),
        2025: (pd.Timestamp("2025-01-01"), pd.Timestamp("2025-12-31")),
        2026: (pd.Timestamp("2026-01-01"), pd.Timestamp("2026-08-07")),
    }
    states = {
        "baseline": {"cap": None, "account": None, "value": 1_000_000.0},
        "cap_2": {"cap": 2, "account": None, "value": 1_000_000.0},
    }
    reports: dict[str, list[pd.DataFrame]] = {name: [] for name in states}
    segment_metrics = []

    for year, (start, requested_end) in periods.items():
        end = min(requested_end, calendar[-2])
        signal, _ = load_signal(MODEL_RUN, start, end)
        signal = signal.loc[(slice(start, end), slice(None))]
        benchmark = sorted(
            D.list_instruments(
                D.instruments("trainable"),
                start_time=start,
                end_time=end,
                as_list=True,
            )
        )
        exchange = get_exchange(
            freq="day",
            start_time=start,
            end_time=end,
            codes=benchmark,
            deal_price="close",
            subscribe_fields=["$paused"],
            limit_threshold=("$change >= $limit_rate", "$change <= (0-$limit_rate)"),
            open_cost=0.0005,
            close_cost=0.0015,
            min_cost=5.0,
        )

        for name, state in states.items():
            output = OUTPUT / name / f"segment_{year}"
            output.mkdir(parents=True)
            strategy = strategy_config(
                signal, state["cap"], output / "industry_decisions.jsonl"
            )
            exchange_kwargs = {"exchange": exchange}
            start_holdings = (
                0
                if state["account"] is None
                else len(state["account"]) - int("cash" in state["account"])
            )
            if state["account"] is None:
                portfolio, indicators = backtest(
                    start_time=start,
                    end_time=end,
                    strategy=strategy,
                    executor=executor,
                    benchmark=benchmark,
                    account=1_000_000.0,
                    exchange_kwargs=exchange_kwargs,
                )
            else:
                trade_strategy, trade_executor = get_strategy_executor(
                    start_time=start,
                    end_time=end,
                    strategy=strategy,
                    executor=executor,
                    benchmark=benchmark,
                    account=copy.deepcopy(state["account"]),
                    exchange_kwargs=exchange_kwargs,
                )
                # Qlib's dict-account constructor treats cash alone as init_cash.
                # For a carried portfolio the correct denominator is prior total NAV.
                trade_executor.trade_account.init_cash = float(state["value"])
                portfolio, indicators = backtest_loop(
                    start, end, trade_strategy, trade_executor
                )

            report, positions = portfolio["1day"]
            raw_report = report.copy()
            metrics, report = summarise_report(report, risk_analysis)
            last_position = positions[max(positions)]
            account, end_value = carry_account(last_position)
            start_value = float(state["value"])
            state["account"] = account
            state["value"] = end_value
            reports[name].append(raw_report)
            segment_metrics.append(
                {
                    "strategy": name,
                    "year": year,
                    "start_value": start_value,
                    "end_value": end_value,
                    "account_return": end_value / start_value - 1.0,
                    "reported_return": metrics["total_return_after_cost"],
                    "return_reconciliation_error": (
                        end_value / start_value - 1.0
                        - metrics["total_return_after_cost"]
                    ),
                    "start_holdings": start_holdings,
                    "end_holdings": len(last_position.get_stock_list()),
                }
            )
            report.to_parquet(output / "portfolio_daily.parquet", compression="zstd")
            pd.to_pickle(positions, output / "positions.pkl")
            pd.to_pickle(indicators, output / "trade_indicators.pkl")
            (output / "metrics.json").write_text(
                json.dumps(segment_metrics[-1], ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
            print(
                json.dumps(
                    {
                        "year": year,
                        "strategy": name,
                        "end_value": end_value,
                        "return": end_value / start_value - 1.0,
                    }
                ),
                flush=True,
            )

    continuous_summary = []
    for name, parts in reports.items():
        report = pd.concat(parts).sort_index()
        if report.index.duplicated().any():
            raise RuntimeError(f"duplicate continuous report dates for {name}")
        metrics, report = summarise_report(report, risk_analysis)
        metrics.update(
            {
                "strategy": name,
                "continuous_account": True,
                "start": "2022-01-01",
                "end": "2026-08-07",
                "industry_cap": states[name]["cap"],
                "final_account_value": states[name]["value"],
                "account_total_return": states[name]["value"] / 1_000_000.0 - 1.0,
                "return_reconciliation_error": (
                    states[name]["value"] / 1_000_000.0
                    - 1.0
                    - metrics["total_return_after_cost"]
                ),
            }
        )
        output = OUTPUT / name
        report.to_parquet(output / "portfolio_daily_continuous.parquet", compression="zstd")
        report.to_csv(output / "portfolio_daily_continuous.csv", index_label="date")
        (output / "metrics_continuous.json").write_text(
            json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        continuous_summary.append(metrics)

    (OUTPUT / "segment_reconciliation.json").write_text(
        json.dumps(segment_metrics, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (OUTPUT / "continuous_summary.json").write_text(
        json.dumps(continuous_summary, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
