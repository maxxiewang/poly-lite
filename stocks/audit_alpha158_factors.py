#!/usr/bin/env python3
"""Out-of-core, point-in-time-safe audit of the 158 Alpha158 features."""

from __future__ import annotations

import argparse
import gc
import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from scipy.stats import rankdata, spearmanr

from research_protocol import PROTOCOL, PROTOCOL_PATH


STOCKDB_ROOT = Path(r"D:\CODE\stockdb")
DEFAULT_STORE = STOCKDB_ROOT / "feature_store" / "alpha158_h5_full_no_st"
DEFAULT_MODELS = STOCKDB_ROOT / "artifacts" / "alpha158_walkforward" / "h5_protocol_v1" / "folds"
DEFAULT_OUTPUT = STOCKDB_ROOT / "artifacts" / "alpha158_factor_audit" / "h5_protocol_v1"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Audit Alpha158 without loading all years into memory")
    parser.add_argument("--store", type=Path, default=DEFAULT_STORE)
    parser.add_argument("--models", type=Path, default=DEFAULT_MODELS)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--years", type=int, nargs="+", default=list(range(2017, 2026)))
    parser.add_argument("--selection-years", type=int, nargs="+", default=[2022, 2023, 2024, 2025, 2026])
    parser.add_argument("--sample-per-year", type=int, default=3000)
    parser.add_argument("--max-shards", type=int, default=0, help="Smoke test only; 0 uses all shards")
    parser.add_argument("--resume", action="store_true")
    return parser.parse_args()


def shard_directories(store: Path, max_shards: int = 0) -> list[Path]:
    shards = []
    for segment in ("train", "valid", "test"):
        shards.extend(sorted((store / "shards" / segment).glob("part-*")))
    if max_shards and len(shards) > max_shards:
        indices = np.linspace(0, len(shards) - 1, num=max_shards, dtype="int64")
        shards = [shards[index] for index in np.unique(indices)]
    return shards


def load_year(store: Path, year: int, max_shards: int = 0) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    start = year * 10000 + 101
    end = year * 10000 + 1231
    selected: list[tuple[Path, np.ndarray]] = []
    rows = 0
    feature_count = None
    for shard in shard_directories(store, max_shards):
        dates = np.load(shard / "dates.npy", mmap_mode="r")
        indices = np.flatnonzero((dates >= start) & (dates <= end))
        if len(indices):
            selected.append((shard, indices))
            rows += len(indices)
            if feature_count is None:
                feature_count = np.load(shard / "features.npy", mmap_mode="r").shape[1]
    if not rows or feature_count is None:
        raise RuntimeError(f"No feature rows for {year}")
    features = np.empty((rows, feature_count), dtype="float32")
    labels = np.empty(rows, dtype="float32")
    dates_out = np.empty(rows, dtype="int32")
    offset = 0
    for shard, indices in selected:
        count = len(indices)
        features[offset : offset + count] = np.load(shard / "features.npy", mmap_mode="r")[indices]
        labels[offset : offset + count] = np.load(shard / "label_raw.npy", mmap_mode="r")[indices]
        dates_out[offset : offset + count] = np.load(shard / "dates.npy", mmap_mode="r")[indices]
        offset += count
    valid_label = np.isfinite(labels)
    return features[valid_label], labels[valid_label], dates_out[valid_label]


def vector_pearson(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    x_centered = x - x.mean(axis=0)
    y_centered = y - y.mean()
    numerator = np.sum(x_centered * y_centered[:, None], axis=0)
    denominator = np.sqrt(np.sum(x_centered * x_centered, axis=0) * np.sum(y_centered * y_centered))
    return np.divide(
        numerator,
        denominator,
        out=np.full(x.shape[1], np.nan, dtype="float64"),
        where=denominator > 0,
    )


def daily_factor_statistics(
    features: np.ndarray, labels: np.ndarray, dates: np.ndarray
) -> tuple[dict[str, np.ndarray], pd.DataFrame]:
    feature_count = features.shape[1]
    unique_dates = np.unique(dates)
    daily_ic = np.full((len(unique_dates), feature_count), np.nan, dtype="float32")
    daily_spread = np.full_like(daily_ic, np.nan)
    daily_coverage = np.full_like(daily_ic, np.nan)
    finite_counts = np.zeros(feature_count, dtype="int64")
    total_rows = 0

    for day_index, date in enumerate(unique_dates):
        rows = np.flatnonzero(dates == date)
        x = np.asarray(features[rows], dtype="float64")
        y = np.asarray(labels[rows], dtype="float64")
        finite_counts += np.isfinite(x).sum(axis=0)
        total_rows += len(rows)
        daily_coverage[day_index] = np.isfinite(x).mean(axis=0)
        complete = np.isfinite(x).all(axis=0)
        complete_indices = np.flatnonzero(complete)
        if len(complete_indices) and len(y) >= 20:
            ranked_x = rankdata(x[:, complete_indices], axis=0, method="average")
            ranked_y = rankdata(y, method="average")
            daily_ic[day_index, complete_indices] = vector_pearson(ranked_x, ranked_y)
            lower = ranked_x <= (len(y) + 1) * 0.2
            upper = ranked_x >= (len(y) + 1) * 0.8
            upper_mean = np.divide(
                np.sum(upper * y[:, None], axis=0), upper.sum(axis=0),
                out=np.full(len(complete_indices), np.nan), where=upper.sum(axis=0) > 0,
            )
            lower_mean = np.divide(
                np.sum(lower * y[:, None], axis=0), lower.sum(axis=0),
                out=np.full(len(complete_indices), np.nan), where=lower.sum(axis=0) > 0,
            )
            daily_spread[day_index, complete_indices] = upper_mean - lower_mean

        for feature_index in np.flatnonzero(~complete):
            valid = np.isfinite(x[:, feature_index])
            if valid.sum() < 20:
                continue
            correlation = spearmanr(x[valid, feature_index], y[valid]).statistic
            daily_ic[day_index, feature_index] = correlation
            ranks = rankdata(x[valid, feature_index], method="average")
            valid_y = y[valid]
            lower = ranks <= (len(ranks) + 1) * 0.2
            upper = ranks >= (len(ranks) + 1) * 0.8
            if lower.any() and upper.any():
                daily_spread[day_index, feature_index] = valid_y[upper].mean() - valid_y[lower].mean()

    ic_mean = np.nanmean(daily_ic, axis=0)
    ic_std = np.nanstd(daily_ic, axis=0, ddof=1)
    annual = {
        "coverage": finite_counts / max(total_rows, 1),
        "rank_ic": ic_mean,
        "rank_ic_std": ic_std,
        "rank_icir": np.divide(ic_mean, ic_std, out=np.full(feature_count, np.nan), where=ic_std > 0),
        "positive_ic_day_ratio": np.nanmean(daily_ic > 0, axis=0),
        "quintile_spread": np.nanmean(daily_spread, axis=0),
        "evaluation_days": np.isfinite(daily_ic).sum(axis=0),
        "rows": np.full(feature_count, total_rows),
    }
    daily = pd.DataFrame(
        {
            "date": np.repeat(unique_dates, feature_count),
            "feature_index": np.tile(np.arange(feature_count, dtype="int16"), len(unique_dates)),
            "coverage": daily_coverage.reshape(-1),
            "rank_ic": daily_ic.reshape(-1),
            "quintile_spread": daily_spread.reshape(-1),
        }
    )
    return annual, daily


def aggregate_daily_history(daily: pd.DataFrame, feature_names: list[str], year: int) -> pd.DataFrame:
    grouped = daily.groupby("feature_index", sort=True)
    frame = grouped.agg(
        coverage=("coverage", "mean"),
        rank_ic=("rank_ic", "mean"),
        rank_ic_std=("rank_ic", "std"),
        positive_ic_day_ratio=("rank_ic", lambda values: float((values.dropna() > 0).mean())),
        quintile_spread=("quintile_spread", "mean"),
        evaluation_days=("rank_ic", "count"),
    ).reset_index()
    frame["rank_icir"] = frame["rank_ic"] / frame["rank_ic_std"]
    frame["year"] = year
    frame["feature"] = [feature_names[int(index)] for index in frame["feature_index"]]
    frame["rows"] = np.nan
    return frame[
        ["year", "feature", "coverage", "rank_ic", "rank_ic_std", "rank_icir",
         "positive_ic_day_ratio", "quintile_spread", "evaluation_days", "rows"]
    ]


def sample_features(features: np.ndarray, count: int) -> np.ndarray:
    if len(features) <= count:
        return np.asarray(features)
    indices = np.linspace(0, len(features) - 1, num=count, dtype="int64")
    return np.asarray(features[indices])


def load_importance(model_path: Path, feature_names: list[str]) -> pd.DataFrame:
    import lightgbm as lgb

    if not model_path.exists():
        return pd.DataFrame({"feature": feature_names, "gain_share": 0.0, "split_share": 0.0})
    model = lgb.Booster(model_file=str(model_path))
    gain = model.feature_importance(importance_type="gain").astype("float64")
    split = model.feature_importance(importance_type="split").astype("float64")
    return pd.DataFrame(
        {
            "feature": feature_names,
            "gain_share": gain / gain.sum() if gain.sum() else gain,
            "split_share": split / split.sum() if split.sum() else split,
        }
    )


def classify_factors(
    history: pd.DataFrame,
    correlations: pd.DataFrame,
    importance: pd.DataFrame,
) -> pd.DataFrame:
    records = []
    for feature, group in history.groupby("feature", sort=False):
        annual_ic = group["rank_ic"].dropna()
        median_ic = float(annual_ic.median()) if len(annual_ic) else 0.0
        direction = 1 if median_ic >= 0 else -1
        sign_consistency = float((annual_ic * direction > 0).mean()) if len(annual_ic) else 0.0
        median_icir = float(group["rank_icir"].median())
        median_coverage = float(group["coverage"].median())
        oriented_spread = float((group["quintile_spread"] * direction).median())
        maximum_abs_annual_ic = float(annual_ic.abs().max()) if len(annual_ic) else 0.0
        score = abs(median_ic) * sign_consistency * median_coverage
        if median_coverage < 0.90 or len(annual_ic) < 3:
            category = "reject"
            reason = "insufficient_history_or_coverage"
        elif (
            abs(median_ic) >= 0.01
            and sign_consistency >= 0.60
            and abs(median_icir) >= 0.15
            and oriented_spread > 0
        ):
            category = "core"
            reason = "stable_predictive_evidence"
        elif abs(median_ic) >= 0.005 or maximum_abs_annual_ic >= 0.02:
            category = "conditional"
            reason = "episodic_or_weaker_evidence"
        else:
            category = "reject"
            reason = "weak_predictive_evidence"
        records.append(
            {
                "feature": feature,
                "category": category,
                "reason": reason,
                "direction": direction,
                "history_years": len(annual_ic),
                "median_coverage": median_coverage,
                "median_rank_ic": median_ic,
                "median_rank_icir": median_icir,
                "sign_consistency": sign_consistency,
                "oriented_quintile_spread": oriented_spread,
                "maximum_abs_annual_ic": maximum_abs_annual_ic,
                "selection_score": score,
            }
        )
    result = pd.DataFrame(records).merge(importance, on="feature", how="left")
    interaction_candidates = (result["category"] == "reject") & (result["gain_share"] >= 0.005)
    result.loc[interaction_candidates, "category"] = "conditional"
    result.loc[interaction_candidates, "reason"] = "weak_univariate_but_model_interaction_evidence"
    result["redundant_with"] = None
    candidates = result[result["category"].isin(["core", "conditional"])].copy()
    candidates["category_priority"] = candidates["category"].map({"core": 0, "conditional": 1})
    candidates = candidates.sort_values(
        ["category_priority", "selection_score", "gain_share"], ascending=[True, False, False]
    )
    kept: list[str] = []
    for row in candidates.itertuples():
        if kept:
            correlations_to_kept = correlations.loc[row.feature, kept].abs()
            representative = correlations_to_kept.idxmax()
            if float(correlations_to_kept.loc[representative]) >= 0.90:
                mask = result["feature"] == row.feature
                result.loc[mask, "category"] = "redundant"
                result.loc[mask, "reason"] = "absolute_spearman_correlation_at_least_0.90"
                result.loc[mask, "redundant_with"] = representative
                continue
        kept.append(row.feature)
    return result.sort_values(["category", "selection_score"], ascending=[True, False]).reset_index(drop=True)


def main() -> int:
    args = parse_args()
    store = args.store.resolve()
    output = args.output.resolve()
    if output.exists() and not args.resume:
        raise SystemExit(f"Output already exists: {output}; pass --resume to reuse yearly results")
    output.mkdir(parents=True, exist_ok=args.resume)
    yearly_root = output / "yearly"
    daily_root = output / "daily"
    sample_root = output / "samples"
    selection_root = output / "selections"
    yearly_root.mkdir(exist_ok=True)
    daily_root.mkdir(exist_ok=True)
    sample_root.mkdir(exist_ok=True)
    selection_root.mkdir(exist_ok=True)

    manifest = json.loads((store / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("horizon") != PROTOCOL["model_baseline"]["horizon_trading_days"]:
        raise SystemExit("Factor audit store does not match frozen H5 protocol")
    if manifest.get("eligibility_rule") is None or not PROTOCOL["universe"]["exclude_st_always"]:
        raise SystemExit("Factor audit requires permanent non-ST eligibility enforcement")
    feature_names = list(manifest["feature_names"])

    yearly_frames = []
    for year in sorted(set(args.years)):
        metrics_path = yearly_root / f"metrics_{year}.parquet"
        daily_path = daily_root / f"daily_{year}.parquet"
        sample_path = sample_root / f"sample_{year}.npy"
        if metrics_path.exists() and daily_path.exists() and sample_path.exists():
            yearly_frames.append(pd.read_parquet(metrics_path))
            print(json.dumps({"year": year, "status": "reused"}), flush=True)
            continue
        features, labels, dates = load_year(store, year, args.max_shards)
        metrics, daily = daily_factor_statistics(features, labels, dates)
        frame = pd.DataFrame({"year": year, "feature": feature_names, **metrics})
        frame.to_parquet(metrics_path, index=False, compression="zstd")
        daily.to_parquet(daily_path, index=False, compression="zstd")
        np.save(sample_path, sample_features(features, args.sample_per_year), allow_pickle=False)
        yearly_frames.append(frame)
        print(
            json.dumps(
                {"year": year, "rows": len(features), "median_rank_ic": float(frame["rank_ic"].median())},
                ensure_ascii=False,
            ),
            flush=True,
        )
        del features, labels, dates, daily
        gc.collect()

    yearly = pd.concat(yearly_frames, ignore_index=True).sort_values(["year", "feature"])
    yearly.to_parquet(output / "yearly_factor_metrics.parquet", index=False, compression="zstd")
    selection_summaries = []
    all_daily_dates = np.unique(
        np.concatenate(
            [pd.read_parquet(daily_root / f"daily_{year}.parquet", columns=["date"])["date"].unique()
             for year in sorted(set(args.years))]
        )
    )
    horizon = int(manifest["horizon"])
    for test_year in sorted(set(args.selection_years)):
        boundary = test_year * 10000 + 101
        prior_dates = all_daily_dates[all_daily_dates < boundary]
        if len(prior_dates) < horizon + 2:
            raise RuntimeError(f"Not enough dates to purge selection boundary for {test_year}")
        safe_end = int(prior_dates[-(horizon + 2)])
        full_history = yearly[yearly["year"] < test_year - 1]
        prior_year_daily = pd.read_parquet(daily_root / f"daily_{test_year - 1}.parquet")
        prior_year_daily = prior_year_daily[prior_year_daily["date"] <= safe_end]
        partial_prior_year = aggregate_daily_history(prior_year_daily, feature_names, test_year - 1)
        history = pd.concat([full_history, partial_prior_year], ignore_index=True)
        history_years = sorted(int(value) for value in history["year"].unique())
        if len(history_years) < 3:
            raise RuntimeError(f"Not enough history before {test_year}")
        samples = [np.load(sample_root / f"sample_{year}.npy", mmap_mode="r") for year in history_years]
        sample = np.concatenate([np.asarray(item) for item in samples], axis=0)
        correlation = pd.DataFrame(sample, columns=feature_names).rank(pct=True).corr(method="pearson")
        del sample, samples
        importance = load_importance(args.models / f"test_{test_year}" / "lightgbm_model.txt", feature_names)
        selection = classify_factors(history, correlation, importance)
        selection.to_csv(selection_root / f"selection_for_{test_year}.csv", index=False)
        correlation.to_parquet(
            selection_root / f"correlation_before_{test_year}.parquet", compression="zstd"
        )
        counts = selection["category"].value_counts().to_dict()
        candidate_features = selection.loc[
            selection["category"].isin(["core", "conditional"]), "feature"
        ].tolist()
        summary = {
            "test_year": test_year,
            "history_years": history_years,
            "history_safe_end": str(safe_end),
            "counts": {key: int(value) for key, value in counts.items()},
            "candidate_feature_count": len(candidate_features),
            "candidate_features": [str(value) for value in candidate_features],
            "point_in_time_safe": True,
        }
        (selection_root / f"selection_for_{test_year}.json").write_text(
            json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        selection_summaries.append(summary)
        print(json.dumps(summary, ensure_ascii=False), flush=True)
        del correlation, selection
        gc.collect()

    config = {
        "protocol_version": PROTOCOL["protocol_version"],
        "protocol_path": str(PROTOCOL_PATH),
        "store": str(store),
        "horizon": manifest["horizon"],
        "feature_count": len(feature_names),
        "years": sorted(set(args.years)),
        "selection_years": sorted(set(args.selection_years)),
        "sample_per_year": args.sample_per_year,
        "max_shards": args.max_shards,
        "classification_thresholds": {
            "minimum_coverage": 0.90,
            "core_minimum_abs_median_rank_ic": 0.01,
            "core_minimum_sign_consistency": 0.60,
            "core_minimum_abs_median_rank_icir": 0.15,
            "redundancy_absolute_spearman": 0.90,
        },
        "label_boundary_purge_trading_days": horizon + 1,
        "selection_summaries": selection_summaries,
        "status": "complete",
    }
    (output / "config.json").write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
