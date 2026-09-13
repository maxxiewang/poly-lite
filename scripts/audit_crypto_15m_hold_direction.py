#!/usr/bin/env python3
"""Offline audit of saved hold results; no database, account or trading access.

Opposite-side values below are price-history sensitivities, not executable
reverse-strategy backtests. They use only observations at/before each signal.
"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

import backtest_polymarket_crypto_15m_threshold_grid as fixed
import backtest_polymarket_crypto_15m_single_entry_hold as hold

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "output/crypto/15m/raw"
SAVED = ROOT / "output/crypto/15m/experiments/single_entry_hold_exact_caps_20260913"
OUT = ROOT / "output/crypto/15m/experiments/hold_direction_audit_20260913"


def stamp(value: str) -> int:
    return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp())


def wilson(wins: int, count: int) -> list[float]:
    if not count:
        return []
    z = 1.959963984540054
    p = wins / count
    den = 1 + z * z / count
    middle = (p + z * z / (2 * count)) / den
    radius = z * ((p * (1 - p) / count + z * z / (4 * count**2))**.5) / den
    return [round(middle - radius, 6), round(middle + radius, 6)]


def summary(rows: list[dict]) -> dict:
    count = len(rows)
    wins = sum(r["won"] == "true" for r in rows)
    prices = [float(r["entry_observed_price_cents"]) / 100 for r in rows]
    pnls = [float(r["observed_entry_net_pnl_cents"]) / 100 for r in rows]
    total_cost = sum(p + r["fee"] for p, r in zip(prices, rows))
    daily: dict[str, float] = {}
    longest = streak = 0
    for r in sorted(rows, key=lambda r: r["entry_time_utc"]):
        pnl = float(r["observed_entry_net_pnl_cents"]) / 100
        day = r["window_start_utc"][:10]
        daily[day] = daily.get(day, 0) + pnl
        streak = streak + 1 if r["won"] == "false" else 0
        longest = max(longest, streak)
    return {
        "signals": count, "wins": wins, "hit_rate": wins / count if count else None,
        "wilson_95_iid_only": wilson(wins, count),
        "mean_observed_price_cents": 100 * sum(prices) / count if count else None,
        "threshold_assumed_pnl_usd_one_share": sum(float(r["assumed_threshold_net_pnl_cents"]) / 100 for r in rows),
        "observed_pnl_usd_one_share": sum(pnls),
        "observed_cost_including_fee_usd": total_cost,
        "observed_roi": sum(pnls) / total_cost if total_cost else None,
        "observed_pnl_per_signal_cents": 100 * sum(pnls) / count if count else None,
        "fixed_total_budget_1_10_sensitivity_pnl_usd": sum(1.10 * (float(r["won"] == "true") / (p + r["fee"]) - 1) for p, r in zip(prices, rows)),
        "active_utc_days": len(daily), "negative_active_utc_days": sum(x < 0 for x in daily.values()),
        "max_consecutive_losing_signals": longest,
    }


def paired_summary(rows: list[dict]) -> dict:
    return {
        "signals": len(rows),
        "forward_observed_net_usd_one_share": sum(r["forward_net"] for r in rows),
        "opposite_observed_net_usd_one_share": sum(r["opposite_net"] for r in rows),
        "opposite_wins": sum(r["opposite_won"] for r in rows),
        "mean_opposite_observed_cents": 100 * sum(r["opposite_price"] for r in rows) / len(rows) if rows else None,
        "max_opposite_age_seconds": max((r["opposite_age_seconds"] for r in rows), default=None),
    }


def main() -> None:
    event_path, price_path, metadata_path = fixed.input_paths(RAW, 60)
    events = fixed.read_rows(event_path)
    by_key = {(e["asset"], e["event_slug"]): e for e in events}
    histories = fixed.load_histories(price_path, {"BTC", "ETH"})
    result = {
        "experiment_key": "research_hold_direction_audit_20260913_v1",
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "input_window": json.loads(metadata_path.read_text())["window"],
        "assumptions": [
            "Offline public historical files only; no production DB, environment, account or order access.",
            "One share per signal; settlement 0/1; fee 0.07*p*(1-p) where events say fees enabled.",
            "Observed prices are one-minute price history, not asks or guaranteed fills; no latency, spread, depth, partial fills or rebates.",
            "Reverse uses the opposite token's latest observation at or before the ORIGINAL forward signal. Exact-time subset is reported separately.",
            "Forward-cap subset is defined by original price <=72c BTC / <=73c ETH; it is not a simulated reverse execution cap.",
            "Fixed-total-budget 1.10 is a mathematical sensitivity including fees, not SDK amount semantics or live PnL.",
            "Temporal splits reuse selected parameters and are not independent validation after parameter selection.",
            "Wilson intervals assume independent Bernoulli trials; market clustering and parameter selection invalidate treating these as robust confidence bounds.",
        ],
        "input_sha256": {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in (event_path, price_path, metadata_path)},
        "strategies": {},
    }
    for asset, minute, threshold, cap in [("BTC", 13, 67, 72), ("ETH", 14, 68, 73)]:
        folder = SAVED / f"{asset.lower()}_{minute}m_{threshold}c_cap{cap}"
        actions_path = next(folder.glob("*actions*.csv"))
        rows = fixed.read_rows(actions_path)
        reconstructed = []
        for event in events:
            if event["asset"] == asset:
                row, _ = hold.one_entry_row(event, histories, start_minute=minute,
                    threshold_cents=threshold, max_staleness_seconds=90, execution_cap_cents=cap)
                if row is not None:
                    reconstructed.append(row)
        assert [{k: str(v) for k, v in r.items()} for r in reconstructed] == rows, "Saved replay changed"
        paired = []
        boundary_dependent = cap_boundary_dependent = 0
        boundary_example = None
        for row in rows:
            event = by_key[(asset, row["event_slug"])]
            enabled = fixed.truthy(event["fees_enabled"])
            p = float(row["entry_observed_price_cents"]) / 100
            row["fee"] = fixed.fee_cents(p, enabled) / 100
            won = row["won"] == "true"
            assert abs((float(won) - p - row["fee"]) - float(row["observed_entry_net_pnl_cents"]) / 100) < .00000051
            entry_ts = stamp(row["entry_time_utc"])
            start_ts = stamp(event["window_start_utc"]) + minute * 60
            same_field = "up_token_id" if row["outcome"] == "Up" else "down_token_id"
            opp_field = "down_token_id" if row["outcome"] == "Up" else "up_token_id"
            own_points = histories[(asset, row["event_slug"], event[same_field])]
            post_start_below = any(start_ts <= t < entry_ts and px < threshold / 100 for t, px in own_points)
            if not post_start_below:
                boundary_dependent += 1
                cap_boundary_dependent += row["cap_eligible"] == "true"
                if boundary_example is None and row["cap_eligible"] == "true":
                    before = fixed.latest_point(own_points, start_ts, 90)
                    boundary_example = {"event_slug": row["event_slug"], "outcome": row["outcome"],
                        "signal_window_start_utc": datetime.fromtimestamp(start_ts, timezone.utc).isoformat(),
                        "arming_observation_utc": datetime.fromtimestamp(before[0], timezone.utc).isoformat() if before else None,
                        "arming_observed_cents": before[1] * 100 if before else None,
                        "entry_time_utc": row["entry_time_utc"], "entry_observed_cents": p * 100}
            opposite = fixed.latest_point(histories[(asset, row["event_slug"], event[opp_field])], entry_ts, 90)
            if opposite:
                opp_ts, q = opposite
                opp_fee = fixed.fee_cents(q, enabled) / 100
                opposite_net = float(not won) - q - opp_fee
                forward_net = float(won) - p - row["fee"]
                assert abs(forward_net + opposite_net - (1 - p - q - row["fee"] - opp_fee)) < 1e-10
                paired.append({"window_start_utc": row["window_start_utc"],
                    "forward_cap_eligible": row["cap_eligible"] == "true", "opposite_age_seconds": entry_ts - opp_ts,
                    "forward_net": forward_net, "opposite_net": opposite_net,
                    "opposite_price": q, "opposite_won": not won})
        cap_rows = [r for r in rows if r["cap_eligible"] == "true"]
        splits = {}
        for label, start, end in [
            ("first_20d", "2026-07-10T15:39:17Z", "2026-07-30T15:39:17Z"),
            ("middle_20d", "2026-07-30T15:39:17Z", "2026-08-19T15:39:17Z"),
            ("last_20d", "2026-08-19T15:39:17Z", "2026-09-08T15:39:17Z")]:
            splits[label] = summary([r for r in cap_rows if stamp(start) <= stamp(r["window_start_utc"]) < stamp(end)])
        result["strategies"][asset] = {
            "parameters": {"start_minute": minute, "threshold_cents": threshold, "forward_execution_cap_cents": cap},
            "saved_replay_exactly_reproduced": True,
            "all_signals": summary(rows), "forward_cap_eligible": summary(cap_rows),
            "forward_cap_excluded": summary([r for r in rows if r["cap_eligible"] != "true"]),
            "no_post_start_below_observation": {"all": boundary_dependent, "cap_eligible": cap_boundary_dependent},
            "pre_start_arming_example": boundary_example,
            "reverse_same_timestamp_only": paired_summary([r for r in paired if r["opposite_age_seconds"] == 0]),
            "reverse_latest_at_or_before_90s": paired_summary(paired),
            "reverse_same_timestamp_forward_cap_subset": paired_summary([r for r in paired if r["opposite_age_seconds"] == 0 and r["forward_cap_eligible"]]),
            "forward_cap_temporal_splits": splits,
        }
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / "audit.json"
    path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
