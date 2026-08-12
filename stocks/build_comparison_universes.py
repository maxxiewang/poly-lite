"""Build the five frozen point-in-time universes from one daily snapshot."""

from __future__ import annotations

from collections.abc import Iterable, Mapping

import pandas as pd

from universe_comparison import UNIVERSE_SPEC


INDEX_IDS = ("csi300", "csi500", "csi1000")
REQUIRED_COLUMNS = {
    "code",
    "float_mv",
    "amount_244_mean",
    "listing_trading_days",
    "is_st",
    "paused",
}


def normalize_code(value: object) -> str:
    code = str(value).split(".", 1)[0].strip()
    return code.zfill(6) if code.isdigit() else code


def is_chinext(code: str) -> bool:
    return normalize_code(code).startswith(("300", "301"))


def _normalized_memberships(
    memberships: Mapping[str, Iterable[object]],
) -> dict[str, set[str]]:
    missing = set(INDEX_IDS).difference(memberships)
    if missing:
        raise ValueError(f"missing historical index memberships: {sorted(missing)}")
    normalized = {
        name: {normalize_code(code) for code in memberships[name]}
        for name in INDEX_IDS
    }
    overlaps = {
        "csi300/csi500": normalized["csi300"] & normalized["csi500"],
        "csi300/csi1000": normalized["csi300"] & normalized["csi1000"],
        "csi500/csi1000": normalized["csi500"] & normalized["csi1000"],
    }
    nonempty = {name: values for name, values in overlaps.items() if values}
    if nonempty:
        details = ", ".join(f"{name}={len(values)}" for name, values in nonempty.items())
        raise ValueError(f"historical index memberships unexpectedly overlap: {details}")
    return normalized


def build_comparison_universes(
    snapshot: pd.DataFrame,
    memberships: Mapping[str, Iterable[object]],
) -> dict[str, list[str]]:
    """Return eligible codes for all five universes at a single historical date."""
    missing_columns = REQUIRED_COLUMNS.difference(snapshot.columns)
    if missing_columns:
        raise ValueError(f"snapshot missing columns: {sorted(missing_columns)}")

    frame = snapshot.copy()
    frame["code"] = frame["code"].map(normalize_code)
    frame = frame.drop_duplicates("code", keep="last")
    minimum_days = UNIVERSE_SPEC["shared_eligibility"]["minimum_listing_trading_days"]
    eligible = frame.loc[
        (~frame["is_st"].fillna(True).astype(bool))
        & (~frame["paused"].fillna(True).astype(bool))
        & (frame["listing_trading_days"] >= minimum_days)
        & frame["float_mv"].notna()
        & frame["amount_244_mean"].notna()
        & (frame["amount_244_mean"] > 0)
    ].copy()

    index_sets = _normalized_memberships(memberships)
    eligible_codes = set(eligible["code"])
    output = {
        name: sorted(eligible_codes & index_sets[name])
        for name in INDEX_IDS
    }

    index_union = set().union(*(index_sets[name] for name in INDEX_IDS))
    remainder = eligible.loc[~eligible["code"].isin(index_union)].copy()
    if remainder.empty:
        output["other_smallcap_1000"] = []
        output["chinext_ex_300_500_1000"] = []
        return output

    liquidity_cutoff = remainder["amount_244_mean"].quantile(0.20)
    liquid_remainder = remainder.loc[remainder["amount_244_mean"] >= liquidity_cutoff]
    other_smallcap = liquid_remainder.sort_values(
        ["float_mv", "amount_244_mean", "code"],
        ascending=[False, False, True],
        kind="stable",
    ).head(1000)
    output["other_smallcap_1000"] = sorted(other_smallcap["code"])
    output["chinext_ex_300_500_1000"] = sorted(
        code for code in remainder["code"] if is_chinext(code)
    )
    return output
