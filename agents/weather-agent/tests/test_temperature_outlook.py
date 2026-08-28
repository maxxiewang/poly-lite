from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.ncei_history import HistoricalMetar, NceiMetarHistoryStore
from weather_agent.profiles import StationProfileRepository
from weather_agent.temperature_outlook import SameDayHighTemperatureOutlookEnricher


UTC = timezone.utc
DALLAS = ZoneInfo("America/Chicago")


def test_outlook_adds_historical_remaining_warming_to_current_temperature(
    tmp_path,
) -> None:
    store = NceiMetarHistoryStore(tmp_path / "history.sqlite3")
    records = []
    remaining_warming = [6.0, 7.0, 8.0, 9.0, 10.0]
    for offset, warming in enumerate(remaining_warming):
        local_day = date(2025, 8, 26) + timedelta(days=offset)
        target = datetime(
            local_day.year, local_day.month, local_day.day, 9, 0, tzinfo=DALLAS
        )
        records.extend(
            [
                HistoricalMetar("KDAL", target.astimezone(UTC), 25.0),
                HistoricalMetar(
                    "KDAL",
                    (target + timedelta(hours=7)).astimezone(UTC),
                    25.0 + warming,
                ),
                HistoricalMetar(
                    "KDAL",
                    (target + timedelta(hours=10)).astimezone(UTC),
                    24.0,
                ),
            ]
        )
    store.upsert(records)
    as_of = datetime(2026, 8, 28, 14, 5, tzinfo=UTC)
    package = EvidencePackage(
        station="KDAL",
        as_of=as_of,
        items=[
            EvidenceItem(
                evidence_id="features",
                source="fixture",
                source_group="heating_chain_features",
                observed_at=datetime(2026, 8, 28, 13, 53, tzinfo=UTC),
                available_at=as_of,
                summary="Latest KDAL temperature",
                values={
                    "latest_observation_at": "2026-08-28T13:53:00+00:00",
                    "latest_temperature_c": 29.0,
                    "maximum_temperature_c_so_far": 29.0,
                },
            )
        ],
    )

    evidence = SameDayHighTemperatureOutlookEnricher(
        store, minimum_sample_days=5
    ).enrich(package, StationProfileRepository().load("KDAL"))[0]

    assert evidence.source_group == "temperature_outlook"
    assert evidence.values["forecast_high_temperature_c"] == 37.0
    assert evidence.values["forecast_high_temperature_lower_c"] == 36.0
    assert evidence.values["forecast_high_temperature_upper_c"] == 38.0
    assert evidence.values["sample_days"] == 5
    assert evidence.values["forecast_sample_highs_c"] == [35.0, 36.0, 37.0, 38.0, 39.0]


def test_outlook_never_forecasts_below_maximum_observed_so_far(tmp_path) -> None:
    store = NceiMetarHistoryStore(tmp_path / "history.sqlite3")
    profile = StationProfileRepository().load("KDAL")
    historical_day = date(2025, 8, 28)
    target = datetime(2025, 8, 28, 16, 0, tzinfo=DALLAS)
    store.upsert(
        [
            HistoricalMetar("KDAL", target.astimezone(UTC), 35.0),
            HistoricalMetar(
                "KDAL", (target + timedelta(hours=2)).astimezone(UTC), 35.0
            ),
        ]
    )
    as_of = datetime(2026, 8, 28, 21, 5, tzinfo=UTC)
    package = EvidencePackage(
        station="KDAL",
        as_of=as_of,
        items=[
            EvidenceItem(
                evidence_id="features",
                source="fixture",
                source_group="heating_chain_features",
                observed_at=datetime(2026, 8, 28, 21, 0, tzinfo=UTC),
                available_at=as_of,
                summary="Cooling after observed maximum",
                values={
                    "latest_observation_at": "2026-08-28T21:00:00+00:00",
                    "latest_temperature_c": 34.0,
                    "maximum_temperature_c_so_far": 36.0,
                },
            )
        ],
    )

    values = SameDayHighTemperatureOutlookEnricher(
        store, minimum_sample_days=1
    ).enrich(package, profile)[0].values

    assert values["forecast_high_temperature_c"] == 36.0
    assert values["forecast_high_temperature_lower_c"] == 36.0
    assert values["forecast_high_temperature_upper_c"] == 36.0
