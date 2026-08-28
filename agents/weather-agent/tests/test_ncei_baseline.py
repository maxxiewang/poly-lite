from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from weather_agent.baseline import HistoricalHeatingBaselineEnricher
from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.ncei_history import HistoricalMetar, NceiMetarHistoryStore
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc
CST = ZoneInfo("Asia/Shanghai")
MADRID = ZoneInfo("Europe/Madrid")


def test_ncei_csv_import_keeps_only_metar_and_decodes_temperature(tmp_path) -> None:
    csv_text = "\n".join(
        [
            '"DATE","REPORT_TYPE","TMP","REM"',
            '"2025-08-28T00:00:00","FM-12","+0300,1","SYNOP"',
            '"2025-08-28T00:30:00","FM-15","+0310,1","MET060METAR ZBAA TEST="',
            '"2025-08-28T01:00:00","FM-15","+9999,9","METAR MISSING="',
        ]
    )
    store = NceiMetarHistoryStore(tmp_path / "history.sqlite3")

    imported = store.import_ncei_csv("ZBAA", 2025, csv_text)
    records = store.fetch_before(
        "ZBAA", datetime(2026, 1, 1, tzinfo=UTC)
    )

    assert imported == 1
    assert records[0].temperature_c == 31.0
    assert records[0].raw_report == "ZBAA TEST"


def test_historical_baseline_compares_accumulated_rise(tmp_path) -> None:
    store = NceiMetarHistoryStore(tmp_path / "history.sqlite3")
    records = []
    rises = [4, 5, 6, 7, 8]
    for offset, rise in enumerate(rises):
        local_day = date(2025, 8, 26) + timedelta(days=offset)
        anchor = datetime.combine(local_day, datetime.min.time(), tzinfo=CST) + timedelta(
            hours=5
        )
        target = anchor + timedelta(hours=5)
        records.extend(
            [
                HistoricalMetar("ZBAA", anchor.astimezone(UTC), 20.0),
                HistoricalMetar("ZBAA", target.astimezone(UTC), 20.0 + rise),
            ]
        )
    store.upsert(records)

    current_day = date(2026, 8, 28)
    current_anchor = datetime.combine(
        current_day, datetime.min.time(), tzinfo=CST
    ) + timedelta(hours=5)
    current_target = current_anchor + timedelta(hours=5)
    items = [
        _current_metar("anchor", current_anchor.astimezone(UTC), 22),
        _current_metar("target", current_target.astimezone(UTC), 25),
    ]
    package = EvidencePackage(
        station="ZBAA",
        as_of=current_target.astimezone(UTC) + timedelta(minutes=10),
        items=items,
    )
    profile = StationProfileRepository().load("ZBAA")

    evidence = HistoricalHeatingBaselineEnricher(
        store, minimum_sample_days=5
    ).enrich(package, profile)[0]

    assert evidence.source_group == "baseline_comparison"
    assert evidence.values["observed_accumulated_rise_c"] == 3
    assert evidence.values["baseline_median_rise_c"] == 6
    assert evidence.values["rise_anomaly_c"] == -3
    assert evidence.values["sample_days"] == 5


def test_lemd_baseline_uses_station_specific_seven_am_anchor(tmp_path) -> None:
    store = NceiMetarHistoryStore(tmp_path / "lemd-history.sqlite3")
    historical_day = date(2025, 7, 15)
    historical_anchor = datetime.combine(
        historical_day, datetime.min.time(), tzinfo=MADRID
    ) + timedelta(hours=7)
    historical_target = historical_anchor + timedelta(hours=8)
    store.upsert(
        [
            HistoricalMetar("LEMD", historical_anchor.astimezone(UTC), 18.0),
            HistoricalMetar("LEMD", historical_target.astimezone(UTC), 32.0),
        ]
    )

    current_day = date(2026, 7, 15)
    current_anchor = datetime.combine(
        current_day, datetime.min.time(), tzinfo=MADRID
    ) + timedelta(hours=7)
    current_target = current_anchor + timedelta(hours=8)
    package = EvidencePackage(
        station="LEMD",
        as_of=current_target.astimezone(UTC) + timedelta(minutes=10),
        items=[
            _current_metar("lemd-anchor", current_anchor.astimezone(UTC), 20),
            _current_metar("lemd-target", current_target.astimezone(UTC), 33),
        ],
    )

    evidence = HistoricalHeatingBaselineEnricher(
        store, minimum_sample_days=1
    ).enrich(package, StationProfileRepository().load("LEMD"))[0]

    assert evidence.values["anchor_local_hour"] == 7
    assert evidence.values["observed_accumulated_rise_c"] == 13
    assert evidence.values["baseline_median_rise_c"] == 14


def _current_metar(evidence_id: str, observed_at: datetime, temperature: int):
    return EvidenceItem(
        evidence_id=evidence_id,
        source="fixture",
        source_group="surface_observation",
        observed_at=observed_at,
        available_at=observed_at + timedelta(minutes=5),
        summary="Current METAR",
        values={"temperature_c": temperature},
    )
