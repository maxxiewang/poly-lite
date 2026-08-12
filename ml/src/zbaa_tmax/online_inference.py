"""Causal online feature construction and frozen station inference."""

from __future__ import annotations

import json
import math
import re
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import lightgbm as lgb
import numpy as np
import pandas as pd
import torch

from .dataset import (
    CONTEXT_COLUMNS,
    FEATURE_COLUMNS,
    boost_feature_frame,
    model_feature_frame,
)
from .model import MultiTaskTemperatureLSTM
from .prepare import source_values
from .taf import ParsedTaf, parse_taf
from .train_boost import convert_prediction
from .train_taf_fusion import prepare_taf_features


FEATURE_SCHEMA_VERSION = "airport_tmax_143_v1"
HEADER_RE = re.compile(
    r"^(METAR|SPECI)(?:\s+COR)?\s+([A-Z0-9]{4})\s+(\d{6})Z\b"
)
WEATHER_TOKEN_RE = re.compile(
    r"^(?:[-+]|VC)?(?:MI|PR|BC|DR|BL|SH|TS|FZ)?"
    r"(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY)+$"
)
CLOUD_RE = re.compile(r"^(FEW|SCT|BKN|OVC|VV)(\d{3}|///)(?:CB|TCU)?$")


def parse_utc(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def round_half_up(value: float) -> int:
    return int(
        Decimal(str(float(value))).quantize(
            Decimal("1"), rounding=ROUND_HALF_UP
        )
    )


def production_prediction_route(
    station: str,
    local_hour: int,
    hour_metadata: dict[str, Any] | None = None,
) -> str:
    """Choose the frozen production output without consulting test labels live."""
    configured = (hour_metadata or {}).get("production_route")
    if configured in {"metar", "taf_metar_fusion"}:
        return str(configured)
    legacy_metar_switch_hour = {
        "ZBAA": 14,
        "ZSPD": 13,
    }.get(station.upper())
    if legacy_metar_switch_hour is not None and local_hour >= legacy_metar_switch_hour:
        return "metar"
    return "taf_metar_fusion"


def c_to_f(value: float) -> float:
    return value * 9.0 / 5.0 + 32.0


def relative_humidity(temp_c: float, dewpoint_c: float) -> float:
    numerator = math.exp((17.625 * dewpoint_c) / (243.04 + dewpoint_c))
    denominator = math.exp((17.625 * temp_c) / (243.04 + temp_c))
    return min(100.0, max(0.0, 100.0 * numerator / denominator))


def signed_metar_temperature(token: str) -> float:
    return -float(token[1:]) if token.startswith("M") else float(token)


def parse_temperature(raw: str) -> tuple[float, float | None]:
    precision = re.search(r"(?:^|\s)T([01])(\d{3})([01])(\d{3})(?=\s|$)", raw)
    if precision:
        temp = int(precision.group(2)) / 10.0
        dewpoint = int(precision.group(4)) / 10.0
        return (
            -temp if precision.group(1) == "1" else temp,
            -dewpoint if precision.group(3) == "1" else dewpoint,
        )
    main = re.search(r"(?:^|\s)(M?\d{2})/(M?\d{2}|//)(?=\s|$)", raw)
    if not main:
        raise ValueError("METAR temperature group is missing")
    return (
        signed_metar_temperature(main.group(1)),
        None
        if main.group(2) == "//"
        else signed_metar_temperature(main.group(2)),
    )


def parse_live_metar(report: dict[str, Any]) -> dict[str, Any]:
    raw = re.sub(r"\s+", " ", str(report["raw"]).strip().rstrip("="))
    header = HEADER_RE.search(raw)
    if not header:
        raise ValueError(f"unsupported METAR header: {raw[:40]}")
    observed = parse_utc(str(report["observedAtUtc"]))
    temp_c, dewpoint_c = parse_temperature(raw)
    wind = re.search(
        r"(?:^|\s)(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(MPS|KT)(?=\s|$)",
        raw,
    )
    direction = None if not wind or wind.group(1) == "VRB" else float(wind.group(1))
    speed_mps = float(wind.group(2)) if wind and wind.group(4) == "MPS" else (
        float(wind.group(2)) * 0.514444 if wind else None
    )
    gust_mps = None
    if wind and wind.group(3):
        gust_mps = float(wind.group(3)) if wind.group(4) == "MPS" else float(wind.group(3)) * 0.514444
    qnh = re.search(r"(?:^|\s)Q(\d{4})(?=\s|$)", raw)
    qnh_hpa = float(qnh.group(1)) if qnh else None
    visibility_m = 10_000.0 if " CAVOK" in f" {raw}" else None
    if visibility_m is None:
        for token in raw.split():
            if re.fullmatch(r"\d{4}", token):
                visibility_m = float(token)
                break
    clouds = [match.groups() for token in raw.split() if (match := CLOUD_RE.match(token))]
    weather = [token for token in raw.split() if WEATHER_TOKEN_RE.match(token)]
    row: dict[str, Any] = {
        "_timestamp": observed,
        "_temperature_c": temp_c,
        "metar": raw,
        "iem_report_type": "iem_special" if str(report.get("reportType")).upper() == "SPECI" else "iem_routine",
        "tmpf": str(c_to_f(temp_c)),
        "dwpf": "" if dewpoint_c is None else str(c_to_f(dewpoint_c)),
        "relh": "" if dewpoint_c is None else str(relative_humidity(temp_c, dewpoint_c)),
        "drct": "" if direction is None else str(direction),
        "sknt": "" if speed_mps is None else str(speed_mps / 0.514444),
        "gust": "" if gust_mps is None else str(gust_mps / 0.514444),
        "vsby": "" if visibility_m is None else str(visibility_m / 1609.344),
        "alti": "" if qnh_hpa is None else str(qnh_hpa / 33.8638866667),
        "wxcodes": " ".join(weather),
    }
    for index in range(4):
        if index < len(clouds):
            code, height = clouds[index]
            row[f"skyc{index + 1}"] = code
            row[f"skyl{index + 1}"] = "" if height == "///" else str(int(height) * 100)
        else:
            row[f"skyc{index + 1}"] = ""
            row[f"skyl{index + 1}"] = ""
    return row


def latest_revisions(reports: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_identity: dict[tuple[str, str], dict[str, Any]] = {}
    for report in reports:
        key = (str(report["observedAtUtc"]), str(report.get("reportType", "")))
        current = by_identity.get(key)
        if current is None or int(report.get("id", 0)) > int(current.get("id", 0)):
            by_identity[key] = report
    return sorted(
        (parse_live_metar(report) for report in by_identity.values()),
        key=lambda row: row["_timestamp"],
    )


def build_online_hourly_frame(
    reports: list[dict[str, Any]],
    as_of: datetime,
    timezone_name: str,
    scheduled_minutes: set[int],
    maximum_age_minutes: float,
) -> pd.DataFrame:
    local_zone = ZoneInfo(timezone_name)
    local_as_of = as_of.astimezone(local_zone)
    anchor_local = local_as_of.replace(minute=0, second=0, microsecond=0)
    rows = []
    for offset in range(-23, 1):
        local_anchor = anchor_local + timedelta(hours=offset)
        anchor = local_anchor.astimezone(timezone.utc)
        cutoff = as_of if offset == 0 else anchor
        available = [row for row in reports if row["_timestamp"] <= cutoff]
        latest = available[-1] if available else None
        recent = [
            row
            for row in available
            if row["_timestamp"] > cutoff - timedelta(hours=1)
        ]
        report_age = (
            (cutoff - latest["_timestamp"]).total_seconds() / 60.0
            if latest is not None
            else None
        )
        fresh = latest is not None and report_age is not None and report_age <= maximum_age_minutes
        values = source_values(latest, fresh)
        local_date = local_anchor.date()
        observed_day = [
            row["_temperature_c"]
            for row in available
            if row["_timestamp"].astimezone(local_zone).date() == local_date
            and row["_temperature_c"] is not None
        ]
        recent_temperatures = [
            row["_temperature_c"]
            for row in recent
            if row["_temperature_c"] is not None
        ]
        hour_angle = 2.0 * math.pi * local_anchor.hour / 24.0
        day_angle = 2.0 * math.pi * (local_date.timetuple().tm_yday - 1) / 365.2425
        output: dict[str, Any] = {
            "hour_utc": anchor,
            "local_date": local_date,
            "local_hour": local_anchor.hour,
            "source_report_fresh": int(fresh),
            "source_is_iem_special": int(latest is not None and latest.get("iem_report_type") == "iem_special"),
            "source_is_off_schedule_candidate": int(latest is not None and latest["_timestamp"].astimezone(local_zone).minute not in scheduled_minutes),
            "reports_last_hour": len(recent),
            "off_schedule_reports_last_hour": sum(row["_timestamp"].astimezone(local_zone).minute not in scheduled_minutes for row in recent),
            "report_age_minutes": report_age,
            "temperature_hour_min_c": min(recent_temperatures) if recent_temperatures else np.nan,
            "temperature_hour_max_c": max(recent_temperatures) if recent_temperatures else np.nan,
            "temperature_hour_mean_c": float(np.mean(recent_temperatures)) if recent_temperatures else np.nan,
            "local_hour_sin": math.sin(hour_angle),
            "local_hour_cos": math.cos(hour_angle),
            "day_of_year_sin": math.sin(day_angle),
            "day_of_year_cos": math.cos(day_angle),
            "max_temperature_so_far_c": max(observed_day) if observed_day else np.nan,
        }
        output.update({key: np.nan if value == "" else value for key, value in values.items()})
        rows.append(output)
    frame = pd.DataFrame(rows)
    numeric = set(FEATURE_COLUMNS) | {
        "wind_direction_deg",
        "temperature_hour_min_c",
        "temperature_hour_max_c",
        "temperature_hour_mean_c",
    }
    for column in numeric.intersection(frame.columns):
        frame[column] = pd.to_numeric(frame[column], errors="coerce")
    return frame


def empty_taf_row() -> dict[str, Any]:
    return {
        "taf_available": 0,
        "selected_taf_age_minutes": None,
        "taf_tx_c": None,
        "taf_tx_lead_hours": None,
        "taf_target_day_tx_count": 0,
        "taf_last_target_tx_c": None,
        "taf_last_target_tx_age_minutes": None,
        "taf_last_target_tx_is_current": 0,
        "taf_selected_next_tx_c": None,
        "taf_has_precipitation": 0,
        "taf_has_thunderstorm": 0,
        "taf_has_fog_mist_haze": 0,
        "taf_is_cavok": 0,
        "taf_revision_count_before_cutoff": 0,
        "selected_taf_status": None,
        "selected_taf_issued_utc": None,
    }


def build_online_taf_features(
    reports: list[dict[str, Any]],
    station: str,
    as_of: datetime,
    timezone_name: str,
) -> tuple[pd.DataFrame, float | None, str | None, dict[str, Any]]:
    local_zone = ZoneInfo(timezone_name)
    local_date = as_of.astimezone(local_zone).date()
    day_end = (datetime.combine(local_date, datetime.min.time(), tzinfo=local_zone) + timedelta(days=1)).astimezone(timezone.utc)
    parsed: list[ParsedTaf] = []
    for report in reports:
        if parse_utc(str(report["collectedAtUtc"])) > as_of:
            continue
        issued_text = report.get("issuedAtUtc")
        if not issued_text:
            continue
        status = str(report.get("reportType", "ROUTINE")).upper()
        if status == "NORMAL":
            status = "ROUTINE"
        parsed.append(
            parse_taf(
                str(report["raw"]),
                parse_utc(str(issued_text)),
                status,
                expected_station=station,
            )
        )
    candidates = [
        report for report in sorted(parsed, key=lambda item: item.ogimet_issued_utc)
        if report.usable
        and report.ogimet_issued_utc >= as_of - timedelta(hours=36)
        and report.valid_end_utc > as_of
        and report.valid_start_utc < day_end
    ]
    row = empty_taf_row()
    row["taf_revision_count_before_cutoff"] = sum(report.status in {"AMD", "COR"} for report in candidates)
    if not candidates:
        return prepare_taf_features(pd.DataFrame([row])), None, None, row
    selected = candidates[-1]

    def target_temperatures(report: ParsedTaf):
        return [value for value in report.temperatures if value.occurrence_utc.astimezone(local_zone).date() == local_date]

    selected_targets = target_temperatures(selected)
    chosen = max(selected_targets, key=lambda value: value.temperature_c) if selected_targets else None
    target_reports = [report for report in candidates if target_temperatures(report)]
    last_report = target_reports[-1] if target_reports else None
    last_target = max(target_temperatures(last_report), key=lambda value: value.temperature_c) if last_report else None
    next_values = [value for value in selected.temperatures if value.occurrence_utc.astimezone(local_zone).date() > local_date]
    next_target = min(next_values, key=lambda value: value.occurrence_utc) if next_values else None
    normalized = f" {selected.normalized} "
    row.update({
        "taf_available": 1,
        "selected_taf_age_minutes": (as_of - selected.ogimet_issued_utc).total_seconds() / 60.0,
        "taf_tx_c": chosen.temperature_c if chosen else None,
        "taf_tx_lead_hours": (chosen.occurrence_utc - as_of).total_seconds() / 3600.0 if chosen else None,
        "taf_target_day_tx_count": len(selected_targets),
        "taf_last_target_tx_c": last_target.temperature_c if last_target else None,
        "taf_last_target_tx_age_minutes": (as_of - last_report.ogimet_issued_utc).total_seconds() / 60.0 if last_report else None,
        "taf_last_target_tx_is_current": int(last_report is selected),
        "taf_selected_next_tx_c": next_target.temperature_c if next_target else None,
        "taf_has_precipitation": int(bool(re.search(r"\b(?:[-+]?RA|[-+]?DZ|[-+]?SN|SH\w*)\b", normalized))),
        "taf_has_thunderstorm": int(bool(re.search(r"\b(?:TS|[-+]?\w*TS\w*)\b", normalized))),
        "taf_has_fog_mist_haze": int(bool(re.search(r"\b(?:FG|BR|HZ)\b", normalized))),
        "taf_is_cavok": int(" CAVOK " in normalized),
        "selected_taf_status": selected.status,
        "selected_taf_issued_utc": selected.ogimet_issued_utc.isoformat().replace("+00:00", "Z"),
    })
    return (
        prepare_taf_features(pd.DataFrame([row])),
        None if last_target is None else float(last_target.temperature_c),
        str(row["selected_taf_issued_utc"]),
        row,
    )


def online_weather_regimes(
    frame: pd.DataFrame,
    taf_row: dict[str, Any],
) -> dict[str, bool]:
    """Expose the causal weather flags used by the frozen strategy audit."""

    trailing_6h = frame.tail(6)
    trailing_24h = frame.tail(24)
    current = frame.iloc[-1]

    def recent_flag(column: str, source: pd.DataFrame) -> bool:
        values = pd.to_numeric(source[column], errors="coerce").fillna(0)
        return bool(values.gt(0).any())

    def finite_number(value: Any) -> float | None:
        try:
            number = float(value)
        except (TypeError, ValueError):
            return None
        return number if math.isfinite(number) else None

    humidity = finite_number(current.get("relative_humidity_pct"))
    ceiling = finite_number(current.get("ceiling_ft"))
    cloud = finite_number(current.get("cloud_cover_oktas"))
    observed_precipitation_6h = recent_flag(
        "has_precipitation", trailing_6h
    )
    observed_thunderstorm_24h = recent_flag(
        "has_thunderstorm", trailing_24h
    )
    taf_precipitation = bool(taf_row.get("taf_has_precipitation", 0))
    taf_status = str(taf_row.get("selected_taf_status") or "").upper()
    revision_count = finite_number(
        taf_row.get("taf_revision_count_before_cutoff")
    ) or 0.0
    return {
        "observed_precipitation_6h": observed_precipitation_6h,
        "observed_thunderstorm_24h": observed_thunderstorm_24h,
        "humid_80pct": humidity is not None and humidity >= 80.0,
        "low_cloud_2000ft": (
            ceiling is not None and 0.0 <= ceiling <= 2000.0
        ),
        "snow_6h": recent_flag("has_snow", trailing_6h),
        "taf_precipitation": taf_precipitation,
        "taf_thunderstorm": bool(taf_row.get("taf_has_thunderstorm", 0)),
        "taf_amended_or_corrected": (
            taf_status in {"AMD", "COR"} or revision_count > 0.0
        ),
        "clear_dry": (
            not observed_precipitation_6h
            and not taf_precipitation
            and humidity is not None
            and humidity < 70.0
            and (cloud is None or cloud <= 2.0)
        ),
    }


class StationModelRuntime:
    def __init__(self, bundle: Path) -> None:
        self.bundle = bundle
        self.manifest = json.loads((bundle / "manifest.json").read_text(encoding="utf-8"))
        config_path = next((bundle / "config").glob("*.json"))
        self.config = json.loads(config_path.read_text(encoding="utf-8"))
        self.station = str(self.manifest["station"])
        self.version = str(self.manifest["bundle_version"])
        self.hours = {int(value) for value in self.manifest["decision_hours_local"]}
        checkpoint_path = next((bundle / "models" / "lstm").glob("*.pt"))
        preprocessor_path = next((bundle / "models" / "lstm").glob("*.json"))
        checkpoint = torch.load(checkpoint_path, map_location="cpu")
        self.checkpoint = checkpoint
        self.scaler = json.loads(preprocessor_path.read_text(encoding="utf-8"))
        self.lstm = MultiTaskTemperatureLSTM(
            input_size=len(FEATURE_COLUMNS), context_size=len(CONTEXT_COLUMNS),
            hidden_size=int(checkpoint["model_config"]["hidden_size"]),
            num_layers=int(checkpoint["model_config"]["num_layers"]),
            dropout=float(checkpoint["model_config"]["dropout"]),
            curve_horizons=len(checkpoint["horizons"]),
        )
        self.lstm.load_state_dict(checkpoint["model_state_dict"])
        self.lstm.eval()
        boost_report_path = next((bundle / "models" / "metar").glob("*.json"))
        self.boost_report = json.loads(boost_report_path.read_text(encoding="utf-8"))
        self.metar_models: dict[int, lgb.Booster] = {}
        self.fusion_models: dict[int, lgb.Booster] = {}

    def _standardize(self, features: pd.DataFrame) -> np.ndarray:
        if list(features.columns) != self.scaler["feature_names"]:
            raise ValueError("online features differ from frozen preprocessor")
        values = features.to_numpy(dtype=float)
        medians = np.asarray(self.scaler["medians"], dtype=float)
        means = np.asarray(self.scaler["means"], dtype=float)
        scales = np.asarray(self.scaler["scales"], dtype=float)
        values = np.where(np.isnan(values), medians, values)
        return ((values - means) / scales).astype(np.float32)

    def predict(self, payload: dict[str, Any]) -> dict[str, Any]:
        as_of = parse_utc(str(payload["asOfUtc"]))
        timezone_name = str(payload["timezone"])
        local = as_of.astimezone(ZoneInfo(timezone_name))
        if local.hour not in self.hours:
            return {
                "success": True, "status": "skipped", "station": self.station,
                "modelVersion": self.version, "featureSchemaVersion": FEATURE_SCHEMA_VERSION,
                "localDate": local.date().isoformat(), "localHour": local.hour,
                "predictedTmaxC": None, "roundedTmax": None,
                "maxTemperatureSoFarC": None, "tafIssuedAtUtc": None,
                "reason": "outside_supported_local_hours",
            }
        reports = latest_revisions(list(payload.get("metarReports", [])))
        scheduled = set(int(value) for value in self.config["data"]["scheduled_report_minutes"])
        frame = build_online_hourly_frame(
            reports, as_of, timezone_name, scheduled,
            float(self.config["task"].get("maximum_report_age_minutes", 90)),
        )
        if frame["temperature_c"].isna().any() or frame["max_temperature_so_far_c"].iloc[-1] != frame["max_temperature_so_far_c"].iloc[-1]:
            return {
                "success": True, "status": "skipped", "station": self.station,
                "modelVersion": self.version, "featureSchemaVersion": FEATURE_SCHEMA_VERSION,
                "localDate": local.date().isoformat(), "localHour": local.hour,
                "predictedTmaxC": None, "roundedTmax": None,
                "maxTemperatureSoFarC": None, "tafIssuedAtUtc": None,
                "reason": "insufficient_24h_metar_history",
            }
        features = model_feature_frame(frame)
        standardized = self._standardize(features)
        with torch.no_grad():
            conditional, _, logit = self.lstm(
                torch.from_numpy(standardized[:, : len(FEATURE_COLUMNS)][None, :, :]),
                torch.from_numpy(standardized[-1:, len(FEATURE_COLUMNS) :]),
            )
        probability = float(torch.sigmoid(logit)[0])
        rise = float(conditional[0]) if probability >= float(self.checkpoint["hurdle_threshold"]) else 0.0
        max_so_far = float(frame["max_temperature_so_far_c"].iloc[-1])
        lstm_prediction = max_so_far + rise
        boost_features = boost_feature_frame(frame).iloc[[-1]]
        hour = local.hour
        if hour not in self.metar_models:
            self.metar_models[hour] = lgb.Booster(model_file=str(self.bundle / "models" / "metar" / f"hour_{hour:02d}.txt"))
            self.fusion_models[hour] = lgb.Booster(model_file=str(self.bundle / "models" / "fusion" / f"hour_{hour:02d}.txt"))
        choice = self.boost_report["hourly_choices"][str(hour)]
        boost_raw = self.metar_models[hour].predict(boost_features)
        target = "remaining_rise_c" if choice["boost_variant"].startswith("rise_") else "daily_max_reported_temperature_c"
        boost_prediction = float(convert_prediction(boost_raw, target, np.asarray([max_so_far]))[0])
        metar_prediction = float(choice["lstm_weight"]) * lstm_prediction + float(choice["boost_weight"]) * boost_prediction
        taf_features, taf_raw, taf_issued, taf_row = build_online_taf_features(
            list(payload.get("tafReports", [])), self.station, as_of, timezone_name
        )
        combined = pd.concat([boost_features.reset_index(drop=True), taf_features], axis=1)
        selected = self.manifest["hours"][str(hour)]["selected_fusion"]
        fusion_raw = float(self.fusion_models[hour].predict(combined)[0])
        candidate = str(selected.get("candidate_name", ""))
        baseline = max_so_far if taf_raw is None else taf_raw
        learned = baseline + fusion_raw if candidate.startswith("residual_") else fusion_raw
        learned = max(learned, max_so_far)
        fusion_prediction = float(selected["model_weight"]) * learned + float(selected["metar_weight"]) * metar_prediction
        route = production_prediction_route(
            self.station, hour, self.manifest["hours"].get(str(hour))
        )
        prediction = metar_prediction if route == "metar" else fusion_prediction
        return {
            "success": True, "status": "succeeded", "station": self.station,
            "modelVersion": self.version, "featureSchemaVersion": FEATURE_SCHEMA_VERSION,
            "localDate": local.date().isoformat(), "localHour": hour,
            "predictedTmaxC": prediction, "roundedTmax": round_half_up(prediction),
            "maxTemperatureSoFarC": max_so_far, "tafIssuedAtUtc": taf_issued,
            "predictionRoute": route,
            "fusionPredictionC": fusion_prediction,
            "metarPredictionC": metar_prediction,
            "tafTxC": taf_raw,
            "newHighProbability": probability,
            "weatherRegimes": online_weather_regimes(frame, taf_row),
        }


class RuntimeRegistry:
    def __init__(self, registry_path: Path) -> None:
        payload = json.loads(registry_path.read_text(encoding="utf-8"))
        self.models = {
            station.upper(): StationModelRuntime(
                (registry_path.parent / value["bundle"]).resolve()
                if not Path(value["bundle"]).is_absolute()
                else Path(value["bundle"])
            )
            for station, value in payload["stations"].items()
        }

    def predict(self, payload: dict[str, Any]) -> dict[str, Any]:
        station = str(payload.get("station", "")).upper()
        runtime = self.models.get(station)
        if runtime is None:
            raise KeyError(f"station model is not loaded: {station}")
        requested_version = str(payload.get("modelVersion", ""))
        if requested_version and requested_version != runtime.version:
            raise ValueError(
                f"model version mismatch: requested={requested_version} loaded={runtime.version}"
            )
        return runtime.predict(payload)
