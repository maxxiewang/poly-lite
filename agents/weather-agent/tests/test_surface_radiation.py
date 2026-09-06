from datetime import datetime, timedelta, timezone
from dataclasses import replace

from weather_agent.surface_radiation import (
    RadiationEvidenceClass,
    RadiationSpatialMethod,
    SurfaceRadiationSample,
    SurfaceRadiationSeries,
    build_surface_radiation_evidence,
)
from weather_agent.investigation import EvidenceLedger
from weather_agent.models import EvidencePackage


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


def test_same_latest_time_but_corrected_series_gets_a_new_immutable_id() -> None:
    original = _series(RadiationEvidenceClass.SATELLITE_RETRIEVAL)
    corrected = SurfaceRadiationSeries(
        source_id=original.source_id,
        source_name=original.source_name,
        evidence_class=original.evidence_class,
        spatial_method=original.spatial_method,
        latitude=original.latitude,
        longitude=original.longitude,
        samples=(*original.samples[:-2], SurfaceRadiationSample(
            observed_at=original.samples[-2].observed_at,
            value_w_m2=999,
        ), original.samples[-1]),
        fetched_at=original.fetched_at + timedelta(seconds=5),
        nominal_resolution_km=original.nominal_resolution_km,
        retrieval_method=original.retrieval_method,
    )

    original_evidence = build_surface_radiation_evidence(
        "ZBAA", original, timedelta(minutes=20)
    )
    corrected_evidence = build_surface_radiation_evidence(
        "ZBAA", corrected, timedelta(minutes=20)
    )

    assert original_evidence.observed_at == corrected_evidence.observed_at
    assert original_evidence.evidence_id != corrected_evidence.evidence_id


def test_ledger_keeps_corrected_window_and_deduplicates_refetch_metadata() -> None:
    original = _series(RadiationEvidenceClass.SATELLITE_RETRIEVAL)
    refetched = replace(
        original, fetched_at=original.fetched_at + timedelta(seconds=5)
    )
    corrected = replace(
        original,
        samples=(
            *original.samples[:-2],
            SurfaceRadiationSample(
                observed_at=original.samples[-2].observed_at,
                value_w_m2=999,
            ),
            original.samples[-1],
        ),
        fetched_at=original.fetched_at + timedelta(seconds=10),
    )
    as_of = original.samples[-1].observed_at + timedelta(hours=1)
    ledger = EvidenceLedger("ZBAA", as_of)

    original_evidence = build_surface_radiation_evidence(
        "ZBAA", original, timedelta(minutes=20)
    )
    refetched_evidence = build_surface_radiation_evidence(
        "ZBAA", refetched, timedelta(minutes=20)
    )
    corrected_evidence = build_surface_radiation_evidence(
        "ZBAA", corrected, timedelta(minutes=20)
    )

    ledger.append(
        EvidencePackage(
            station="ZBAA", as_of=as_of, items=[original_evidence]
        )
    )
    assert ledger.append(
        EvidencePackage(
            station="ZBAA", as_of=as_of, items=[refetched_evidence]
        ),
        allow_identical=True,
    ) == []
    assert ledger.append(
        EvidencePackage(
            station="ZBAA", as_of=as_of, items=[corrected_evidence]
        ),
        allow_identical=True,
    ) == [corrected_evidence.evidence_id]
