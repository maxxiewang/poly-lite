#!/usr/bin/env python3
"""Train and evaluate a Qlib Alpha158 + LightGBM model on local BIN data."""

from __future__ import annotations

import argparse
import json
import os
import time
from pathlib import Path

import numpy as np
import pandas as pd

from research_protocol import BASELINE, PROTOCOL, enforce_protocol, protocol_deviations, protocol_record


SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_QLIB_DIR = SCRIPT_DIR / "data" / "qlib_bin"
DEFAULT_OUTPUT = SCRIPT_DIR / "artifacts" / "alpha158_lgbm" / "full"
DEFAULT_SEGMENTS = {
    "train": ("2017-01-01", "2022-12-31"),
    "valid": ("2023-01-01", "2024-06-30"),
    "test": ("2024-07-01", "2026-08-07"),
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train Qlib Alpha158 with LightGBM")
    parser.add_argument("--qlib-dir", type=Path, default=DEFAULT_QLIB_DIR)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--market", default=PROTOCOL["universe"]["market"], help="Qlib instrument universe")
    parser.add_argument("--limit-symbols", type=int, help="Use the first N symbols for a smoke test")
    parser.add_argument("--train-start", default=DEFAULT_SEGMENTS["train"][0])
    parser.add_argument("--train-end", default=DEFAULT_SEGMENTS["train"][1])
    parser.add_argument("--valid-start", default=DEFAULT_SEGMENTS["valid"][0])
    parser.add_argument("--valid-end", default=DEFAULT_SEGMENTS["valid"][1])
    parser.add_argument("--test-start", default=DEFAULT_SEGMENTS["test"][0])
    parser.add_argument("--test-end", default=DEFAULT_SEGMENTS["test"][1])
    parser.add_argument(
        "--horizon", type=int, default=BASELINE["horizon_trading_days"],
        help="Forward return horizon in trading days",
    )
    parser.add_argument("--num-boost-round", type=int, default=1000)
    parser.add_argument("--early-stopping-rounds", type=int, default=50)
    parser.add_argument("--threads", type=int, default=min(6, os.cpu_count() or 1))
    parser.add_argument("--seed", type=int, default=BASELINE["seed"])
    parser.add_argument(
        "--allow-protocol-deviation", action="store_true",
        help="Allow a diagnostic run that cannot promote the production baseline",
    )
    return parser.parse_args()


def validate_args(args: argparse.Namespace) -> dict[str, tuple[str, str]]:
    if args.horizon <= 0 or args.num_boost_round <= 0 or args.early_stopping_rounds <= 0:
        raise SystemExit("horizon, num-boost-round, and early-stopping-rounds must be positive")
    if args.threads <= 0:
        raise SystemExit("threads must be positive")
    if args.limit_symbols is not None and args.limit_symbols <= 1:
        raise SystemExit("limit-symbols must be greater than 1 for cross-sectional training")
    segments = {
        "train": (args.train_start, args.train_end),
        "valid": (args.valid_start, args.valid_end),
        "test": (args.test_start, args.test_end),
    }
    parsed = {key: tuple(pd.Timestamp(value) for value in dates) for key, dates in segments.items()}
    if any(start > end for start, end in parsed.values()):
        raise SystemExit("each segment start must be on or before its end")
    if not (parsed["train"][1] < parsed["valid"][0] <= parsed["valid"][1] < parsed["test"][0]):
        raise SystemExit("train, valid, and test segments must be chronological and non-overlapping")
    deviations = protocol_deviations(
        {"market": args.market, "horizon_trading_days": args.horizon, "seed": args.seed},
        {
            "market": PROTOCOL["universe"]["market"],
            "horizon_trading_days": BASELINE["horizon_trading_days"],
            "seed": BASELINE["seed"],
        },
    )
    enforce_protocol(deviations, args.allow_protocol_deviation, "training")
    args.protocol_deviations = deviations
    return segments


def make_label(horizon: int) -> tuple[list[str], list[str]]:
    # Qlib scores at T, trades at T+1, and measures the following holding return.
    return [f"Ref($close, -{horizon + 1})/Ref($close, -1) - 1"], [f"LABEL{horizon}D"]


def purge_segment_boundaries(
    segments: dict[str, tuple[str, str]], calendar: pd.DatetimeIndex, horizon: int
) -> dict[str, tuple[str, str]]:
    """Keep train/valid labels from reaching into the following segment.

    A score at T enters at T+1 and exits at T+horizon+1, so the final
    ``horizon + 1`` feature dates before the next segment are excluded.
    """
    result = {key: tuple(values) for key, values in segments.items()}
    for current, following in (("train", "valid"), ("valid", "test")):
        following_start = pd.Timestamp(segments[following][0])
        prior_dates = calendar[calendar < following_start]
        offset = horizon + 2
        if len(prior_dates) < offset:
            raise ValueError(f"not enough calendar history to purge {current}/{following}")
        safe_end = prior_dates[-offset]
        requested_end = pd.Timestamp(segments[current][1])
        effective_end = min(requested_end, safe_end)
        if effective_end < pd.Timestamp(segments[current][0]):
            raise ValueError(f"purging makes the {current} segment empty")
        result[current] = (segments[current][0], effective_end.strftime("%Y-%m-%d"))
    return result


def calculate_signal_metrics(prediction: pd.Series, label: pd.Series) -> tuple[dict, pd.DataFrame]:
    from qlib.contrib.eva.alpha import calc_ic

    prediction = prediction.rename("score")
    label = label.rename("label")
    aligned = pd.concat([prediction, label], axis=1).dropna()
    ic, rank_ic = calc_ic(aligned["score"], aligned["label"], dropna=True)
    ic_std = float(ic.std())
    rank_ic_std = float(rank_ic.std())
    metrics = {
        "prediction_rows": int(len(prediction)),
        "evaluated_rows": int(len(aligned)),
        "evaluation_days": int(len(ic)),
        "ic": float(ic.mean()),
        "ic_std": ic_std,
        "icir": float(ic.mean() / ic_std) if ic_std > 0 else None,
        "rank_ic": float(rank_ic.mean()),
        "rank_ic_std": rank_ic_std,
        "rank_icir": float(rank_ic.mean() / rank_ic_std) if rank_ic_std > 0 else None,
    }
    daily = pd.DataFrame({"ic": ic, "rank_ic": rank_ic})
    return metrics, daily


def serialise_config(args: argparse.Namespace, segments: dict, instruments, symbol_count: int) -> dict:
    return {
        "qlib_dir": str(args.qlib_dir.resolve()),
        "output": str(args.output.resolve()),
        "market": args.market,
        "instruments": instruments if isinstance(instruments, str) else list(instruments),
        "symbol_count": symbol_count,
        "segments": segments,
        "horizon": args.horizon,
        "num_boost_round": args.num_boost_round,
        "early_stopping_rounds": args.early_stopping_rounds,
        "threads": args.threads,
        "seed": args.seed,
        "research_protocol": protocol_record(args.protocol_deviations, "training"),
    }


def main() -> None:
    args = parse_args()
    segments = validate_args(args)
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists: {output}. Choose a new --output directory.")
    output.mkdir(parents=True)

    import lightgbm
    import qlib
    from qlib.config import REG_CN
    from qlib.contrib.data.handler import Alpha158
    from qlib.contrib.model.gbdt import LGBModel
    from qlib.data import D
    from qlib.data.dataset import DatasetH
    from qlib.data.dataset.handler import DataHandlerLP
    from qlib.workflow import R

    started = time.time()
    qlib.init(provider_uri=str(args.qlib_dir.resolve()), region=REG_CN, kernels=1)
    calendar = pd.DatetimeIndex(D.calendar(freq="day"))
    requested_segments = segments
    segments = purge_segment_boundaries(requested_segments, calendar, args.horizon)
    print(f"Purged segments: {segments}", flush=True)
    market_config = D.instruments(args.market)
    market_symbols = sorted(D.list_instruments(market_config, as_list=True))
    if args.limit_symbols is not None:
        market_symbols = market_symbols[: args.limit_symbols]
        instruments = market_symbols
    else:
        instruments = args.market
    print(f"Universe: {len(market_symbols)} symbols", flush=True)

    label = make_label(args.horizon)
    handler = Alpha158(
        instruments=instruments,
        start_time=segments["train"][0],
        end_time=segments["test"][1],
        fit_start_time=segments["train"][0],
        fit_end_time=segments["train"][1],
        label=label,
    )
    dataset = DatasetH(handler=handler, segments=segments)
    train_shape = dataset.prepare("train", col_set=["feature", "label"], data_key=DataHandlerLP.DK_L).shape
    valid_shape = dataset.prepare("valid", col_set=["feature", "label"], data_key=DataHandlerLP.DK_L).shape
    print(f"Prepared train={train_shape}, valid={valid_shape}", flush=True)

    model = LGBModel(
        loss="mse",
        colsample_bytree=0.8879,
        learning_rate=0.2,
        subsample=0.8789,
        lambda_l1=205.6999,
        lambda_l2=580.9768,
        max_depth=8,
        num_leaves=210,
        num_threads=args.threads,
        seed=args.seed,
        feature_fraction_seed=args.seed,
        bagging_seed=args.seed,
        data_random_seed=args.seed,
        deterministic=True,
        force_col_wise=True,
        num_boost_round=args.num_boost_round,
        early_stopping_rounds=args.early_stopping_rounds,
    )
    evals_result: dict = {}
    mlruns = output / "mlruns"
    R.set_uri(str(mlruns))
    with R.start(experiment_name="alpha158_lgbm", recorder_name=output.name):
        model.fit(dataset, evals_result=evals_result, verbose_eval=20)

    prediction = model.predict(dataset, segment="test").rename("score")
    raw_label = dataset.prepare("test", col_set="label", data_key=DataHandlerLP.DK_R).iloc[:, 0]
    raw_label.name = "label"
    metrics, daily_ic = calculate_signal_metrics(prediction, raw_label)

    prediction_frame = pd.concat([prediction, raw_label], axis=1)
    prediction_frame.to_parquet(output / "predictions.parquet", compression="zstd")
    daily_ic.to_csv(output / "daily_ic.csv", index_label="date")
    latest_date = prediction.index.get_level_values("datetime").max()
    latest = prediction.xs(latest_date, level="datetime").sort_values(ascending=False).rename("score")
    latest.to_csv(output / "latest_scores.csv", index_label="instrument")

    feature_frame = dataset.prepare("test", col_set="feature", data_key=DataHandlerLP.DK_I)
    feature_names = list(feature_frame.columns.get_level_values(-1))
    importance = pd.DataFrame(
        {
            "feature": feature_names,
            "gain": model.model.feature_importance(importance_type="gain"),
            "split": model.model.feature_importance(importance_type="split"),
        }
    ).sort_values("gain", ascending=False)
    importance.to_csv(output / "feature_importance.csv", index=False)
    model.model.save_model(str(output / "lightgbm_model.txt"))
    model.to_pickle(output / "qlib_model.pkl")

    config = serialise_config(args, segments, instruments, len(market_symbols))
    config["requested_segments"] = requested_segments
    config["boundary_purge_trading_days"] = args.horizon + 1
    config.update({"qlib_version": qlib.__version__, "lightgbm_version": lightgbm.__version__})
    (output / "config.json").write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8")
    (output / "training_curve.json").write_text(
        json.dumps(evals_result, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    metrics.update(
        {
            "best_iteration": int(model.model.best_iteration),
            "train_rows": int(train_shape[0]),
            "valid_rows": int(valid_shape[0]),
            "feature_count": int(train_shape[1] - 1),
            "latest_score_date": latest_date.strftime("%Y-%m-%d"),
            "elapsed_seconds": round(time.time() - started, 3),
            "research_protocol": protocol_record(args.protocol_deviations, "training"),
        }
    )
    (output / "metrics.json").write_text(
        json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(metrics, ensure_ascii=False, indent=2), flush=True)
    print(f"Artifacts: {output}", flush=True)


if __name__ == "__main__":
    main()
