from datetime import datetime, timezone

from weather_agent.models import (
    EvidenceItem,
    EvidencePackage,
    ObservedPathStatus,
    PathTendency,
    RecoveryLevel,
)
from weather_agent.prediction import (
    ObservedHeatingStatusEnricher,
    RecoveryCapacityEnricher,
    SolarHeatingWindowEnricher,
    _radar_score,
)
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc


def test_radar_semantics_can_veto_or_support_recovery() -> None:
    at = datetime(2026, 8, 28, 18, 0, tzinfo=UTC)

    def package(focus, threat, echoes, outflow="NONE"):
        return EvidencePackage(
            station="KDAL",
            as_of=at,
            items=[
                _item(
                    "radar",
                    "radar_scene",
                    at,
                    {
                        "semantic_status": "SUCCEEDED",
                        "semantic_interpretation": {
                            "focus_precipitation": focus,
                            "threat_to_focus": threat,
                            "convective_echoes": echoes,
                            "outflow_boundary_signal": outflow,
                        },
                    },
                )
            ],
        )

    assert _radar_score(package("HEAVY", "HIGH", "ORGANIZED")) == -2
    assert _radar_score(package("NONE", "LOW", "NONE")) == 1


def test_solar_window_shrinks_during_the_afternoon() -> None:
    profile = StationProfileRepository().load("ZBAA")
    morning = EvidencePackage(
        station="ZBAA",
        as_of=datetime(2026, 8, 28, 1, 0, tzinfo=UTC),
    )
    afternoon = EvidencePackage(
        station="ZBAA",
        as_of=datetime(2026, 8, 28, 6, 0, tzinfo=UTC),
    )
    enricher = SolarHeatingWindowEnricher()

    morning_values = enricher.enrich(morning, profile)[0].values
    afternoon_values = enricher.enrich(afternoon, profile)[0].values

    assert morning_values["solar_noon_passed"] is False
    assert afternoon_values["solar_noon_passed"] is True
    assert (
        morning_values["remaining_strong_heating_minutes"]
        > afternoon_values["remaining_strong_heating_minutes"]
    )
    assert (
        morning_values["remaining_effective_heating_minutes"]
        > afternoon_values["remaining_effective_heating_minutes"]
    )


def test_observed_status_calculates_heating_debt() -> None:
    as_of = datetime(2026, 8, 28, 4, 0, tzinfo=UTC)
    package = EvidencePackage(
        station="ZBAA",
        as_of=as_of,
        items=[
            _item(
                "features",
                "heating_chain_features",
                as_of,
                {
                    "recent_temperature_slope_c_per_hour": 0.0,
                    "plateau_minutes": 90,
                },
            ),
            _item(
                "baseline",
                "baseline_comparison",
                as_of,
                {
                    "observed_accumulated_rise_c": 2.0,
                    "baseline_median_rise_c": 6.0,
                    "baseline_p25_rise_c": 4.0,
                    "baseline_p75_rise_c": 8.0,
                    "observed_percentile_rank": 12.0,
                },
            ),
        ],
    )

    evidence = ObservedHeatingStatusEnricher().enrich(
        package, StationProfileRepository().load("ZBAA")
    )[0]

    assert evidence.values["path_status"] == "BELOW_BASELINE"
    assert evidence.values["heating_debt_c"] == 4.0


def test_strong_morning_conditions_can_recover_small_debt() -> None:
    package = _recovery_package(
        debt=1.0,
        strong_minutes=150,
        effective_minutes=300,
        slope=2.0,
        cloud=0.0,
        precipitation=False,
        clot=2.0,
        clot_change=-8.0,
    )

    result = RecoveryCapacityEnricher().enrich(
        package, StationProfileRepository().load("ZBAA")
    )[0].values

    assert result["capacity"] == RecoveryLevel.HIGH.value
    assert result["full_recovery_likely"] is True
    assert result["suggested_path_tendency"] == PathTendency.BASELINE.value


def test_late_cloudy_rainy_conditions_cannot_recover_large_debt() -> None:
    package = _recovery_package(
        debt=5.0,
        strong_minutes=10,
        effective_minutes=70,
        slope=0.0,
        cloud=1.0,
        precipitation=True,
        clot=35.0,
        clot_change=9.0,
    )

    result = RecoveryCapacityEnricher().enrich(
        package, StationProfileRepository().load("ZBAA")
    )[0].values

    assert result["capacity"] == RecoveryLevel.LOW.value
    assert result["full_recovery_likely"] is False
    assert result["suggested_path_tendency"] == PathTendency.COLD.value


def test_unknown_metar_cloud_state_does_not_add_clear_sky_support() -> None:
    package = _recovery_package(
        debt=1.0,
        strong_minutes=150,
        effective_minutes=300,
        slope=1.0,
        cloud=None,
        precipitation=False,
        clot=10.0,
        clot_change=0.0,
    )

    result = RecoveryCapacityEnricher().enrich(
        package, StationProfileRepository().load("ZBAA")
    )[0].values

    assert result["score_breakdown"]["surface_cloud"] == 0


def test_lemd_watch_conditions_use_local_sources_and_late_peak() -> None:
    zbaa_package = _recovery_package(
        debt=2.0,
        strong_minutes=240,
        effective_minutes=360,
        slope=0.8,
        cloud=0.0,
        precipitation=False,
        clot=2.0,
        clot_change=-4.0,
    )
    package = EvidencePackage(
        station="LEMD",
        as_of=datetime(2026, 8, 28, 11, 0, tzinfo=UTC),
        items=zbaa_package.items[:-1],
    )
    feature = next(
        item for item in package.items if item.source_group == "heating_chain_features"
    )
    feature.values.update(
        {
            "latest_dewpoint_depression_c": 15,
            "recent_dewpoint_change_c": -4,
            "recent_wind_direction_change_degrees": 70,
            "recent_elevated_cloud_fraction_change": 0.5,
        }
    )

    result = RecoveryCapacityEnricher().enrich(
        package, StationProfileRepository().load("LEMD")
    )[0].values

    assert not any("Himawari" in condition for condition in result["next_watch_conditions"])
    assert any("Meteosat" in condition for condition in result["next_watch_conditions"])
    assert any("16时前" in condition for condition in result["next_watch_conditions"])
    assert any("风向" in condition for condition in result["next_watch_conditions"])
    assert any("露点" in condition for condition in result["next_watch_conditions"])
    assert any("中高云" in condition for condition in result["next_watch_conditions"])
    assert result["score_breakdown"]["delayed_peak_guard"] == 1
    assert result["score_breakdown"]["dry_boundary_layer"] == 1
    assert result["typical_peak_guard_active"] is True
    assert result["dry_boundary_layer_support"] is True


def _recovery_package(
    *,
    debt,
    strong_minutes,
    effective_minutes,
    slope,
    cloud,
    precipitation,
    clot,
    clot_change,
):
    as_of = datetime(2026, 8, 28, 4, 0, tzinfo=UTC)
    return EvidencePackage(
        station="ZBAA",
        as_of=as_of,
        items=[
            _item(
                "observed",
                "observed_heating_status",
                as_of,
                {
                    "path_status": ObservedPathStatus.BELOW_BASELINE.value,
                    "observed_accumulated_rise_c": 3.0,
                    "baseline_median_rise_c": 3.0 + debt,
                    "heating_debt_c": debt,
                    "observed_percentile_rank": 15,
                    "recent_temperature_slope_c_per_hour": slope,
                    "plateau_minutes": 60,
                },
            ),
            _item(
                "solar",
                "solar_window",
                as_of,
                {
                    "solar_elevation_deg": 45,
                    "sunrise_at": as_of.isoformat(),
                    "solar_noon_at": as_of.isoformat(),
                    "sunset_at": as_of.isoformat(),
                    "solar_noon_passed": False,
                    "remaining_daylight_minutes": effective_minutes + 60,
                    "remaining_strong_heating_minutes": strong_minutes,
                    "remaining_effective_heating_minutes": effective_minutes,
                },
            ),
            _item(
                "features",
                "heating_chain_features",
                as_of,
                {
                    "latest_total_cloud_fraction_proxy": cloud,
                    "latest_precipitation_reported": precipitation,
                },
            ),
            _item(
                "clot",
                "radiation_cloud",
                as_of,
                {
                    "product": "CLOT",
                    "latest_value": clot,
                    "recent_six_point_change": clot_change,
                },
            ),
        ],
    )


def _item(evidence_id, source_group, at, values):
    return EvidenceItem(
        evidence_id=evidence_id,
        source="fixture",
        source_group=source_group,
        observed_at=at,
        available_at=at,
        summary=evidence_id,
        values=values,
    )
