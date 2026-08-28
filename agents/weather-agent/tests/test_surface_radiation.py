from datetime import datetime, timedelta, timezone

from weather_agent.surface_radiation import (
    RadiationEvidenceClass,
    RadiationSpatialMethod,
    SurfaceRadiationSample,
    SurfaceRadiationSeries,
    build_surface_radiation_evidence,
)


UTC = timezone.utc


def _series(evidence_class: RadiationEvidenceClass) -> SurfaceRadiationSeries:
    start = datetime(2026, 8, 28, 2, 0, tzinfo=UTC)
    return SurfaceRadiationSeries(
        source_id="test",
        source_name="fixture",
        evidence_class=evidence_class,
        spatial_method=(
            RadiationSpatialMethod.MODEL_GRID_INTERPOLATION
            if evidence_class is RadiationEvidenceClass.MODEL_FORECAST
            else RadiationSpatialMethod.DIRECT_POINT
        ),
        latitude=40.0,
        longitude=116.0,
        samples=tuple(
            SurfaceRadiationSample(
                observed_at=start + timedelta(minutes=10 * index),
                value_w_m2=100 + index * 20,
            )
            for index in range(6)
        ),
        fetched_at=start + timedelta(hours=1),
    )


def test_satellite_direct_point_series_qualifies_as_scalar_swr() -> None:
    evidence = build_surface_radiation_evidence(
        "ZBAA",
        _series(RadiationEvidenceClass.SATELLITE_RETRIEVAL),
        timedelta(minutes=20),
    )

    assert evidence.source_group == "surface_radiation"
    assert evidence.values["qualifies_as_scalar_swr"] is True
    assert evidence.values["recent_trapezoid_energy_kwh_m2"] == 0.125


def test_model_forecast_does_not_qualify_as_observed_scalar_swr() -> None:
    evidence = build_surface_radiation_evidence(
        "ZBAA",
        _series(RadiationEvidenceClass.MODEL_FORECAST),
        timedelta(minutes=0),
    )

    assert evidence.values["quality_status"] == "USABLE"
    assert evidence.values["qualifies_as_scalar_swr"] is False
