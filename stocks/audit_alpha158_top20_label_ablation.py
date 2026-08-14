#!/usr/bin/env python3
"""Fair audit of continuous-rank versus Top20-binary H5 labels.

The old continuous H5 rank is always used as the common out-of-sample exam.
Both score sets are filtered by the same point-in-time all-A membership mask.
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd


DEFAULT_BASELINE_MODEL = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_rank_label_audit\h5_v1\seasoned_model_run"
)
DEFAULT_CANDIDATE_MODEL = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_top20_label_ablation\h5_v1\seasoned_model_run"
)
DEFAULT_MASK = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_liquidity_ablation\h5_rank_v1"
    r"\masks\membership_daily.parquet"
)
DEFAULT_BASELINE_BACKTEST = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_liquidity_ablation\h5_rank_v1"
    r"\backtests\all_eligible"
)
DEFAULT_CANDIDATE_BACKTEST = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_top20_label_ablation\h5_v1"
    r"\backtest_all_a_continuous"
)
DEFAULT_DAILY_RAW = Path(r"D:\CODE\stockdb\export\daily_raw")
DEFAULT_OUTPUT = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_top20_label_ablation\h5_v1\audit"
)


def compound(returns: pd.Series) -> float:
    return float((1.0 + returns.fillna(0.0)).prod() - 1.0)


def score_one_day(group: pd.DataFrame, topk: int = 10) -> dict[str, float]:
    baseline_top = group.nlargest(topk, "baseline_score")
    candidate_top = group.nlargest(topk, "candidate_score")
    overlap = len(set(baseline_top["symbol"]) & set(candidate_top["symbol"]))
    return {
        "members": int(len(group)),
        "baseline_rank_ic": float(
            group["baseline_score"].corr(group["future_rank"], method="spearman")
        ),
        "candidate_rank_ic": float(
            group["candidate_score"].corr(group["future_rank"], method="spearman")
        ),
        "baseline_top10_mean_future_rank": float(baseline_top["future_rank"].mean()),
        "candidate_top10_mean_future_rank": float(candidate_top["future_rank"].mean()),
        "baseline_top10_hit_top20": float((baseline_top["future_rank"] >= 0.8).mean()),
        "candidate_top10_hit_top20": float((candidate_top["future_rank"] >= 0.8).mean()),
        "baseline_top10_hit_bottom20": float((baseline_top["future_rank"] <= 0.2).mean()),
        "candidate_top10_hit_bottom20": float((candidate_top["future_rank"] <= 0.2).mean()),
        "baseline_top10_hit_top10": float((baseline_top["future_rank"] >= 0.9).mean()),
        "candidate_top10_hit_top10": float((candidate_top["future_rank"] >= 0.9).mean()),
        "top10_overlap": float(overlap / topk),
    }


def prediction_diagnostics(
    baseline_model: Path, candidate_model: Path, mask_path: Path, output: Path
) -> tuple[pd.DataFrame, pd.DataFrame, dict]:
    daily_parts = []
    key_audit = []
    baseline_parts = {path.name: path for path in (baseline_model / "prediction_parts").glob("*.parquet")}
    candidate_parts = {path.name: path for path in (candidate_model / "prediction_parts").glob("*.parquet")}
    if baseline_parts.keys() != candidate_parts.keys():
        raise ValueError("Baseline and candidate prediction-part names differ")

    for name in sorted(baseline_parts):
        baseline = pd.read_parquet(
            baseline_parts[name], columns=["date", "symbol", "score", "label"]
        ).rename(columns={"score": "baseline_score", "label": "future_rank"})
        candidate = pd.read_parquet(
            candidate_parts[name], columns=["date", "symbol", "score", "label"]
        ).rename(columns={"score": "candidate_score", "label": "binary_label"})
        if baseline.duplicated(["date", "symbol"]).any() or candidate.duplicated(
            ["date", "symbol"]
        ).any():
            raise ValueError(f"Duplicate prediction keys in {name}")
        common = baseline.merge(
            candidate, on=["date", "symbol"], how="inner", validate="one_to_one"
        )
        valid_label = common.dropna(subset=["future_rank", "binary_label"])
        expected_binary = valid_label["future_rank"].ge(0.8).astype("float32")
        key_audit.append(
            {
                "part": name,
                "baseline_rows": len(baseline),
                "candidate_rows": len(candidate),
                "common_rows": len(common),
                "valid_common_labels": len(valid_label),
                "binary_label_mismatches": int(
                    valid_label["binary_label"].ne(expected_binary).sum()
                ),
            }
        )
        membership = pd.read_parquet(
            mask_path,
            filters=[
                ("universe", "==", "all_eligible"),
                ("date", ">=", int(common["date"].min())),
                ("date", "<=", int(common["date"].max())),
            ],
            columns=["date", "instrument"],
        ).rename(columns={"instrument": "symbol"})
        common = common.merge(
            membership.drop_duplicates(), on=["date", "symbol"], how="inner"
        ).dropna(subset=["baseline_score", "candidate_score", "future_rank"])
        records = []
        for date, group in common.groupby("date", sort=True):
            records.append({"date": int(date), **score_one_day(group)})
        daily_parts.append(pd.DataFrame(records))

    daily = pd.concat(daily_parts, ignore_index=True)
    daily["year"] = daily["date"].astype(str).str[:4].astype(int)
    summary_rows = []
    for period, group in [(str(year), frame) for year, frame in daily.groupby("year", sort=True)]:
        summary_rows.append(summarise_prediction_period(period, group))
    summary_rows.append(summarise_prediction_period("overall", daily))
    summary = pd.DataFrame(summary_rows)
    key_summary = {
        "parts": key_audit,
        "baseline_rows": int(sum(item["baseline_rows"] for item in key_audit)),
        "candidate_rows": int(sum(item["candidate_rows"] for item in key_audit)),
        "common_rows": int(sum(item["common_rows"] for item in key_audit)),
        "valid_common_labels": int(sum(item["valid_common_labels"] for item in key_audit)),
        "binary_label_mismatches": int(
            sum(item["binary_label_mismatches"] for item in key_audit)
        ),
    }
    daily.to_parquet(output / "prediction_diagnostics_daily.parquet", index=False, compression="zstd")
    summary.to_csv(output / "prediction_diagnostics_summary.csv", index=False)
    return daily, summary, key_summary


def summarise_prediction_period(period: str, group: pd.DataFrame) -> dict:
    return {
        "period": period,
        "days": int(len(group)),
        "members_mean": float(group["members"].mean()),
        "baseline_rank_ic": float(group["baseline_rank_ic"].mean()),
        "candidate_rank_ic": float(group["candidate_rank_ic"].mean()),
        "rank_ic_delta": float(
            (group["candidate_rank_ic"] - group["baseline_rank_ic"]).mean()
        ),
        "baseline_top10_mean_future_rank": float(
            group["baseline_top10_mean_future_rank"].mean()
        ),
        "candidate_top10_mean_future_rank": float(
            group["candidate_top10_mean_future_rank"].mean()
        ),
        "top10_mean_future_rank_delta": float(
            (
                group["candidate_top10_mean_future_rank"]
                - group["baseline_top10_mean_future_rank"]
            ).mean()
        ),
        "baseline_top10_hit_top20": float(group["baseline_top10_hit_top20"].mean()),
        "candidate_top10_hit_top20": float(group["candidate_top10_hit_top20"].mean()),
        "top10_hit_top20_delta": float(
            (group["candidate_top10_hit_top20"] - group["baseline_top10_hit_top20"]).mean()
        ),
        "candidate_wins_top20_hit_day_ratio": float(
            (group["candidate_top10_hit_top20"] > group["baseline_top10_hit_top20"]).mean()
        ),
        "baseline_top10_hit_bottom20": float(group["baseline_top10_hit_bottom20"].mean()),
        "candidate_top10_hit_bottom20": float(group["candidate_top10_hit_bottom20"].mean()),
        "top10_hit_bottom20_delta": float(
            (group["candidate_top10_hit_bottom20"] - group["baseline_top10_hit_bottom20"]).mean()
        ),
        "baseline_top10_hit_top10": float(group["baseline_top10_hit_top10"].mean()),
        "candidate_top10_hit_top10": float(group["candidate_top10_hit_top10"].mean()),
        "top10_overlap": float(group["top10_overlap"].mean()),
    }


def portfolio_summary(backtests: dict[str, Path]) -> tuple[pd.DataFrame, pd.DataFrame]:
    overall_rows = []
    yearly_rows = []
    for model, path in backtests.items():
        metrics = json.loads((path / "metrics.json").read_text(encoding="utf-8"))
        report = pd.read_parquet(path / "portfolio_daily.parquet")
        report.index = pd.to_datetime(report.index)
        overall_rows.append(
            {
                "model": model,
                "days": metrics["days"],
                "total_return": metrics["total_return_after_cost"],
                "cagr": metrics["extended"]["cagr"],
                "sharpe": metrics["extended"]["sharpe_ratio"],
                "max_drawdown": metrics["extended"]["max_drawdown"],
                "benchmark_total_return": metrics["benchmark_total_return"],
                "average_daily_turnover": metrics["average_daily_turnover_rate"],
                "total_cost_rate": metrics["total_cost_rate"],
            }
        )
        for year, group in report.groupby(report.index.year, sort=True):
            yearly_rows.append(
                {
                    "model": model,
                    "year": int(year),
                    "days": len(group),
                    "return": compound(group["return_after_cost"]),
                    "benchmark_return": compound(group["bench"]),
                }
            )
    return pd.DataFrame(overall_rows), pd.DataFrame(yearly_rows)


def extract_executed_buys(backtest: Path) -> pd.DataFrame:
    indicator = pd.read_pickle(backtest / "trade_indicators.pkl")["1day"][1]
    rows = []
    for date, order_indicator in indicator.order_indicator_his.items():
        data = order_indicator.data
        direction = data["trade_dir"].to_dict()
        values = data["trade_value"].to_dict()
        for symbol, value in values.items():
            if float(direction[symbol]) == 1.0 and float(value) > 0.0:
                rows.append(
                    {
                        "date_int": int(pd.Timestamp(date).strftime("%Y%m%d")),
                        "symbol": symbol,
                        "code": symbol[2:],
                        "value": float(value),
                    }
                )
    return pd.DataFrame(rows)


def st_audit(candidate_backtest: Path, daily_raw: Path, output: Path) -> dict:
    buys = extract_executed_buys(candidate_backtest)
    if buys.empty:
        raise ValueError("Candidate backtest contains no executed buys")
    keys = buys[["date_int", "code"]].drop_duplicates().rename(columns={"date_int": "date"})
    parquet_glob = (daily_raw / "year=*" / "*.parquet").as_posix()
    con = duckdb.connect()
    try:
        con.register("buy_keys", keys)
        raw = con.execute(
            f"""
            SELECT r.date, r.code, r.is_st
            FROM read_parquet('{parquet_glob}', hive_partitioning=true) r
            INNER JOIN buy_keys k USING(date, code)
            """
        ).fetchdf()
    finally:
        con.close()
    audited = buys.merge(
        raw, left_on=["date_int", "code"], right_on=["date", "code"], how="left"
    )
    audited["forbidden"] = audited["is_st"].fillna(True).astype(bool)
    audited.to_parquet(output / "candidate_executed_buys_st_audit.parquet", index=False)
    return {
        "executed_buys": int(len(audited)),
        "missing_daily_rows": int(audited["is_st"].isna().sum()),
        "is_st_true_executed_buys": int(audited["forbidden"].sum()),
    }


def promotion_decision(prediction: pd.DataFrame, overall: pd.DataFrame, yearly: pd.DataFrame, st: dict) -> dict:
    pred = prediction.set_index("period")
    annual = pred.loc[pred.index != "overall"]
    portfolio = overall.set_index("model")
    base = portfolio.loc["continuous_rank"]
    candidate = portfolio.loc["top20_binary"]
    candidate_yearly = yearly.loc[yearly["model"] == "top20_binary"]
    gates = {
        "overall_top20_hit_improves_by_at_least_2pp": bool(
            pred.loc["overall", "top10_hit_top20_delta"] >= 0.02
        ),
        "top20_hit_improves_in_at_least_3_of_5_years": bool(
            (annual["top10_hit_top20_delta"] > 0).sum() >= 3
        ),
        "cagr_not_lower_than_continuous_rank": bool(candidate["cagr"] >= base["cagr"]),
        "sharpe_not_lower_than_continuous_rank": bool(candidate["sharpe"] >= base["sharpe"]),
        "max_drawdown_not_worse_by_more_than_3pp": bool(
            candidate["max_drawdown"] >= base["max_drawdown"] - 0.03
        ),
        "all_calendar_segments_profitable": bool((candidate_yearly["return"] > 0).all()),
        "zero_st_executed_buys": bool(st["is_st_true_executed_buys"] == 0),
    }
    return {
        "status": "promote" if all(gates.values()) else "do_not_promote",
        "gates": gates,
        "note": "Gates were fixed before the candidate continuous-account result was read.",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline-model", type=Path, default=DEFAULT_BASELINE_MODEL)
    parser.add_argument("--candidate-model", type=Path, default=DEFAULT_CANDIDATE_MODEL)
    parser.add_argument("--mask", type=Path, default=DEFAULT_MASK)
    parser.add_argument("--baseline-backtest", type=Path, default=DEFAULT_BASELINE_BACKTEST)
    parser.add_argument("--candidate-backtest", type=Path, default=DEFAULT_CANDIDATE_BACKTEST)
    parser.add_argument("--daily-raw", type=Path, default=DEFAULT_DAILY_RAW)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists: {output}")
    output.mkdir(parents=True)

    _, prediction, keys = prediction_diagnostics(
        args.baseline_model.resolve(), args.candidate_model.resolve(), args.mask.resolve(), output
    )
    overall, yearly = portfolio_summary(
        {
            "continuous_rank": args.baseline_backtest.resolve(),
            "top20_binary": args.candidate_backtest.resolve(),
        }
    )
    overall.to_csv(output / "portfolio_summary.csv", index=False)
    yearly.to_csv(output / "portfolio_yearly.csv", index=False)
    st = st_audit(args.candidate_backtest.resolve(), args.daily_raw.resolve(), output)
    decision = promotion_decision(prediction, overall, yearly, st)
    audit = {
        "status": "complete",
        "common_exam": "future H5 cross-sectional percentile rank from the continuous-label baseline",
        "candidate_definition": "1 if future H5 rank >= 0.8 else 0; LightGBM L2 regression unchanged",
        "universe": "same daily all_eligible mask with 120-session seasoning and non-ST enforcement",
        "key_alignment": keys,
        "prediction_summary": prediction.to_dict("records"),
        "portfolio_summary": overall.to_dict("records"),
        "portfolio_yearly": yearly.to_dict("records"),
        "st_audit": st,
        "decision": decision,
    }
    (output / "audit.json").write_text(
        json.dumps(audit, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(audit, ensure_ascii=False, indent=2), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
