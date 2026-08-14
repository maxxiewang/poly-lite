from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import pandas as pd


STOCKDB_SCRIPTS = Path(__file__).resolve().parent / "scripts"
if str(STOCKDB_SCRIPTS) not in sys.path:
    sys.path.insert(0, str(STOCKDB_SCRIPTS))

from backtest_alpha158_topk import load_signal, summarise_report  # noqa: E402


def parse_caps(value: str) -> list[int]:
    caps = [int(item) for item in value.split(",") if item.strip()]
    if not caps or any(cap <= 0 for cap in caps) or len(caps) != len(set(caps)):
        raise argparse.ArgumentTypeError("caps must be unique positive integers")
    return caps


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Compare SW L1 portfolio count caps with one shared Qlib exchange."
    )
    parser.add_argument("--qlib-dir", type=Path, required=True)
    parser.add_argument("--model-run", type=Path, required=True)
    parser.add_argument("--industry-membership", type=Path, required=True)
    parser.add_argument("--output-root", type=Path, required=True)
    parser.add_argument("--caps", type=parse_caps, default=[4, 3, 2])
    parser.add_argument("--include-baseline", action="store_true")
    parser.add_argument("--start", required=True)
    parser.add_argument("--end", required=True)
    parser.add_argument("--topk", type=int, default=10)
    parser.add_argument("--n-drop", type=int, default=2)
    parser.add_argument("--hold-thresh", type=int, default=1)
    parser.add_argument("--account", type=float, default=1_000_000)
    parser.add_argument("--risk-degree", type=float, default=0.95)
    parser.add_argument("--open-cost", type=float, default=0.0005)
    parser.add_argument("--close-cost", type=float, default=0.0015)
    parser.add_argument("--min-cost", type=float, default=5.0)
    args = parser.parse_args()

    if args.topk <= 0 or not 0 < args.n_drop <= args.topk:
        raise SystemExit("topk/n-drop are invalid")
    if args.hold_thresh < 0 or max(args.caps) > args.topk:
        raise SystemExit("hold-thresh or caps are invalid")
    if not args.industry_membership.is_file():
        raise SystemExit(f"Missing membership file: {args.industry_membership}")

    import qlib
    from qlib.backtest import backtest, get_exchange
    from qlib.config import REG_CN
    from qlib.contrib.evaluate import risk_analysis
    from qlib.data import D

    qlib.init(provider_uri=str(args.qlib_dir.resolve()), region=REG_CN, kernels=1)
    requested_start = pd.Timestamp(args.start)
    requested_end = pd.Timestamp(args.end)
    signal, model_config = load_signal(
        args.model_run.resolve(), requested_start, requested_end
    )
    calendar = pd.DatetimeIndex(D.calendar(freq="day"))
    # Match the formal single-run backtester exactly: the requested natural
    # period defines the account calendar even though signals only exist on
    # trading days inside it.
    start = requested_start
    end = min(requested_end, calendar[-2])
    if start >= end:
        raise SystemExit("backtest start must be before end")
    signal = signal.loc[(slice(start, end), slice(None))]
    benchmark = sorted(
        D.list_instruments(
            D.instruments("trainable"), start_time=start, end_time=end, as_list=True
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
        open_cost=args.open_cost,
        close_cost=args.close_cost,
        min_cost=args.min_cost,
    )
    executor = {
        "class": "SimulatorExecutor",
        "module_path": "qlib.backtest.executor",
        "kwargs": {
            "time_per_step": "day",
            "generate_portfolio_metrics": True,
            "verbose": False,
        },
    }

    variants: list[tuple[str, int | None]] = []
    if args.include_baseline:
        variants.append(("baseline", None))
    variants.extend((f"cap_{cap}", cap) for cap in args.caps)
    summary = []
    for name, cap in variants:
        output = args.output_root.resolve() / name
        metrics_path = output / "metrics.json"
        if metrics_path.exists():
            metrics = json.loads(metrics_path.read_text(encoding="utf-8"))
            summary.append(metrics)
            print(json.dumps({"run": name, "status": "reused"}), flush=True)
            continue
        if output.exists():
            raise SystemExit(f"Incomplete output already exists: {output}")
        output.mkdir(parents=True)
        constrained = cap is not None
        strategy = {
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
                "topk": args.topk,
                "n_drop": args.n_drop,
                "hold_thresh": args.hold_thresh,
                "risk_degree": args.risk_degree,
                "only_tradable": True,
                "forbid_all_trade_at_limit": True,
                "rebalance_weeks": 1,
                "rebalance_days": 0,
                "rebalance_months": 0,
                "rebalance_offset": 0,
                **(
                    {
                        "industry_membership_path": str(
                            args.industry_membership.resolve()
                        ),
                        "max_industry_holdings": cap,
                        "industry_diagnostics_path": str(
                            output / "industry_decisions.jsonl"
                        ),
                    }
                    if constrained
                    else {}
                ),
            },
        }
        portfolio, indicators = backtest(
            start_time=start,
            end_time=end,
            strategy=strategy,
            executor=executor,
            benchmark=benchmark,
            account=args.account,
            exchange_kwargs={"exchange": exchange},
        )
        report, positions = portfolio["1day"]
        metrics, report = summarise_report(report, risk_analysis)
        metrics.update(
            {
                "run": name,
                "start": start.strftime("%Y-%m-%d"),
                "end": end.strftime("%Y-%m-%d"),
                "signal_symbols": int(
                    signal.index.get_level_values("instrument").nunique()
                ),
                "benchmark_symbols": len(benchmark),
                "topk": args.topk,
                "n_drop": args.n_drop,
                "hold_thresh": args.hold_thresh,
                "rebalance": "weekly",
                "initial_account": args.account,
                "risk_degree": args.risk_degree,
                "open_cost": args.open_cost,
                "close_cost": args.close_cost,
                "min_cost": args.min_cost,
                "limit_mode": "board-aware",
                "deal_price": "close",
                "non_st_enforced": True,
                "st_policy": "dynamic_exclude_and_force_exit_first_legal_trade_day",
                "model_run": str(args.model_run.resolve()),
                "eligibility_rule": model_config["eligibility_rule"],
                "shared_exchange_matrix": True,
                "industry_constraint": {
                    "enabled": constrained,
                    "classification": "申万一级历史行业",
                    "membership_path": (
                        str(args.industry_membership.resolve()) if constrained else None
                    ),
                    "max_holdings_per_industry": cap,
                    "effective_date": "signal_date",
                    "constraint_type": "portfolio_holding_count_cap",
                },
            }
        )
        report.to_parquet(output / "portfolio_daily.parquet", compression="zstd")
        report.to_csv(output / "portfolio_daily.csv", index_label="date")
        pd.to_pickle(positions, output / "positions.pkl")
        pd.to_pickle(indicators, output / "trade_indicators.pkl")
        metrics_path.write_text(
            json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        summary.append(metrics)
        print(
            json.dumps(
                {
                    "run": name,
                    "return": metrics["total_return_after_cost"],
                    "max_drawdown": metrics["absolute"]["max_drawdown"],
                },
                ensure_ascii=False,
            ),
            flush=True,
        )

    (args.output_root.resolve() / "matrix_summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
