from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np
import pandas as pd


STRATEGIES = ("baseline", "cap_2")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Paired rolling-window stability analysis for baseline vs industry cap 2."
    )
    parser.add_argument("--continuous-root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--months", type=int, nargs="+", default=[6, 12, 24])
    parser.add_argument(
        "--complete-through",
        required=True,
        help="Last complete calendar month to include, formatted YYYY-MM.",
    )
    parser.add_argument("--periods-per-year", type=int, default=238)
    return parser.parse_args()


def window_metrics(account: pd.Series, months: int, periods_per_year: int) -> dict:
    if len(account) < 2 or (account <= 0).any():
        raise ValueError("A rolling window needs at least two positive account values")
    returns = account.pct_change().dropna()
    total_return = float(account.iloc[-1] / account.iloc[0] - 1.0)
    annualized_return = float((1.0 + total_return) ** (12.0 / months) - 1.0)
    volatility = float(returns.std(ddof=1) * math.sqrt(periods_per_year))
    sharpe = (
        float(returns.mean() / returns.std(ddof=1) * math.sqrt(periods_per_year))
        if returns.std(ddof=1) > 0
        else math.nan
    )
    nav = account / account.iloc[0]
    max_drawdown = float((nav / nav.cummax() - 1.0).min())
    return {
        "total_return": total_return,
        "annualized_return": annualized_return,
        "annualized_volatility": volatility,
        "sharpe": sharpe,
        "max_drawdown": max_drawdown,
        "trading_days": int(len(account)),
    }


def complete_month_ends(index: pd.DatetimeIndex, complete_through: pd.Period) -> pd.Series:
    eligible = index[index.to_period("M") <= complete_through]
    return pd.Series(eligible, index=eligible).groupby(eligible.to_period("M")).max()


def build_windows(
    accounts: dict[str, pd.Series],
    horizons: list[int],
    complete_through: pd.Period,
    periods_per_year: int = 238,
) -> pd.DataFrame:
    index = accounts["baseline"].index
    if not index.equals(accounts["cap_2"].index):
        raise ValueError("Baseline and cap_2 account dates are not identical")
    if index.has_duplicates or not index.is_monotonic_increasing:
        raise ValueError("Account dates must be unique and increasing")
    first_period = index[0].to_period("M")
    month_ends = complete_month_ends(index, complete_through)
    rows: list[dict] = []
    for months in sorted(set(horizons)):
        if months <= 0:
            raise ValueError("Rolling horizons must be positive")
        for end_period, end_date in month_ends.items():
            start_period = end_period - (months - 1)
            if start_period < first_period:
                continue
            period_mask = (index.to_period("M") >= start_period) & (
                index.to_period("M") <= end_period
            )
            window_index = index[period_mask]
            observed_periods = window_index.to_period("M").unique()
            if len(observed_periods) != months:
                continue
            first_location = int(index.get_loc(window_index[0]))
            metric_index = (
                index[first_location - 1 : int(index.get_loc(window_index[-1])) + 1]
                if first_location > 0
                else window_index
            )
            row = {
                "horizon_months": months,
                "start_period": str(start_period),
                "end_period": str(end_period),
                "start_date": window_index[0],
                "end_date": pd.Timestamp(end_date),
                "non_overlapping": bool(
                    (start_period.ordinal - first_period.ordinal) % months == 0
                ),
            }
            for strategy in STRATEGIES:
                metrics = window_metrics(
                    accounts[strategy].loc[metric_index], months, periods_per_year
                )
                row.update({f"{strategy}_{key}": value for key, value in metrics.items()})
            row.update(
                {
                    "return_delta": row["cap_2_total_return"]
                    - row["baseline_total_return"],
                    "annualized_return_delta": row["cap_2_annualized_return"]
                    - row["baseline_annualized_return"],
                    "volatility_delta": row["cap_2_annualized_volatility"]
                    - row["baseline_annualized_volatility"],
                    "sharpe_delta": row["cap_2_sharpe"] - row["baseline_sharpe"],
                    "max_drawdown_delta": row["cap_2_max_drawdown"]
                    - row["baseline_max_drawdown"],
                }
            )
            row["return_win"] = row["return_delta"] > 0
            row["volatility_win"] = row["volatility_delta"] < 0
            row["sharpe_win"] = row["sharpe_delta"] > 0
            row["drawdown_win"] = row["max_drawdown_delta"] > 0
            row["joint_win"] = row["return_win"] and row["sharpe_win"] and row["drawdown_win"]
            rows.append(row)
    return pd.DataFrame(rows).sort_values(["horizon_months", "end_date"]).reset_index(drop=True)


def longest_false_run(group: pd.DataFrame, column: str) -> dict:
    best: list[int] = []
    current: list[int] = []
    for index, won in zip(group.index, group[column]):
        if bool(won):
            if len(current) > len(best):
                best = current
            current = []
        else:
            current.append(index)
    if len(current) > len(best):
        best = current
    if not best:
        return {"count": 0, "first_end": None, "last_end": None}
    selected = group.loc[best]
    return {
        "count": len(best),
        "first_end": selected["end_date"].iloc[0].strftime("%Y-%m-%d"),
        "last_end": selected["end_date"].iloc[-1].strftime("%Y-%m-%d"),
    }


def summarize(windows: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    rows = []
    detail: dict[str, dict] = {}
    for months, group in windows.groupby("horizon_months", sort=True):
        nonoverlap = group[group["non_overlapping"]]
        worst_return = group.loc[group["return_delta"].idxmin()]
        worst_drawdown = group.loc[group["max_drawdown_delta"].idxmin()]
        summary = {
            "horizon_months": int(months),
            "overlapping_windows": int(len(group)),
            "non_overlapping_windows": int(len(nonoverlap)),
            "return_win_rate": float(group["return_win"].mean()),
            "sharpe_win_rate": float(group["sharpe_win"].mean()),
            "drawdown_win_rate": float(group["drawdown_win"].mean()),
            "volatility_win_rate": float(group["volatility_win"].mean()),
            "joint_win_rate": float(group["joint_win"].mean()),
            "median_return_delta": float(group["return_delta"].median()),
            "median_sharpe_delta": float(group["sharpe_delta"].median()),
            "median_max_drawdown_delta": float(group["max_drawdown_delta"].median()),
            "nonoverlap_return_win_rate": float(nonoverlap["return_win"].mean()),
            "nonoverlap_sharpe_win_rate": float(nonoverlap["sharpe_win"].mean()),
            "nonoverlap_drawdown_win_rate": float(nonoverlap["drawdown_win"].mean()),
            "worst_return_delta": float(worst_return["return_delta"]),
            "worst_return_window": f"{worst_return['start_date']:%Y-%m-%d}..{worst_return['end_date']:%Y-%m-%d}",
            "worst_drawdown_delta": float(worst_drawdown["max_drawdown_delta"]),
            "worst_drawdown_window": f"{worst_drawdown['start_date']:%Y-%m-%d}..{worst_drawdown['end_date']:%Y-%m-%d}",
        }
        rows.append(summary)
        detail[str(months)] = {
            "longest_consecutive_return_underperformance": longest_false_run(
                group, "return_win"
            ),
            "longest_consecutive_drawdown_underperformance": longest_false_run(
                group, "drawdown_win"
            ),
        }
    return pd.DataFrame(rows), detail


def main() -> int:
    args = parse_args()
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists: {output}")
    output.mkdir(parents=True)
    accounts = {}
    for strategy in STRATEGIES:
        path = args.continuous_root / strategy / "portfolio_daily_continuous.parquet"
        frame = pd.read_parquet(path, columns=["account"])
        accounts[strategy] = frame["account"].astype("float64")
    windows = build_windows(
        accounts,
        args.months,
        pd.Period(args.complete_through, freq="M"),
        args.periods_per_year,
    )
    summary, detail = summarize(windows)
    windows.to_csv(output / "rolling_windows.csv", index=False, encoding="utf-8-sig")
    windows.to_parquet(output / "rolling_windows.parquet", index=False, compression="zstd")
    windows[windows["non_overlapping"]].to_csv(
        output / "non_overlapping_windows.csv", index=False, encoding="utf-8-sig"
    )
    summary.to_csv(output / "summary.csv", index=False, encoding="utf-8-sig")
    payload = {
        "status": "complete",
        "continuous_root": str(args.continuous_root.resolve()),
        "complete_through": args.complete_through,
        "horizons_months": sorted(set(args.months)),
        "window_step": "one complete calendar month",
        "overlap_warning": "Overlapping window win rates are directional stability evidence, not independent trials.",
        "summary": summary.to_dict(orient="records"),
        "streaks": detail,
    }
    (output / "summary.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
