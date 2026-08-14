from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

import numpy as np
import pandas as pd


STOCKDB_SCRIPTS = Path(__file__).resolve().parent / "scripts"
if str(STOCKDB_SCRIPTS) not in sys.path:
    sys.path.insert(0, str(STOCKDB_SCRIPTS))

from industry_constrained_topk_strategy import IndustryMembershipResolver  # noqa: E402


def position_audit(path: Path, resolver, cap: int) -> dict:
    positions = pd.read_pickle(path)
    maximum_counts = []
    maximum_weights = []
    violating_dates = []
    unmapped = []
    for date, position in positions.items():
        counts: Counter = Counter()
        weights: Counter = Counter()
        for stock in position.get_stock_list():
            membership = resolver.resolve(stock, date)
            if membership is None:
                unmapped.append({"date": str(pd.Timestamp(date).date()), "stock": stock})
                continue
            counts[membership[0]] += 1
            weights[membership[0]] += position.position[stock].get("weight", 0.0)
        maximum = max(counts.values(), default=0)
        maximum_counts.append(maximum)
        maximum_weights.append(max(weights.values(), default=0.0))
        if maximum > cap:
            violating_dates.append(str(pd.Timestamp(date).date()))
    return {
        "holding_days": len(maximum_counts),
        "maximum_industry_count": max(maximum_counts, default=0),
        "mean_daily_maximum_industry_count": float(np.mean(maximum_counts)),
        "mean_daily_maximum_industry_weight": float(np.mean(maximum_weights)),
        "maximum_daily_industry_weight": max(maximum_weights, default=0.0),
        "violation_days": len(violating_dates),
        "violating_dates": violating_dates,
        "unmapped_position_rows": len(unmapped),
        "unmapped_positions": unmapped,
    }


def decision_audit(path: Path) -> dict:
    records = [
        json.loads(line)
        for line in path.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    ranks = [
        rank
        for record in records
        for rank in record.get("buy_ranks", [])
        if rank is not None
    ]
    return {
        "scheduled_rebalances": len(records),
        "industry_interventions": sum(record["intervened"] for record in records),
        "intervention_rate": (
            sum(record["intervened"] for record in records) / len(records)
            if records
            else 0.0
        ),
        "buy_count": len(ranks),
        "mean_buy_rank": float(np.mean(ranks)) if ranks else None,
        "median_buy_rank": float(np.median(ranks)) if ranks else None,
        "p90_buy_rank": float(np.quantile(ranks, 0.90)) if ranks else None,
        "maximum_buy_rank": max(ranks, default=None),
    }


def baseline_metrics(root: Path, year: int) -> dict:
    return json.loads(
        (root / f"test_{year}" / "metrics.json").read_text(encoding="utf-8")
    )


def strategy_row(year: int, cap: int | None, metrics: dict, audit: dict | None) -> dict:
    extended = metrics["extended"]
    return {
        "year": year,
        "strategy": "baseline" if cap is None else f"cap_{cap}",
        "cap": cap,
        "days": metrics["days"],
        "total_return": metrics["total_return_after_cost"],
        "cagr": extended["cagr"],
        "max_drawdown": extended["max_drawdown"],
        "sharpe": extended["sharpe_ratio"],
        "cost_rate": metrics["total_cost_rate"],
        "daily_turnover": metrics["average_daily_turnover_rate"],
        **(audit or {}),
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--formal-root", type=Path, required=True)
    parser.add_argument("--baseline-root", type=Path, required=True)
    parser.add_argument("--industry-membership", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    resolver = IndustryMembershipResolver(args.industry_membership)
    rows = []
    detail = []
    for year in (2022, 2023, 2024, 2025, 2026):
        base = baseline_metrics(args.baseline_root, year)
        rows.append(strategy_row(year, None, base, None))
        for cap in (4, 3, 2):
            run = args.formal_root / f"test_{year}" / f"cap_{cap}"
            metrics = json.loads((run / "metrics.json").read_text(encoding="utf-8"))
            positions = position_audit(run / "positions.pkl", resolver, cap)
            decisions = decision_audit(run / "industry_decisions.jsonl")
            audit = {**positions, **decisions}
            rows.append(strategy_row(year, cap, metrics, audit))
            detail.append({"year": year, "cap": cap, **audit})

    frame = pd.DataFrame(rows)
    args.output.mkdir(parents=True, exist_ok=True)
    frame.to_csv(args.output / "annual_comparison.csv", index=False, encoding="utf-8-sig")
    frame.to_parquet(args.output / "annual_comparison.parquet", index=False)

    stitched = []
    for strategy, group in frame.groupby("strategy", sort=False):
        complete = group.sort_values("year")
        full_years = complete[complete["year"] <= 2025]
        nav_2022_2025 = float(np.prod(1.0 + full_years["total_return"]))
        nav_through_2026 = float(np.prod(1.0 + complete["total_return"]))
        stitched.append(
            {
                "strategy": strategy,
                "total_return_2022_2025": nav_2022_2025 - 1.0,
                "geometric_annual_return_2022_2025": nav_2022_2025 ** (1 / 4) - 1.0,
                "total_return_through_2026_08_07": nav_through_2026 - 1.0,
                "mean_annual_max_drawdown": float(complete["max_drawdown"].mean()),
                "worst_annual_max_drawdown": float(complete["max_drawdown"].min()),
                "mean_annual_sharpe": float(complete["sharpe"].mean()),
                "total_industry_interventions": (
                    int(complete["industry_interventions"].fillna(0).sum())
                    if "industry_interventions" in complete
                    else 0
                ),
                "total_violation_days": (
                    int(complete["violation_days"].fillna(0).sum())
                    if "violation_days" in complete
                    else 0
                ),
            }
        )
    stitched_frame = pd.DataFrame(stitched)
    stitched_frame.to_csv(
        args.output / "stitched_summary.csv", index=False, encoding="utf-8-sig"
    )
    (args.output / "audit_detail.json").write_text(
        json.dumps(detail, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(stitched_frame.to_string(index=False), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
