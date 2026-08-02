"""Rolling validation for compact, interpretable TAF+METAR models."""

from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
import pandas as pd

from .config import ProjectConfig, load_config
from .dataset import boost_feature_frame, load_hourly_frame
from .train import regression_metrics
from .train_taf_fusion import prepare_taf_features


BUDGETS = (8, 12, 16, 20)
STRATEGIES = ("correlation", "hybrid")
FORCED_FEATURES = (
    "taf_last_target_tx_c",
    "max_temperature_so_far_c",
    "temperature_c",
    "temperature_change_3h_c",
)
OUTER_VALIDATION_YEARS = (2021, 2022, 2023, 2024)
BOOST_ROUNDS = 1200


def model_params(seed: int) -> dict[str, Any]:
    return {
        "objective": "regression_l1",
        "metric": "l1",
        "learning_rate": 0.02,
        "num_leaves": 7,
        "min_data_in_leaf": 35,
        "feature_fraction": 0.9,
        "bagging_fraction": 0.9,
        "bagging_freq": 1,
        "lambda_l1": 0.2,
        "lambda_l2": 2.0,
        "verbosity": -1,
        "seed": seed,
        "num_threads": 4,
    }


def rank_correlation(values: pd.Series, target: pd.Series) -> float:
    valid = values.notna() & target.notna()
    if valid.sum() < 20 or values.loc[valid].nunique() <= 1:
        return 0.0
    return float(values.loc[valid].rank().corr(target.loc[valid].rank()))


def pearson_correlation(values: pd.Series, target: pd.Series) -> float:
    valid = values.notna() & target.notna()
    if valid.sum() < 20 or values.loc[valid].nunique() <= 1:
        return 0.0
    return float(values.loc[valid].corr(target.loc[valid]))


def candidate_columns(features: pd.DataFrame, train_rows: np.ndarray) -> list[str]:
    train = features.iloc[train_rows]
    return [
        column
        for column in features.columns
        if train[column].nunique(dropna=True) > 1
        and train[column].notna().mean() >= 0.05
    ]


def feature_scores(
    features: pd.DataFrame,
    residual_target: pd.Series,
    train_rows: np.ndarray,
    seed: int,
) -> pd.DataFrame:
    columns = candidate_columns(features, train_rows)
    train_x = features.iloc[train_rows][columns]
    train_y = residual_target.iloc[train_rows]
    pearson = pd.Series(
        {
            column: abs(pearson_correlation(train_x[column], train_y))
            for column in columns
        }
    )
    spearman = pd.Series(
        {
            column: abs(rank_correlation(train_x[column], train_y))
            for column in columns
        }
    )
    correlation_rank = (
        pearson.rank(pct=True, method="average")
        + spearman.rank(pct=True, method="average")
    ) / 2.0
    rank_model = lgb.train(
        model_params(seed),
        lgb.Dataset(train_x, label=train_y),
        num_boost_round=600,
    )
    gain = pd.Series(
        rank_model.feature_importance(importance_type="gain"),
        index=rank_model.feature_name(),
        dtype=float,
    ).reindex(columns, fill_value=0.0)
    gain_rank = gain.rank(pct=True, method="average")
    return pd.DataFrame(
        {
            "feature": columns,
            "abs_pearson": pearson.reindex(columns).to_numpy(),
            "abs_spearman": spearman.reindex(columns).to_numpy(),
            "gain": gain.reindex(columns).to_numpy(),
            "correlation_score": correlation_rank.reindex(columns).to_numpy(),
            "hybrid_score": (
                0.5 * correlation_rank + 0.5 * gain_rank
            ).reindex(columns).to_numpy(),
        }
    ).set_index("feature")


def select_features(
    features: pd.DataFrame,
    scores: pd.DataFrame,
    train_rows: np.ndarray,
    budget: int,
    strategy: str,
    redundancy_threshold: float = 0.95,
) -> list[str]:
    score_column = (
        "correlation_score" if strategy == "correlation" else "hybrid_score"
    )
    ordered = scores.sort_values(score_column, ascending=False).index.tolist()
    selected = [
        name for name in FORCED_FEATURES if name in scores.index
    ]
    train = features.iloc[train_rows]
    for candidate in ordered:
        if candidate in selected:
            continue
        redundant = False
        for existing in selected:
            pair = train[[candidate, existing]].dropna()
            if len(pair) < 20 or (pair.nunique() <= 1).any():
                continue
            correlation = pair[candidate].rank().corr(pair[existing].rank())
            if pd.notna(correlation) and abs(correlation) >= redundancy_threshold:
                redundant = True
                break
        if not redundant:
            selected.append(candidate)
        if len(selected) == budget:
            break
    if len(selected) < budget:
        for candidate in ordered:
            if candidate not in selected:
                selected.append(candidate)
            if len(selected) == budget:
                break
    return selected


def fit_predict(
    features: pd.DataFrame,
    residual_target: pd.Series,
    taf_anchor: pd.Series,
    max_so_far: pd.Series,
    train_rows: np.ndarray,
    validation_rows: np.ndarray,
    columns: list[str],
    seed: int,
) -> tuple[np.ndarray, lgb.Booster]:
    model = lgb.train(
        model_params(seed),
        lgb.Dataset(
            features.iloc[train_rows][columns],
            label=residual_target.iloc[train_rows],
        ),
        num_boost_round=BOOST_ROUNDS,
    )
    residual = model.predict(features.iloc[validation_rows][columns])
    prediction = (
        taf_anchor.iloc[validation_rows].to_numpy() + residual
    )
    prediction = np.maximum(
        prediction, max_so_far.iloc[validation_rows].to_numpy()
    )
    return prediction, model


def compact_metrics(actual: np.ndarray, predicted: np.ndarray) -> dict[str, float]:
    result = regression_metrics(actual, predicted)
    error = np.abs(predicted - actual)
    result.update(
        {
            "within_2_0c": float(np.mean(error <= 2.0)),
            "over_2_0c": int(np.sum(error > 2.0)),
            "max_abs_error_c": float(np.max(error)),
        }
    )
    return result


def build_experiment_frame(
    config: ProjectConfig,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    hourly = load_hourly_frame(config.data.processed_csv)
    rows = hourly["local_hour"].eq(12) & hourly[
        "primary_training_eligible"
    ].eq(1)
    daily = hourly.loc[rows].reset_index(drop=True)
    metar = boost_feature_frame(hourly).loc[rows].reset_index(drop=True)
    taf = pd.read_csv(config.data.taf_daily_12h_csv)
    taf = taf.set_index("local_date").loc[
        daily["local_date"].astype(str)
    ].reset_index(drop=True)
    features = pd.concat(
        [metar, prepare_taf_features(taf)], axis=1
    )
    return daily, features


def run(config: ProjectConfig) -> dict[str, Any]:
    daily, features = build_experiment_frame(config)
    actual = daily["daily_max_reported_temperature_c"].astype(float)
    taf_anchor = features["taf_last_target_tx_c"].astype(float)
    max_so_far = daily["max_temperature_so_far_c"].astype(float)
    residual_target = actual - taf_anchor
    years = pd.to_datetime(daily["local_date"]).dt.year
    fold_records: list[dict[str, Any]] = []
    predictions: list[pd.DataFrame] = []
    selection_counts: dict[str, Counter[str]] = {
        f"{strategy}_{budget}": Counter()
        for strategy in STRATEGIES
        for budget in BUDGETS
    }

    for validation_year in OUTER_VALIDATION_YEARS:
        train_rows = np.flatnonzero(years < validation_year)
        validation_rows = np.flatnonzero(years == validation_year)
        scores = feature_scores(
            features,
            residual_target,
            train_rows,
            int(config.training["seed"]) + validation_year,
        )
        actual_validation = actual.iloc[validation_rows].to_numpy()
        taf_prediction = np.maximum(
            taf_anchor.iloc[validation_rows].to_numpy(),
            max_so_far.iloc[validation_rows].to_numpy(),
        )
        predictions.append(
            pd.DataFrame(
                {
                    "local_date": daily.iloc[validation_rows][
                        "local_date"
                    ].astype(str),
                    "validation_year": validation_year,
                    "strategy": "taf_direct",
                    "budget": 1,
                    "actual_daily_max_c": actual_validation,
                    "prediction_c": taf_prediction,
                }
            )
        )
        fold_records.append(
            {
                "validation_year": validation_year,
                "strategy": "taf_direct",
                "budget": 1,
                "feature_count": 1,
                "features": ["taf_last_target_tx_c"],
                "metrics": compact_metrics(
                    actual_validation, taf_prediction
                ),
            }
        )
        for strategy in STRATEGIES:
            for budget in BUDGETS:
                selected = select_features(
                    features,
                    scores,
                    train_rows,
                    budget,
                    strategy,
                )
                prediction, _ = fit_predict(
                    features,
                    residual_target,
                    taf_anchor,
                    max_so_far,
                    train_rows,
                    validation_rows,
                    selected,
                    int(config.training["seed"]) + validation_year,
                )
                key = f"{strategy}_{budget}"
                selection_counts[key].update(selected)
                fold_records.append(
                    {
                        "validation_year": validation_year,
                        "strategy": strategy,
                        "budget": budget,
                        "feature_count": len(selected),
                        "features": selected,
                        "metrics": compact_metrics(
                            actual_validation, prediction
                        ),
                    }
                )
                predictions.append(
                    pd.DataFrame(
                        {
                            "local_date": daily.iloc[validation_rows][
                                "local_date"
                            ].astype(str),
                            "validation_year": validation_year,
                            "strategy": strategy,
                            "budget": budget,
                            "actual_daily_max_c": actual_validation,
                            "prediction_c": prediction,
                        }
                    )
                )
                print(
                    f"year={validation_year} {strategy}-{budget} "
                    f"mae={fold_records[-1]['metrics']['mae_c']:.4f}C",
                    flush=True,
                )
        full_columns = features.columns.tolist()
        full_prediction, _ = fit_predict(
            features,
            residual_target,
            taf_anchor,
            max_so_far,
            train_rows,
            validation_rows,
            full_columns,
            int(config.training["seed"]) + validation_year,
        )
        fold_records.append(
            {
                "validation_year": validation_year,
                "strategy": "full",
                "budget": len(full_columns),
                "feature_count": len(full_columns),
                "features": full_columns,
                "metrics": compact_metrics(
                    actual_validation, full_prediction
                ),
            }
        )
        predictions.append(
            pd.DataFrame(
                {
                    "local_date": daily.iloc[validation_rows][
                        "local_date"
                    ].astype(str),
                    "validation_year": validation_year,
                    "strategy": "full",
                    "budget": len(full_columns),
                    "actual_daily_max_c": actual_validation,
                    "prediction_c": full_prediction,
                }
            )
        )
        print(
            f"year={validation_year} full-{len(full_columns)} "
            f"mae={fold_records[-1]['metrics']['mae_c']:.4f}C",
            flush=True,
        )

    summary: dict[str, dict[str, Any]] = {}
    grouped: dict[tuple[str, int], list[dict[str, Any]]] = defaultdict(list)
    for record in fold_records:
        grouped[(record["strategy"], record["budget"])].append(record)
    for (strategy, budget), records in grouped.items():
        maes = [record["metrics"]["mae_c"] for record in records]
        key = f"{strategy}_{budget}"
        summary[key] = {
            "strategy": strategy,
            "budget": budget,
            "mean_mae_c": float(np.mean(maes)),
            "std_mae_c": float(np.std(maes)),
            "worst_year_mae_c": float(np.max(maes)),
            "year_mae_c": {
                str(record["validation_year"]): record["metrics"]["mae_c"]
                for record in records
            },
        }
    compact_keys = [
        key
        for key, value in summary.items()
        if value["strategy"] in STRATEGIES
    ]
    best_mean = min(summary[key]["mean_mae_c"] for key in compact_keys)
    eligible = [
        key
        for key in compact_keys
        if summary[key]["mean_mae_c"] <= best_mean + 0.01
    ]
    recommended_key = min(
        eligible,
        key=lambda key: (
            summary[key]["budget"],
            summary[key]["mean_mae_c"],
        ),
    )
    recommended = summary[recommended_key]

    final_train_rows = np.flatnonzero(years <= 2023)
    final_scores = feature_scores(
        features,
        residual_target,
        final_train_rows,
        int(config.training["seed"]),
    )
    final_features = select_features(
        features,
        final_scores,
        final_train_rows,
        int(recommended["budget"]),
        str(recommended["strategy"]),
    )
    final_model = lgb.train(
        model_params(int(config.training["seed"])),
        lgb.Dataset(
            features.iloc[final_train_rows][final_features],
            label=residual_target.iloc[final_train_rows],
        ),
        num_boost_round=BOOST_ROUNDS,
    )

    configured_report = Path(config.training["report_json"])
    configured_checkpoint = Path(config.training["checkpoint"])
    if not configured_report.is_absolute():
        configured_report = config.root / configured_report
    if not configured_checkpoint.is_absolute():
        configured_checkpoint = config.root / configured_checkpoint
    report_dir = configured_report.parent
    checkpoint_dir = configured_checkpoint.parent
    report_dir.mkdir(parents=True, exist_ok=True)
    checkpoint_dir.mkdir(parents=True, exist_ok=True)
    prefix = config.station.icao.lower()
    model_path = checkpoint_dir / f"{prefix}_taf_compact_v1.txt"
    final_model.save_model(str(model_path))
    prediction_path = (
        report_dir / f"{prefix}_taf_compact_rolling_predictions_v1.csv"
    )
    pd.concat(predictions, ignore_index=True).to_csv(
        prediction_path, index=False
    )
    ranking_path = (
        report_dir / f"{prefix}_taf_compact_feature_scores_v1.csv"
    )
    final_scores.sort_values("hybrid_score", ascending=False).to_csv(
        ranking_path
    )
    report = {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "objective": "actual daily Tmax minus causal TAF target-day TX",
        "model": "single LightGBM residual model; no LSTM dependency",
        "boost_rounds": BOOST_ROUNDS,
        "rolling_validation_years": list(OUTER_VALIDATION_YEARS),
        "leakage_controls": {
            "each_fold_uses_only_prior_years_for_ranking_and_fit": True,
            "feature_correlations_use_fold_training_rows_only": True,
            "2025_labels_not_used": True,
        },
        "summary": summary,
        "recommended": {
            **recommended,
            "selection_rule": (
                "smallest compact budget within 0.01C of the best compact "
                "mean rolling-validation MAE"
            ),
            "features": final_features,
        },
        "selection_frequency": {
            key: dict(counter.most_common())
            for key, counter in selection_counts.items()
        },
        "folds": fold_records,
        "artifacts": {
            "model": str(model_path),
            "rolling_predictions_csv": str(prediction_path),
            "feature_scores_csv": str(ranking_path),
        },
    }
    report_path = report_dir / f"{prefix}_taf_compact_report_v1.json"
    report_path.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        f"recommended={recommended_key} "
        f"mean_mae={recommended['mean_mae_c']:.4f}C "
        f"features={','.join(final_features)}",
        flush=True,
    )
    return report


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    args = parser.parse_args()
    run(load_config(args.config))


if __name__ == "__main__":
    main()
