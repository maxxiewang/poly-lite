"""Replay the production model-agreement signal rule on frozen predictions.

This module intentionally contains only the deterministic strategy core.  Data
discovery, weather-regime analysis, and exclusion recommendations are separate
steps so the production rule can be verified in isolation first.
"""

from __future__ import annotations

import argparse
import json
import math
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import Literal

import pandas as pd


AssessmentKind = Literal["signal", "disagreed", "ignored"]
MarketUnit = Literal["C", "F"]


WEATHER_REGIME_COLUMNS = [
    "observed_precipitation_6h",
    "observed_thunderstorm_24h",
    "fog_mist_haze_6h",
    "snow_6h",
    "humid_80pct",
    "low_cloud_2000ft",
    "low_visibility_5000m",
    "windy_6mps",
    "gusty_10mps",
    "falling_pressure_2hpa_6h",
    "taf_precipitation",
    "taf_thunderstorm",
    "taf_fog_mist_haze",
    "taf_amended_or_corrected",
    "complex_weather",
    "clear_dry",
]


@dataclass(frozen=True)
class AgreementAssessment:
    """Result of applying the production agreement rule to two predictions."""

    kind: AssessmentKind
    display: str | None = None
    target_c: int | None = None


def one_decimal_display(value: float) -> str:
    """Return the one-decimal display used for agreement comparisons.

    Python and JavaScript both format ordinary finite binary floats to the
    nearest one-decimal representation. Model predictions are continuous
    floats rather than manually entered decimal ties; explicit boundary cases
    are covered by the cross-language parity tests.
    """

    return f"{float(value):.1f}"


def assess_predictions(
    fusion_prediction_c: float | None,
    metar_prediction_c: float | None,
) -> AgreementAssessment:
    """Mirror ``assessModelPredictions`` from the production worker.

    A signal exists only when both routes have the same one-decimal display and
    that common display is a whole Celsius degree. Matching fractional values
    are ignored; differing displays invalidate an existing agreement.
    """

    if fusion_prediction_c is None or metar_prediction_c is None:
        return AgreementAssessment("ignored")

    fusion_display = one_decimal_display(fusion_prediction_c)
    metar_display = one_decimal_display(metar_prediction_c)
    if fusion_display != metar_display:
        return AgreementAssessment("disagreed")

    target = float(fusion_display)
    if not target.is_integer():
        return AgreementAssessment("ignored")
    return AgreementAssessment(
        "signal",
        display=fusion_display,
        target_c=int(target),
    )


def round_half_up(value: float) -> int:
    """Round a market temperature to an integer, with half away from zero."""

    return int(
        Decimal(str(float(value))).quantize(
            Decimal("1"), rounding=ROUND_HALF_UP
        )
    )


def market_target(target_c: int | float, unit: MarketUnit) -> int:
    """Map the Celsius strategy target to the market's settlement unit."""

    value = float(target_c)
    if unit == "F":
        value = value * 9.0 / 5.0 + 32.0
    elif unit != "C":
        raise ValueError(f"unsupported market unit: {unit}")
    return round_half_up(value)


def replay_prediction_frame(
    frame: pd.DataFrame,
    station: str,
    decision_hour: int,
    market_unit: MarketUnit = "C",
    open_start_hour: int = 9,
    open_end_hour: int = 19,
) -> pd.DataFrame:
    """Replay one frozen hour-specific prediction file.

    The returned rows contain signals only. ``market_hit`` compares the mapped
    strategy target with the actual daily maximum in the market's own unit.
    """

    required = {
        "local_date",
        "actual_daily_max_c",
        "fusion_prediction_c",
        "metar_prediction_c",
    }
    missing = required.difference(frame.columns)
    if missing:
        raise ValueError(f"prediction columns missing: {sorted(missing)}")
    if not 0 <= decision_hour <= 23:
        raise ValueError("decision_hour must be between 0 and 23")

    rows: list[dict[str, object]] = []
    for source_row, row in frame.reset_index(drop=True).iterrows():
        assessment = assess_predictions(
            float(row["fusion_prediction_c"]),
            float(row["metar_prediction_c"]),
        )
        if assessment.kind != "signal" or assessment.target_c is None:
            continue
        actual_c = float(row["actual_daily_max_c"])
        target_market = market_target(assessment.target_c, market_unit)
        actual_market = market_target(actual_c, market_unit)
        rows.append(
            {
                "station": station.upper(),
                "local_date": str(row["local_date"]),
                "decision_hour": int(decision_hour),
                "inside_trading_window": bool(
                    open_start_hour <= decision_hour < open_end_hour
                ),
                "fusion_prediction_c": float(row["fusion_prediction_c"]),
                "metar_prediction_c": float(row["metar_prediction_c"]),
                "agreement_display_c": assessment.display,
                "target_c": assessment.target_c,
                "actual_daily_max_c": actual_c,
                "market_unit": market_unit,
                "target_market_temperature": target_market,
                "actual_market_temperature": actual_market,
                "market_error": target_market - actual_market,
                "market_hit": target_market == actual_market,
                "source_row": int(source_row),
            }
        )
    return pd.DataFrame(rows)


def first_tradable_signals(signals: pd.DataFrame) -> pd.DataFrame:
    """Select the first signal inside the configured window per station-day."""

    tradable = signals.loc[signals["inside_trading_window"]].copy()
    return (
        tradable.sort_values(["local_date", "decision_hour", "source_row"])
        .drop_duplicates(["station", "local_date"], keep="first")
        .reset_index(drop=True)
    )


def summarize_replay(signals: pd.DataFrame) -> dict[str, object]:
    """Summarize all signal events and the first tradable signal per day."""

    tradable = signals.loc[signals["inside_trading_window"]].copy()
    first = first_tradable_signals(signals)

    def metrics(frame: pd.DataFrame) -> dict[str, object]:
        if frame.empty:
            return {"signals": 0, "market_hits": 0, "market_hit_ratio": None}
        return {
            "signals": int(len(frame)),
            "market_hits": int(frame["market_hit"].sum()),
            "market_hit_ratio": float(frame["market_hit"].mean()),
        }

    return {
        "all_signals": metrics(signals),
        "tradable_signals": metrics(tradable),
        "first_tradable_signal_per_station_day": metrics(first),
    }


def replay_station_files(
    prediction_files: dict[int, Path],
    station: str,
    market_unit: MarketUnit = "C",
    open_start_hour: int = 9,
    open_end_hour: int = 19,
) -> pd.DataFrame:
    """Replay all available decision hours for one station."""

    if not prediction_files:
        raise ValueError("at least one prediction file is required")
    frames = [
        replay_prediction_frame(
            pd.read_csv(path),
            station=station,
            decision_hour=hour,
            market_unit=market_unit,
            open_start_hour=open_start_hour,
            open_end_hour=open_end_hour,
        )
        for hour, path in sorted(prediction_files.items())
    ]
    nonempty = [frame for frame in frames if not frame.empty]
    if not nonempty:
        return pd.DataFrame()
    return pd.concat(nonempty, ignore_index=True).sort_values(
        ["local_date", "decision_hour", "source_row"]
    ).reset_index(drop=True)


def parse_prediction_arguments(values: list[str]) -> dict[int, Path]:
    """Parse repeated ``HOUR=CSV`` command-line values."""

    result: dict[int, Path] = {}
    for value in values:
        hour_text, separator, path_text = value.partition("=")
        if not separator or not hour_text.isdigit() or not path_text:
            raise ValueError(f"invalid prediction argument: {value}")
        hour = int(hour_text)
        if not 0 <= hour <= 23:
            raise ValueError(f"invalid prediction hour: {hour}")
        if hour in result:
            raise ValueError(f"duplicate prediction hour: {hour}")
        path = Path(path_text)
        if not path.is_file():
            raise FileNotFoundError(path)
        result[hour] = path
    return result


def wilson_interval(
    hits: int,
    total: int,
    z: float = 1.959963984540054,
) -> tuple[float | None, float | None]:
    """Return the two-sided Wilson score interval for a binomial ratio."""

    if total <= 0:
        return None, None
    if hits < 0 or hits > total:
        raise ValueError("hits must be between zero and total")
    ratio = hits / total
    denominator = 1.0 + z * z / total
    center = (ratio + z * z / (2.0 * total)) / denominator
    margin = (
        z
        * math.sqrt(
            ratio * (1.0 - ratio) / total
            + z * z / (4.0 * total * total)
        )
        / denominator
    )
    return center - margin, center + margin


def _numeric_max(frame: pd.DataFrame, column: str) -> float:
    if column not in frame.columns:
        return float("nan")
    values = pd.to_numeric(frame[column], errors="coerce")
    return float(values.max()) if values.notna().any() else float("nan")


def _numeric_last(frame: pd.DataFrame, column: str) -> float:
    if column not in frame.columns:
        return float("nan")
    values = pd.to_numeric(frame[column], errors="coerce").dropna()
    return float(values.iloc[-1]) if not values.empty else float("nan")


def _boolean_flag(value: object) -> bool:
    """Treat missing/invalid encoded weather flags as false."""

    try:
        numeric = float(value)
    except (TypeError, ValueError):
        return False
    return math.isfinite(numeric) and numeric > 0


def weather_at_decision(
    hourly: pd.DataFrame,
    local_date: str,
    decision_hour: int,
    taf_row: pd.Series | None = None,
) -> dict[str, object]:
    """Build weather regimes using information available by decision time.

    The hourly input must be the continuous causal training grid.  Current and
    trailing windows are selected by UTC timestamp, never by future local-day
    rows. TAF fields come from the hour-specific, cutoff-safe daily table.
    """

    required = {"hour_utc", "local_date", "local_hour"}
    missing = required.difference(hourly.columns)
    if missing:
        raise ValueError(f"hourly weather columns missing: {sorted(missing)}")

    if isinstance(hourly["hour_utc"].dtype, pd.DatetimeTZDtype):
        grid = hourly
    else:
        grid = hourly.copy()
        grid["hour_utc"] = pd.to_datetime(grid["hour_utc"], utc=True)
    date_text = (
        grid["_audit_local_date"]
        if "_audit_local_date" in grid.columns
        else grid["local_date"].astype(str)
    )
    local_hours = (
        grid["_audit_local_hour"]
        if "_audit_local_hour" in grid.columns
        else pd.to_numeric(grid["local_hour"], errors="coerce")
    )
    anchor_rows = grid.loc[
        date_text.eq(str(local_date))
        & local_hours.eq(decision_hour)
    ]
    if len(anchor_rows) != 1:
        raise ValueError(
            f"expected one hourly anchor for {local_date} hour {decision_hour}, "
            f"found {len(anchor_rows)}"
        )
    anchor_time = anchor_rows.iloc[0]["hour_utc"]
    past = grid.loc[grid["hour_utc"].le(anchor_time)].sort_values("hour_utc")
    trailing_6h = past.tail(6)
    pressure_6h = past.tail(7)
    trailing_24h = past.tail(24)
    current = past.tail(1)

    observed_precipitation_6h = _numeric_max(
        trailing_6h, "has_precipitation"
    ) > 0
    observed_thunderstorm_24h = _numeric_max(
        trailing_24h, "has_thunderstorm"
    ) > 0
    fog_mist_haze_6h = _numeric_max(
        trailing_6h, "has_fog_mist_haze"
    ) > 0
    snow_6h = _numeric_max(trailing_6h, "has_snow") > 0
    humidity = _numeric_last(current, "relative_humidity_pct")
    ceiling = _numeric_last(current, "ceiling_ft")
    visibility = _numeric_last(current, "visibility_m")
    wind = _numeric_last(current, "wind_speed_mps")
    gust = _numeric_last(current, "wind_gust_mps")
    qnh_now = _numeric_last(current, "qnh_hpa")
    qnh_start = (
        _numeric_last(pressure_6h.head(1), "qnh_hpa")
        if len(pressure_6h) == 7
        else float("nan")
    )
    pressure_change = (
        qnh_now - qnh_start
        if math.isfinite(qnh_now) and math.isfinite(qnh_start)
        else float("nan")
    )

    taf = taf_row if taf_row is not None else pd.Series(dtype=object)
    taf_precipitation = _boolean_flag(taf.get("taf_has_precipitation", 0))
    taf_thunderstorm = _boolean_flag(taf.get("taf_has_thunderstorm", 0))
    taf_fog = _boolean_flag(taf.get("taf_has_fog_mist_haze", 0))
    taf_status = str(taf.get("selected_taf_status", "")).upper()
    revision_value = taf.get("taf_revision_count_before_cutoff", 0)
    try:
        taf_revision_count = float(revision_value)
    except (TypeError, ValueError):
        taf_revision_count = 0.0
    if not math.isfinite(taf_revision_count):
        taf_revision_count = 0.0

    regimes: dict[str, object] = {
        "observed_precipitation_6h": observed_precipitation_6h,
        "observed_thunderstorm_24h": observed_thunderstorm_24h,
        "fog_mist_haze_6h": fog_mist_haze_6h,
        "snow_6h": snow_6h,
        "humid_80pct": math.isfinite(humidity) and humidity >= 80.0,
        "low_cloud_2000ft": math.isfinite(ceiling) and 0 <= ceiling <= 2000,
        "low_visibility_5000m": (
            math.isfinite(visibility) and visibility <= 5000
        ),
        "windy_6mps": math.isfinite(wind) and wind >= 6.0,
        "gusty_10mps": math.isfinite(gust) and gust >= 10.0,
        "falling_pressure_2hpa_6h": (
            math.isfinite(pressure_change) and pressure_change <= -2.0
        ),
        "taf_precipitation": taf_precipitation,
        "taf_thunderstorm": taf_thunderstorm,
        "taf_fog_mist_haze": taf_fog,
        "taf_amended_or_corrected": (
            taf_status in {"AMD", "COR"} or taf_revision_count > 0
        ),
        "relative_humidity_pct_at_decision": humidity,
        "ceiling_ft_at_decision": ceiling,
        "visibility_m_at_decision": visibility,
        "wind_speed_mps_at_decision": wind,
        "wind_gust_mps_at_decision": gust,
        "qnh_change_6h_hpa": pressure_change,
    }
    regimes["complex_weather"] = any(
        bool(regimes[name])
        for name in (
            "observed_precipitation_6h",
            "observed_thunderstorm_24h",
            "fog_mist_haze_6h",
            "snow_6h",
            "humid_80pct",
            "low_cloud_2000ft",
            "low_visibility_5000m",
            "windy_6mps",
            "gusty_10mps",
            "falling_pressure_2hpa_6h",
            "taf_precipitation",
            "taf_thunderstorm",
            "taf_fog_mist_haze",
            "taf_amended_or_corrected",
        )
    )
    cloud = _numeric_last(current, "cloud_cover_oktas")
    regimes["clear_dry"] = (
        not observed_precipitation_6h
        and not taf_precipitation
        and math.isfinite(humidity)
        and humidity < 70.0
        and (not math.isfinite(cloud) or cloud <= 2.0)
    )
    return regimes


def regime_hit_summary(
    signals: pd.DataFrame,
    regime_columns: list[str] | None = None,
) -> pd.DataFrame:
    """Calculate hit ratios and Wilson intervals for boolean regimes."""

    regimes = regime_columns or WEATHER_REGIME_COLUMNS
    rows: list[dict[str, object]] = []
    for name in regimes:
        if name not in signals.columns:
            raise ValueError(f"regime column missing: {name}")
        mask = signals[name].fillna(False).astype(bool)
        for state, state_mask in ((True, mask), (False, ~mask)):
            part = signals.loc[state_mask]
            total = int(len(part))
            hits = int(part["market_hit"].sum()) if total else 0
            lower, upper = wilson_interval(hits, total)
            rows.append(
                {
                    "regime": name,
                    "state": state,
                    "signals": total,
                    "market_hits": hits,
                    "market_hit_ratio": hits / total if total else None,
                    "wilson_95_lower": lower,
                    "wilson_95_upper": upper,
                }
            )
    return pd.DataFrame(rows)


def attach_weather_to_signals(
    signals: pd.DataFrame,
    hourly: pd.DataFrame,
    taf_files: dict[int, Path],
) -> pd.DataFrame:
    """Attach causal METAR/TAF weather regimes to signal rows."""

    required = {"local_date", "decision_hour"}
    missing = required.difference(signals.columns)
    if missing:
        raise ValueError(f"signal columns missing: {sorted(missing)}")

    prepared_hourly = hourly.copy()
    prepared_hourly["hour_utc"] = pd.to_datetime(
        prepared_hourly["hour_utc"], utc=True
    )
    prepared_hourly["_audit_local_date"] = prepared_hourly[
        "local_date"
    ].astype(str)
    prepared_hourly["_audit_local_hour"] = pd.to_numeric(
        prepared_hourly["local_hour"], errors="coerce"
    )
    prepared_hourly = prepared_hourly.sort_values("hour_utc").reset_index(
        drop=True
    )

    taf_by_hour: dict[int, pd.DataFrame] = {}
    for hour, path in sorted(taf_files.items()):
        taf = pd.read_csv(path, low_memory=False)
        if "local_date" not in taf.columns:
            raise ValueError(f"TAF local_date column missing: {path}")
        taf["local_date"] = taf["local_date"].astype(str)
        if taf["local_date"].duplicated().any():
            raise ValueError(f"duplicate TAF local_date values: {path}")
        taf_by_hour[hour] = taf.set_index("local_date")

    enriched_rows: list[dict[str, object]] = []
    for row in signals.to_dict(orient="records"):
        hour = int(row["decision_hour"])
        local_date = str(row["local_date"])
        taf_frame = taf_by_hour.get(hour)
        taf_row = (
            taf_frame.loc[local_date]
            if taf_frame is not None and local_date in taf_frame.index
            else None
        )
        weather = weather_at_decision(
            prepared_hourly, local_date, hour, taf_row
        )
        enriched_rows.append({**row, **weather})
    return pd.DataFrame(enriched_rows)


def write_replay_outputs(
    signals: pd.DataFrame,
    output_csv: Path,
    output_first_csv: Path,
    output_json: Path,
) -> dict[str, object]:
    """Write deterministic signal detail and a compact audit summary."""

    summary = {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "strategy_rule": (
            "fusion and METAR predictions have the same one-decimal display "
            "and that display is a whole Celsius degree"
        ),
        "summary": summarize_replay(signals),
    }
    output_csv.parent.mkdir(parents=True, exist_ok=True)
    output_first_csv.parent.mkdir(parents=True, exist_ok=True)
    output_json.parent.mkdir(parents=True, exist_ok=True)
    signals.to_csv(output_csv, index=False)
    first_tradable_signals(signals).to_csv(output_first_csv, index=False)
    output_json.write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Replay model-agreement signals for one prediction file."
    )
    parser.add_argument(
        "--prediction",
        action="append",
        required=True,
        metavar="HOUR=CSV",
        help="repeat once for every station decision hour",
    )
    parser.add_argument("--station", required=True)
    parser.add_argument("--market-unit", choices=("C", "F"), default="C")
    parser.add_argument("--open-start-hour", type=int, default=9)
    parser.add_argument("--open-end-hour", type=int, default=19)
    parser.add_argument("--output-csv", type=Path, required=True)
    parser.add_argument("--output-first-csv", type=Path, required=True)
    parser.add_argument("--output-json", type=Path, required=True)
    args = parser.parse_args()

    signals = replay_station_files(
        parse_prediction_arguments(args.prediction),
        station=args.station,
        market_unit=args.market_unit,
        open_start_hour=args.open_start_hour,
        open_end_hour=args.open_end_hour,
    )
    report = write_replay_outputs(
        signals,
        args.output_csv,
        args.output_first_csv,
        args.output_json,
    )
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
