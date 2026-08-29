"""Deterministic real-time heating-path inputs for supported airports."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from astral import Observer
from astral.sun import elevation, sun
from pydantic import BaseModel, ConfigDict

from weather_agent.models import (
    EvidenceItem,
    EvidencePackage,
    ObservedPathStatus,
    PathTendency,
    RecoveryLevel,
)
from weather_agent.profiles import StationProfile


class SolarHeatingWindow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    solar_elevation_deg: float
    sunrise_at: datetime
    solar_noon_at: datetime
    sunset_at: datetime
    solar_noon_passed: bool
    remaining_daylight_minutes: int
    remaining_strong_heating_minutes: int
    remaining_effective_heating_minutes: int


class ObservedHeatingStatus(BaseModel):
    model_config = ConfigDict(extra="forbid")

    path_status: ObservedPathStatus
    observed_accumulated_rise_c: float
    baseline_median_rise_c: float
    heating_debt_c: float
    observed_percentile_rank: float
    recent_temperature_slope_c_per_hour: float | None
    plateau_minutes: float


class RecoveryCapacityAssessment(BaseModel):
    model_config = ConfigDict(extra="forbid")

    capacity: RecoveryLevel
    hot_breakout_potential: RecoveryLevel
    full_recovery_likely: bool
    suggested_path_tendency: PathTendency
    support_score: int
    score_breakdown: dict[str, int]
    heating_debt_c: float
    remaining_strong_heating_minutes: int
    remaining_effective_heating_minutes: int
    typical_peak_guard_active: bool
    dry_boundary_layer_support: bool
    next_watch_conditions: list[str]


class SolarHeatingWindowEnricher:
    """Compute remaining solar opportunity from time and airport coordinates."""

    def __init__(
        self, strong_elevation_deg: float = 30, effective_elevation_deg: float = 10
    ) -> None:
        self.strong_elevation_deg = strong_elevation_deg
        self.effective_elevation_deg = effective_elevation_deg

    def enrich(
        self, package: EvidencePackage, profile: StationProfile
    ) -> list[EvidenceItem]:
        local_timezone = ZoneInfo(profile.timezone)
        local_as_of = package.as_of.astimezone(local_timezone)
        observer = Observer(profile.latitude, profile.longitude)
        solar_events = sun(observer, date=local_as_of.date(), tzinfo=local_timezone)
        sunset_at = solar_events["sunset"]
        remaining_daylight = max(
            0, int((sunset_at - local_as_of).total_seconds() // 60)
        )
        strong, effective = _remaining_threshold_minutes(
            observer,
            local_as_of,
            sunset_at,
            self.strong_elevation_deg,
            self.effective_elevation_deg,
        )
        window = SolarHeatingWindow(
            solar_elevation_deg=round(elevation(observer, local_as_of), 2),
            sunrise_at=solar_events["sunrise"],
            solar_noon_at=solar_events["noon"],
            sunset_at=sunset_at,
            solar_noon_passed=local_as_of >= solar_events["noon"],
            remaining_daylight_minutes=remaining_daylight,
            remaining_strong_heating_minutes=strong,
            remaining_effective_heating_minutes=effective,
        )
        return [
            EvidenceItem(
                evidence_id=(
                    f"solar-window:{profile.station}:"
                    f"{package.as_of.strftime('%Y%m%dT%H%M%S%z')}"
                ),
                source="weather-agent/astral-solar-window-v1",
                source_group="solar_window",
                observed_at=package.as_of,
                available_at=package.as_of,
                summary=(
                    f"{profile.station} solar elevation {window.solar_elevation_deg:.1f} deg; "
                    f"remaining strong/effective heating "
                    f"{window.remaining_strong_heating_minutes}/"
                    f"{window.remaining_effective_heating_minutes} minutes."
                ),
                values=window.model_dump(mode="json"),
            )
        ]


class ObservedHeatingStatusEnricher:
    """Turn METAR features and the seasonal baseline into today's heating debt."""

    def enrich(
        self, package: EvidencePackage, profile: StationProfile
    ) -> list[EvidenceItem]:
        features = _latest_group(package, "heating_chain_features")
        baseline = _latest_group(package, "baseline_comparison")
        if features is None or baseline is None:
            return []
        observed = float(baseline.values["observed_accumulated_rise_c"])
        baseline_median = float(baseline.values["baseline_median_rise_c"])
        p25 = float(baseline.values["baseline_p25_rise_c"])
        p75 = float(baseline.values["baseline_p75_rise_c"])
        if observed < p25:
            path_status = ObservedPathStatus.BELOW_BASELINE
        elif observed > p75:
            path_status = ObservedPathStatus.ABOVE_BASELINE
        else:
            path_status = ObservedPathStatus.NEAR_BASELINE
        slope_value = features.values.get("recent_temperature_slope_c_per_hour")
        status = ObservedHeatingStatus(
            path_status=path_status,
            observed_accumulated_rise_c=round(observed, 2),
            baseline_median_rise_c=round(baseline_median, 2),
            heating_debt_c=round(baseline_median - observed, 2),
            observed_percentile_rank=float(
                baseline.values["observed_percentile_rank"]
            ),
            recent_temperature_slope_c_per_hour=(
                float(slope_value) if slope_value is not None else None
            ),
            plateau_minutes=float(features.values["plateau_minutes"]),
        )
        available_at = max(features.available_at, baseline.available_at)
        return [
            EvidenceItem(
                evidence_id=(
                    f"observed-heating:{profile.station}:"
                    f"{package.as_of.strftime('%Y%m%dT%H%M%S%z')}"
                ),
                source="weather-agent/observed-heating-v1",
                source_group="observed_heating_status",
                observed_at=max(features.observed_at, baseline.observed_at),
                available_at=available_at,
                summary=(
                    f"{profile.station} observed path {status.path_status.value}; "
                    f"rise {status.observed_accumulated_rise_c:+.1f} C versus median "
                    f"{status.baseline_median_rise_c:+.1f} C; heating debt "
                    f"{status.heating_debt_c:+.1f} C."
                ),
                values=status.model_dump(mode="json"),
            )
        ]


class RecoveryCapacityEnricher:
    """Estimate whether the observed heating debt can be recovered today."""

    def enrich(
        self, package: EvidencePackage, profile: StationProfile
    ) -> list[EvidenceItem]:
        observed_item = _latest_group(package, "observed_heating_status")
        solar_item = _latest_group(package, "solar_window")
        features = _latest_group(package, "heating_chain_features")
        if observed_item is None or solar_item is None or features is None:
            return []

        observed = ObservedHeatingStatus.model_validate(observed_item.values)
        solar = SolarHeatingWindow.model_validate(solar_item.values)
        score: dict[str, int] = {}
        score["solar_window"] = _solar_score(solar)
        score["temperature_momentum"] = _momentum_score(
            observed.recent_temperature_slope_c_per_hour
        )
        score["surface_cloud"] = _surface_cloud_score(features.values)
        score["precipitation"] = (
            -1 if features.values.get("latest_precipitation_reported") else 0
        )
        score["himawari"] = _himawari_score(package)
        score["radar"] = _radar_score(package)
        score["delayed_peak_guard"] = _delayed_peak_guard_score(
            package, profile, solar
        )
        score["dry_boundary_layer"] = _dry_boundary_layer_score(
            features.values, profile
        )
        score["air_mass_transition"] = _air_mass_transition_score(
            features.values, profile
        )
        score["surface_network"] = _surface_network_score(package)
        total = sum(score.values())
        if total >= 4:
            capacity = RecoveryLevel.HIGH
        elif total >= 1:
            capacity = RecoveryLevel.MEDIUM
        else:
            capacity = RecoveryLevel.LOW

        full_recovery_likely = _full_recovery_likely(
            observed.heating_debt_c, capacity, solar
        )
        if (
            observed.path_status is ObservedPathStatus.BELOW_BASELINE
            and not full_recovery_likely
        ):
            suggested_path = PathTendency.COLD
        elif (
            observed.path_status is ObservedPathStatus.BELOW_BASELINE
            and full_recovery_likely
        ):
            suggested_path = PathTendency.BASELINE
        elif observed.path_status is ObservedPathStatus.ABOVE_BASELINE:
            suggested_path = PathTendency.HOT
        elif observed.path_status is ObservedPathStatus.NEAR_BASELINE:
            suggested_path = PathTendency.BASELINE
        else:
            suggested_path = PathTendency.UNRESOLVED

        if (
            observed.path_status is ObservedPathStatus.ABOVE_BASELINE
            and capacity is RecoveryLevel.HIGH
        ):
            hot_potential = RecoveryLevel.HIGH
        elif (
            observed.path_status is not ObservedPathStatus.BELOW_BASELINE
            and capacity is RecoveryLevel.HIGH
        ):
            hot_potential = RecoveryLevel.MEDIUM
        else:
            hot_potential = RecoveryLevel.LOW

        watch = _watch_conditions(package, observed, solar, profile)
        assessment = RecoveryCapacityAssessment(
            capacity=capacity,
            hot_breakout_potential=hot_potential,
            full_recovery_likely=full_recovery_likely,
            suggested_path_tendency=suggested_path,
            support_score=total,
            score_breakdown=score,
            heating_debt_c=observed.heating_debt_c,
            remaining_strong_heating_minutes=solar.remaining_strong_heating_minutes,
            remaining_effective_heating_minutes=solar.remaining_effective_heating_minutes,
            typical_peak_guard_active=score["delayed_peak_guard"] > 0,
            dry_boundary_layer_support=score["dry_boundary_layer"] > 0,
            next_watch_conditions=watch,
        )
        inputs = [observed_item, solar_item, features]
        inputs.extend(
            item
            for item in package.items
            if item.source_group
            in {
                "radiation_cloud",
                "surface_radiation",
                "radar_scene",
                "upstream_surface_network",
            }
        )
        return [
            EvidenceItem(
                evidence_id=(
                    f"recovery-capacity:{profile.station}:"
                    f"{package.as_of.strftime('%Y%m%dT%H%M%S%z')}"
                ),
                source="weather-agent/recovery-capacity-v1",
                source_group="recovery_capacity",
                observed_at=max(item.observed_at for item in inputs),
                available_at=max(item.available_at for item in inputs),
                summary=(
                    f"{profile.station} recovery capacity {capacity.value}; "
                    f"full recovery likely={full_recovery_likely}; suggested final path "
                    f"{suggested_path.value}; support score {total}."
                ),
                values=assessment.model_dump(mode="json"),
            )
        ]


def _remaining_threshold_minutes(
    observer: Observer,
    start: datetime,
    sunset: datetime,
    strong_threshold: float,
    effective_threshold: float,
) -> tuple[int, int]:
    if start >= sunset:
        return 0, 0
    total_minutes = int((sunset - start).total_seconds() // 60)
    strong = 0
    effective = 0
    for offset in range(0, total_minutes, 5):
        sample = start + timedelta(minutes=offset + 2.5)
        solar_elevation = elevation(observer, sample)
        interval = min(5, total_minutes - offset)
        if solar_elevation >= strong_threshold:
            strong += interval
        if solar_elevation >= effective_threshold:
            effective += interval
    return strong, effective


def _latest_group(package: EvidencePackage, source_group: str) -> EvidenceItem | None:
    items = [item for item in package.items if item.source_group == source_group]
    return max(items, key=lambda item: item.available_at) if items else None


def _solar_score(solar: SolarHeatingWindow) -> int:
    if solar.remaining_strong_heating_minutes >= 90:
        return 2
    if solar.remaining_strong_heating_minutes >= 30:
        return 1
    if solar.remaining_effective_heating_minutes < 90:
        return -2
    return -1


def _momentum_score(slope: float | None) -> int:
    if slope is None:
        return 0
    if slope >= 1.5:
        return 2
    if slope >= 0.5:
        return 1
    if slope <= 0:
        return -1
    return 0


def _surface_cloud_score(values: dict[str, Any]) -> int:
    cloud = values.get("latest_total_cloud_fraction_proxy")
    if not isinstance(cloud, (int, float)):
        return 0
    cloud = float(cloud)
    if cloud >= 0.75:
        return -1
    if cloud <= 0.375:
        return 1
    return 0


def _himawari_score(package: EvidencePackage) -> int:
    score = 0
    for item in package.items:
        if item.source_group not in {"radiation_cloud", "surface_radiation"}:
            continue
        product = item.values.get("product")
        latest = item.values.get("latest_value")
        change = item.values.get("recent_six_point_change")
        if not isinstance(latest, (int, float)):
            continue
        if product == "CLOT":
            if latest <= 5:
                score += 1
            elif latest >= 20:
                score -= 1
            if isinstance(change, (int, float)):
                if change <= -5:
                    score += 1
                elif change >= 5:
                    score -= 1
        elif product == "SWR":
            if latest >= 400:
                score += 1
            elif latest < 150:
                score -= 1
    return max(-2, min(2, score))


def _radar_score(package: EvidencePackage) -> int:
    item = _latest_group(package, "radar_scene")
    if item is None or item.values.get("semantic_status") != "SUCCEEDED":
        return 0
    interpretation = item.values.get("semantic_interpretation") or {}
    focus = interpretation.get("focus_precipitation")
    threat = interpretation.get("threat_to_focus")
    outflow = interpretation.get("outflow_boundary_signal")
    if focus in {"MODERATE", "HEAVY"} or threat == "HIGH":
        return -2
    if focus == "LIGHT" or threat == "MEDIUM" or outflow == "LIKELY":
        return -1
    if (
        focus == "NONE"
        and threat == "LOW"
        and interpretation.get("convective_echoes") == "NONE"
    ):
        return 1
    return 0


def _delayed_peak_guard_score(
    package: EvidencePackage,
    profile: StationProfile,
    solar: SolarHeatingWindow,
) -> int:
    peak_hour = profile.expected_peak_local_hour_median
    if peak_hour is None:
        return 0
    local = package.as_of.astimezone(ZoneInfo(profile.timezone))
    if local.hour < peak_hour and solar.remaining_effective_heating_minutes >= 120:
        return 1
    return 0


def _dry_boundary_layer_score(
    values: dict[str, Any], profile: StationProfile
) -> int:
    threshold = profile.dry_heating_dewpoint_depression_c
    depression = values.get("latest_dewpoint_depression_c")
    if threshold is None or not isinstance(depression, (int, float)):
        return 0
    cloud = values.get("latest_total_cloud_fraction_proxy")
    if (
        depression >= threshold
        and not values.get("latest_precipitation_reported")
        and (not isinstance(cloud, (int, float)) or cloud <= 0.375)
    ):
        return 1
    return 0


def _air_mass_transition_score(
    values: dict[str, Any], profile: StationProfile
) -> int:
    wind_shift = values.get("recent_wind_direction_change_degrees")
    dewpoint_change = values.get("recent_dewpoint_change_c")
    slope = values.get("recent_temperature_slope_c_per_hour")
    if (
        isinstance(wind_shift, (int, float))
        and wind_shift >= profile.wind_shift_watch_degrees
        and (
            isinstance(dewpoint_change, (int, float)) and dewpoint_change >= 1.5
            or isinstance(slope, (int, float)) and slope <= 0
        )
    ):
        return -2
    cloud = values.get("latest_total_cloud_fraction_proxy")
    if (
        isinstance(dewpoint_change, (int, float))
        and dewpoint_change <= -2
        and not values.get("latest_precipitation_reported")
        and (not isinstance(cloud, (int, float)) or cloud <= 0.375)
    ):
        return 1
    return 0


def _surface_network_score(package: EvidencePackage) -> int:
    item = _latest_group(package, "upstream_surface_network")
    if item is None:
        return 0
    if item.values.get("boundary_risk") == "ELEVATED":
        return -2
    if item.values.get("warm_advection_support") == "PRESENT":
        return 1
    return 0


def _full_recovery_likely(
    debt: float, capacity: RecoveryLevel, solar: SolarHeatingWindow
) -> bool:
    if debt <= 0:
        return capacity is not RecoveryLevel.LOW
    if debt <= 1.5:
        return capacity in {RecoveryLevel.MEDIUM, RecoveryLevel.HIGH}
    if debt <= 3:
        return (
            capacity is RecoveryLevel.HIGH
            and solar.remaining_effective_heating_minutes >= 120
        )
    return False


def _watch_conditions(
    package: EvidencePackage,
    observed: ObservedHeatingStatus,
    solar: SolarHeatingWindow,
    profile: StationProfile,
) -> list[str]:
    conditions = ["下一份METAR的温度斜率是否明显加速"]
    features = _latest_group(package, "heating_chain_features")
    feature_values = features.values if features is not None else {}
    if profile.himawari_supported:
        conditions.append("Himawari云光学厚度是否持续下降")
    elif profile.satellite_provider == "meteosat":
        conditions.append(
            "Meteosat云型与红外序列是否显示上游云带向机场发展或接近"
        )
    elif profile.satellite_provider == "goes":
        conditions.append(
            "GOES GeoColor与红外序列是否显示云带、对流或出流边界向机场发展"
        )
    else:
        conditions.append("后续METAR和TAF是否显示高云、对流云或尘雾正在增加")
    if profile.radar_site:
        conditions.append(
            f"{profile.radar_site}雷达是否出现向机场接近的对流回波或出流边界信号"
        )
    surface_network = _latest_group(package, "upstream_surface_network")
    if surface_network is not None:
        if surface_network.values.get("boundary_risk") == "ELEVATED":
            conditions.append(
                f"周边站冷湿边界信号是否继续向{profile.station}传播，并由本站风温露点突变确认"
            )
        elif not surface_network.values.get("usable_upstream_stations"):
            conditions.append(
                "当前气象上游站缺少可用温度，下一轮周边METAR能否补齐上游气团证据"
            )
    if observed.heating_debt_c > 1.5:
        conditions.append("累计升温亏损能否在强辐射窗口结束前收窄至1.5℃以内")
    if profile.expected_peak_local_hour_median is not None:
        local_hour = package.as_of.astimezone(ZoneInfo(profile.timezone)).hour
        if local_hour < profile.expected_peak_local_hour_median:
            conditions.append(
                f"当地典型峰值时段{profile.expected_peak_local_hour_median}时前"
                "温度是否保持正斜率"
            )
    wind_shift = feature_values.get("recent_wind_direction_change_degrees")
    if isinstance(wind_shift, (int, float)) and wind_shift >= profile.wind_shift_watch_degrees:
        conditions.append("近期风向已明显转变，后续METAR温度和露点是否显示冷暖平流")
    dewpoint_change = feature_values.get("recent_dewpoint_change_c")
    if isinstance(dewpoint_change, (int, float)) and abs(dewpoint_change) >= 3:
        conditions.append("近期露点变化是否延续并确认气团转换")
    elevated_cloud_change = feature_values.get(
        "recent_elevated_cloud_fraction_change"
    )
    if isinstance(elevated_cloud_change, (int, float)) and elevated_cloud_change >= 0.375:
        conditions.append("新增中高云是否开始削弱后续短波升温")
    if solar.solar_noon_passed:
        conditions.append("太阳过中天后温度是否仍能维持正斜率")
    if any(
        item.values.get("latest_precipitation_reported")
        for item in package.items
        if item.source_group == "heating_chain_features"
    ):
        conditions.append("降水停止后地表蒸发冷却是否继续压制升温")
    return conditions
