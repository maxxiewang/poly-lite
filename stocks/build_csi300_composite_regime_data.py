"""Build the frozen v1 composite A-share market-regime inputs.

The output is deliberately small and disk-backed.  It combines CSI All Share
and CSI300 index trends with point-in-time CSI300 breadth and limit-down stress.
Every value for date t uses only information known by the close of date t.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qlib-dir", type=Path, required=True)
    parser.add_argument("--membership", type=Path, required=True)
    parser.add_argument("--csi300", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--start", default="2022-01-01")
    parser.add_argument("--end", default="2026-08-07")
    return parser.parse_args()


def linear_score(value: pd.Series, low: float, high: float, points: float) -> pd.Series:
    return ((value - low) / (high - low)).clip(0.0, 1.0) * points


def rolling_percentile_last(series: pd.Series, window: int, min_periods: int) -> pd.Series:
    def percentile(values: np.ndarray) -> float:
        valid = values[np.isfinite(values)]
        if not len(valid):
            return np.nan
        return float((valid <= valid[-1]).mean())

    return series.rolling(window, min_periods=min_periods).apply(percentile, raw=True)


def load_member_prices(
    qlib_dir: Path, membership: pd.DataFrame, start: str, end: str
) -> pd.DataFrame:
    import qlib
    from qlib.config import REG_CN
    from qlib.data import D

    qlib.init(provider_uri=str(qlib_dir.resolve()), region=REG_CN, kernels=1)
    symbols = sorted(membership["instrument"].unique())
    warmup = (pd.Timestamp(start) - pd.Timedelta(days=190)).strftime("%Y-%m-%d")
    frame = D.features(
        symbols,
        ["$close", "$change", "$limit_rate", "$paused"],
        start_time=warmup,
        end_time=end,
        freq="day",
    ).rename(
        columns={
            "$close": "close",
            "$change": "change",
            "$limit_rate": "limit_rate",
            "$paused": "paused",
        }
    )
    return frame.reset_index().sort_values(["instrument", "datetime"])


def attach_point_in_time_membership(prices: pd.DataFrame, membership: pd.DataFrame) -> pd.DataFrame:
    prices = prices.copy()
    prices["month"] = prices["datetime"].dt.strftime("%Y-%m")
    allowed = membership[["month", "instrument"]].drop_duplicates()
    # January membership is used only for the pre-2022 moving-average warm-up.
    first_month = allowed["month"].min()
    warmup = prices["month"] < first_month
    if warmup.any():
        january = allowed.loc[allowed["month"] == first_month, "instrument"]
        synthetic = pd.DataFrame(
            {
                "month": prices.loc[warmup, "month"].unique().repeat(len(january)),
                "instrument": np.tile(january.to_numpy(), prices.loc[warmup, "month"].nunique()),
            }
        )
        allowed = pd.concat([allowed, synthetic], ignore_index=True).drop_duplicates()
    return prices.merge(allowed.assign(is_member=True), on=["month", "instrument"], how="inner")


def build_state(
    all_share: pd.DataFrame,
    csi300: pd.DataFrame,
    member_prices: pd.DataFrame,
    start: str,
    end: str,
) -> pd.DataFrame:
    members = member_prices.copy()
    if "ma20" not in members or "ma60" not in members:
        grouped = members.groupby("instrument", sort=False)
        members["ma20"] = grouped["close"].transform(
            lambda x: x.rolling(20, min_periods=20).mean()
        )
        members["ma60"] = grouped["close"].transform(
            lambda x: x.rolling(60, min_periods=60).mean()
        )
    members["above_ma20"] = members["close"] > members["ma20"]
    members["above_ma60"] = members["close"] > members["ma60"]
    members["tradable"] = members["paused"].fillna(1.0).eq(0.0) & members["close"].notna()
    members["limit_down"] = (
        members["tradable"]
        & members["limit_rate"].notna()
        & (members["change"] <= -members["limit_rate"])
    )
    daily = members.groupby("datetime").agg(
        breadth_ma20=("above_ma20", "mean"),
        breadth_ma60=("above_ma60", "mean"),
        limit_down_share=("limit_down", "mean"),
        member_count=("instrument", "nunique"),
    )

    broad = all_share.set_index("date")["close"].astype(float).rename("all_share_close")
    c300 = csi300.set_index("date")["close"].astype(float).rename("csi300_close")
    state = pd.concat([broad, c300, daily], axis=1).sort_index()
    for prefix in ["all_share", "csi300"]:
        close = state[f"{prefix}_close"]
        state[f"{prefix}_ma20"] = close.rolling(20, min_periods=20).mean()
        state[f"{prefix}_ma60"] = close.rolling(60, min_periods=60).mean()
        state[f"{prefix}_ma120"] = close.rolling(120, min_periods=120).mean()

    broad_return = state["all_share_close"].pct_change(fill_method=None)
    state["realized_vol20"] = broad_return.rolling(20, min_periods=20).std() * np.sqrt(252)
    state["vol_percentile252"] = rolling_percentile_last(
        state["realized_vol20"], window=252, min_periods=60
    )
    state["drawdown60"] = state["all_share_close"] / state["all_share_close"].rolling(
        60, min_periods=60
    ).max() - 1.0

    # Frozen v1 score: trend 30 + breadth 30 + volatility 25 + stress 15.
    trend = pd.Series(0.0, index=state.index)
    for prefix in ["all_share", "csi300"]:
        trend += (state[f"{prefix}_close"] > state[f"{prefix}_ma120"]).astype(float) * 7.5
        trend += (state[f"{prefix}_ma20"] > state[f"{prefix}_ma60"]).astype(float) * 7.5
    state["trend_score"] = trend
    state["breadth_score"] = linear_score(state["breadth_ma20"], 0.35, 0.65, 15.0) + linear_score(
        state["breadth_ma60"], 0.35, 0.65, 15.0
    )
    state["volatility_score"] = (1.0 - state["vol_percentile252"]).clip(0.0, 1.0) * 25.0
    state["stress_score"] = linear_score(state["drawdown60"], -0.15, 0.0, 10.0) + (
        1.0 - (state["limit_down_share"] / 0.05).clip(0.0, 1.0)
    ) * 5.0
    state["composite_score"] = state[
        ["trend_score", "breadth_score", "volatility_score", "stress_score"]
    ].sum(axis=1, min_count=4)

    score = state["composite_score"]
    exposure = pd.Series(0.10, index=state.index)
    exposure.loc[score >= 35] = 0.30
    exposure.loc[score >= 50] = 0.55
    exposure.loc[score >= 65] = 0.75
    exposure.loc[score >= 80] = 0.95
    exposure.loc[state["drawdown60"] <= -0.15] = np.minimum(
        exposure.loc[state["drawdown60"] <= -0.15], 0.25
    )
    exposure.loc[state["limit_down_share"] >= 0.05] = np.minimum(
        exposure.loc[state["limit_down_share"] >= 0.05], 0.15
    )
    vol_emergency = (state["vol_percentile252"] >= 0.95) & (
        state["all_share_close"] < state["all_share_ma120"]
    )
    exposure.loc[vol_emergency] = np.minimum(exposure.loc[vol_emergency], 0.25)
    state["target_exposure"] = exposure
    return state.loc[pd.Timestamp(start) : pd.Timestamp(end)].reset_index(names="date")


def main() -> int:
    args = parse_args()
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists: {output}")
    output.mkdir(parents=True)
    membership = pd.read_parquet(args.membership.resolve())
    membership["month"] = membership["month"].astype(str)
    csi300 = pd.read_parquet(args.csi300.resolve())
    csi300["date"] = pd.to_datetime(csi300["date"])
    # This strategy trades only the CSI300.  Use its index as the reproducible
    # broad-market proxy as well; no live web request is needed to rebuild it.
    all_share = csi300.copy()
    prices = load_member_prices(args.qlib_dir, membership, args.start, args.end)
    # Compute each stock's moving averages on its uninterrupted price history,
    # then apply the membership mask.  Computing after the mask would silently
    # collapse months when a stock was outside the index.
    grouped = prices.groupby("instrument", sort=False)
    prices["ma20"] = grouped["close"].transform(lambda x: x.rolling(20, min_periods=20).mean())
    prices["ma60"] = grouped["close"].transform(lambda x: x.rolling(60, min_periods=60).mean())
    prices = attach_point_in_time_membership(prices, membership)
    state = build_state(all_share, csi300, prices, args.start, args.end)
    required = ["composite_score", "target_exposure", "breadth_ma20", "breadth_ma60"]
    if state[required].isna().any().any():
        raise RuntimeError(f"Composite state has missing values: {state[required].isna().sum().to_dict()}")
    state.to_parquet(output / "composite_regime_daily.parquet", compression="zstd", index=False)
    state.to_csv(output / "composite_regime_daily.csv", index=False)
    manifest = {
        "status": "complete",
        "version": "composite_v1_frozen_2026-08-12",
        "rows": len(state),
        "start": state.date.min().strftime("%Y-%m-%d"),
        "end": state.date.max().strftime("%Y-%m-%d"),
        "components": {"trend": 30, "breadth": 30, "volatility": 25, "stress": 15},
        "trend_and_volatility_index": "CSI300 (local daily series)",
        "breadth_and_limit_stress_universe": "point-in-time CSI300 membership",
        "uses_future_data": False,
        "diagnostic_only": True,
    }
    (output / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(manifest, ensure_ascii=False, indent=2), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
