import asyncio
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from weather_agent.aviation_weather import (
    FetchedRecords,
    normalize_metar,
    normalize_taf,
)
from weather_agent.metar_analogs import (
    RecentMetarAnalogEvidenceProvider,
    SelectedMetarAnalogOutcomeRevealer,
    _build_temperature_corridor,
    build_analog_candidate_pool,
)
from weather_agent.models import (
    AnalogDayOutcome,
    AnalogDaySelection,
    AnalogDaySelectionStatus,
    AnalogTafComparisonStatus,
    EvidencePackage,
)
from weather_agent.observation_store import SQLiteRawWeatherStore
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc
BEIJING = ZoneInfo("Asia/Shanghai")
AS_OF = datetime(2026, 9, 3, 1, 15, tzinfo=UTC)


def _record(observed_at: datetime, temperature: int, *, dewpoint: int = 20) -> dict:
    station = "ZBAA"
    return {
        "icaoId": station,
        "obsTime": observed_at.timestamp(),
        "reportTime": observed_at.isoformat().replace("+00:00", "Z"),
        "receiptTime": observed_at.isoformat().replace("+00:00", "Z"),
        "temp": temperature,
        "dewp": dewpoint,
        "wdir": 180,
        "wspd": 3,
        "rawOb": (
            f"METAR {station} {observed_at.strftime('%d%H%M')}Z "
            f"18003MPS CAVOK {temperature}/{dewpoint} Q1012"
        ),
    }


def _observations(records: list[dict]) -> list:
    return [normalize_metar(record, AS_OF) for record in records]


def _local_observation(day: int, hour: int, temperature: int) -> dict:
    observed_at = datetime(2026, 9, day, hour, tzinfo=BEIJING).astimezone(UTC)
    return _record(observed_at, temperature)


def test_candidate_pool_uses_same_local_cutoff_and_hides_future_outcome() -> None:
    records = []
    for day, temperatures in (
        (3, [22, 24, 26, 28]),
        (2, [22, 24, 26, 28]),
        (1, [18, 20, 22, 24]),
    ):
        for hour, temperature in zip((6, 7, 8, 9), temperatures, strict=True):
            records.append(_local_observation(day, hour, temperature))
    # This known outcome belongs to Sep 2 after the 09:15 local selection cutoff.
    records.append(_local_observation(2, 14, 40))

    pool = build_analog_candidate_pool(
        _observations(records),
        as_of=AS_OF,
        timezone=BEIJING,
        lookback_days=2,
        candidate_limit=2,
    )

    assert pool["post_cutoff_outcomes_included"] is False
    assert pool["candidates"][0]["local_date"] == "2026-09-02"
    assert pool["candidates"][0]["maximum_temperature_c_so_far"] == 28
    assert pool["candidates"][0]["outcome_withheld"] is True
    assert "40" not in str(pool)
    assert all(
        point["local_time"] <= "09:15"
        for candidate in pool["candidates"]
        for point in candidate["temperature_path"]
    )


class _HistoryClient:
    def __init__(self, records: list[dict]) -> None:
        self.records = records
        self.calls = []

    async def fetch_metar_history(self, station, *, start_at, end_at, chunk_hours):
        self.calls.append((station, start_at, end_at, chunk_hours))
        return FetchedRecords(records=self.records, fetched_at=AS_OF)


class _HistoricalTafClient:
    def __init__(self, records: list[dict]) -> None:
        self.records = records
        self.calls = []

    async def fetch_tafs_at(self, station, *, at):
        self.calls.append((station, at))
        return FetchedRecords(records=self.records, fetched_at=AS_OF)


def _taf_record(
    *, issue_at: datetime, available_at: datetime, local_day: int, temperature: int,
    weather: str,
) -> dict:
    start = datetime(2026, 9, local_day, 0, tzinfo=BEIJING).astimezone(UTC)
    end = start + timedelta(days=1)
    return {
        "icaoId": "ZBAA",
        "issueTime": issue_at.isoformat(),
        "dbPopTime": available_at.isoformat(),
        "validTimeFrom": start.timestamp(),
        "validTimeTo": end.timestamp(),
        "rawTAF": (
            f"TAF ZBAA {issue_at.strftime('%d%H%M')}Z "
            f"{local_day:02d}00/{local_day:02d}24 CAVOK "
            f"TX{temperature:02d}/{local_day:02d}07Z"
        ),
        "fcsts": [
            {
                "timeFrom": start.timestamp(),
                "timeTo": end.timestamp(),
                "wxString": weather,
                "clouds": (
                    [{"cover": "BKN", "base": 3000, "type": "CB"}]
                    if "TS" in weather
                    else []
                ),
            }
        ],
    }


def test_provider_archives_full_history_but_exposes_only_candidate_prefix(tmp_path) -> None:
    records = []
    for day in (2, 3):
        for hour, temperature in zip((6, 7, 8, 9), (22, 24, 26, 28), strict=True):
            records.append(_local_observation(day, hour, temperature))
    records.append(_local_observation(2, 15, 35))
    client = _HistoryClient(records)
    store = SQLiteRawWeatherStore(tmp_path / "raw.sqlite3")
    provider = RecentMetarAnalogEvidenceProvider(
        client, store, lookback_days=2, candidate_limit=2
    )

    package = asyncio.run(
        provider.collect(
            "ZBAA", AS_OF, StationProfileRepository().load("ZBAA")
        )
    )

    assert store.count("ZBAA") == len(records)
    assert client.calls[0][0] == "ZBAA"
    assert client.calls[0][2] == AS_OF
    assert package.items[0].source_group == "recent_station_analog_candidates"
    assert "35" not in str(package.items[0].values)
    assert package.items[0].values["llm_selection_pending"] is True

    later_as_of = AS_OF.replace(minute=45)
    asyncio.run(
        provider.collect(
            "ZBAA", later_as_of, StationProfileRepository().load("ZBAA")
        )
    )
    assert client.calls[1][1] == AS_OF - timedelta(hours=2)
    assert client.calls[1][2] == later_as_of


def test_selected_outcome_is_revealed_only_after_selection(tmp_path) -> None:
    records = []
    for day in (2, 3):
        for hour, temperature in zip((6, 7, 8, 9), (22, 24, 26, 28), strict=True):
            records.append(_local_observation(day, hour, temperature))
    records.extend(
        [
            _local_observation(2, 12, 32),
            _local_observation(2, 15, 35),
            _local_observation(2, 19, 32),
        ]
    )
    store = SQLiteRawWeatherStore(tmp_path / "raw.sqlite3")
    candidate_provider = RecentMetarAnalogEvidenceProvider(
        _HistoryClient(records), store, lookback_days=2, candidate_limit=2
    )
    profile = StationProfileRepository().load("ZBAA")
    candidates = asyncio.run(candidate_provider.collect("ZBAA", AS_OF, profile))
    source = candidates.items[0]
    selected_id = source.values["candidates"][0]["candidate_id"]

    outcome_package, context = asyncio.run(
        SelectedMetarAnalogOutcomeRevealer(store).reveal(
            candidates,
            AnalogDaySelection(
                status=AnalogDaySelectionStatus.SELECTED,
                source_evidence_id=source.evidence_id,
                selected_candidate_ids=[selected_id],
                rationale="The same-clock temperature path is closely aligned.",
            ),
            profile,
        )
    )

    assert "35" not in str(source.values)
    assert context is not None
    assert context.selected_candidate_ids == [selected_id]
    assert context.outcomes[0].final_reported_metar_maximum_c == 35
    assert context.outcomes[0].remaining_warming_from_cutoff_c == 7
    assert context.outcomes[0].first_final_max_local_time == "15:00"
    comparison = context.pre_cutoff_comparisons[0]
    assert comparison.current_minus_analog_latest_temperature_c == 0
    assert comparison.same_clock_temperature_mae_c == 0
    assert comparison.wind_direction_separation_degrees == 0
    assert "historical_taf" in context.unavailable_historical_dimensions
    assert comparison.comparison_is_applicability_verdict is False
    assert outcome_package.items[0].source_group == "selected_station_analog_outcomes"


def test_no_reliable_selection_does_not_reveal_cached_outcomes(tmp_path) -> None:
    store = SQLiteRawWeatherStore(tmp_path / "raw.sqlite3")
    profile = StationProfileRepository().load("ZBAA")
    candidate = EvidencePackage(
        station="ZBAA",
        as_of=AS_OF,
        items=[],
    )

    package, context = asyncio.run(
        SelectedMetarAnalogOutcomeRevealer(store).reveal(
            candidate,
            AnalogDaySelection(
                status=AnalogDaySelectionStatus.NO_RELIABLE_ANALOG,
                rationale="No pre-cutoff candidate is sufficiently similar.",
            ),
            profile,
        )
    )

    assert package.items == []
    assert context is None


def test_selected_day_taf_is_compared_at_the_same_cutoff_and_cached(tmp_path) -> None:
    records = []
    for day in (2, 3):
        for hour, temperature in zip((6, 7, 8, 9), (22, 24, 26, 28), strict=True):
            records.append(_local_observation(day, hour, temperature))
    records.extend([_local_observation(2, 15, 35), _local_observation(2, 19, 32)])
    store = SQLiteRawWeatherStore(tmp_path / "raw.sqlite3")
    profile = StationProfileRepository().load("ZBAA")
    candidates = asyncio.run(
        RecentMetarAnalogEvidenceProvider(
            _HistoryClient(records), store, lookback_days=2, candidate_limit=2
        ).collect("ZBAA", AS_OF, profile)
    )
    historical_taf = _taf_record(
        issue_at=datetime(2026, 9, 1, 21, 0, tzinfo=UTC),
        available_at=datetime(2026, 9, 1, 22, 0, tzinfo=UTC),
        local_day=2,
        temperature=35,
        weather="-RA",
    )
    current_taf = _taf_record(
        issue_at=datetime(2026, 9, 2, 21, 0, tzinfo=UTC),
        available_at=datetime(2026, 9, 2, 22, 0, tzinfo=UTC),
        local_day=3,
        temperature=33,
        weather="TSRA",
    )
    candidates.items.append(normalize_taf(current_taf, AS_OF))
    source = next(
        item
        for item in candidates.items
        if item.source_group == "recent_station_analog_candidates"
    )
    selected_id = source.values["candidates"][0]["candidate_id"]
    selection = AnalogDaySelection(
        status=AnalogDaySelectionStatus.SELECTED,
        source_evidence_id=source.evidence_id,
        selected_candidate_ids=[selected_id],
        rationale="The pre-cutoff paths match.",
    )
    taf_client = _HistoricalTafClient([historical_taf])
    revealer = SelectedMetarAnalogOutcomeRevealer(store, taf_client)

    _, context = asyncio.run(revealer.reveal(candidates, selection, profile))
    _, repeated = asyncio.run(revealer.reveal(candidates, selection, profile))

    assert context is not None and repeated is not None
    comparison = context.taf_comparisons[0]
    assert comparison.status is AnalogTafComparisonStatus.COMPARABLE
    assert comparison.current_minus_historical_forecast_maximum_c == -2
    assert comparison.current_only_hazard_codes == [
        "CONVECTION",
        "HEATING_LIMITING_CLOUD",
    ]
    assert comparison.shared_hazard_codes == ["PRECIPITATION"]
    assert comparison.historical_only_hazard_codes == []
    assert "historical_taf" not in context.unavailable_historical_dimensions
    assert len(taf_client.calls) == 1


def _analog_outcome(
    candidate_id: str, remaining_warming: float, final_max: float
) -> AnalogDayOutcome:
    return AnalogDayOutcome(
        candidate_id=candidate_id,
        local_date=date(2026, 9, 2),
        cutoff_local_time="09:15",
        cutoff_latest_temperature_c=28.0,
        prefix_maximum_temperature_c=28.0,
        final_reported_metar_maximum_c=final_max,
        remaining_warming_from_cutoff_c=remaining_warming,
        additional_warming_above_prefix_max_c=remaining_warming,
        first_final_max_local_time="14:00",
        full_day_observation_count=20,
        post_cutoff_observation_count=12,
    )


def test_temperature_corridor_orders_bands_from_analogue_warming() -> None:
    current = {"latest_temperature_c": 28.0, "maximum_temperature_c_so_far": 28.0}
    outcomes = [
        _analog_outcome("a", remaining_warming=4.0, final_max=32.0),
        _analog_outcome("b", remaining_warming=6.0, final_max=34.0),
    ]
    corridor = _build_temperature_corridor(current, outcomes, [4.0, 6.0])

    assert corridor is not None
    assert corridor.current_latest_temperature_c == 28.0
    assert corridor.current_max_temperature_c == 28.0
    assert corridor.per_analog_projected_final_c == [32.0, 34.0]
    assert corridor.cold_cap_c == 28.0
    assert corridor.primary_lower_c == 32.0
    assert corridor.primary_upper_c == 34.0
    assert corridor.breakout_margin_c == 1.0
    assert corridor.hot_breakout_c == 35.0
    assert corridor.sample_size == 2
    assert any("not a calibrated forecast" in item for item in corridor.limitations)


def test_temperature_corridor_floors_at_already_achieved_maximum() -> None:
    current = {"latest_temperature_c": 26.0, "maximum_temperature_c_so_far": 30.0}
    outcomes = [_analog_outcome("a", remaining_warming=2.0, final_max=29.0)]
    corridor = _build_temperature_corridor(current, outcomes, [2.0])

    assert corridor is not None
    assert corridor.cold_cap_c == 30.0
    assert corridor.primary_lower_c == 30.0
    assert corridor.primary_upper_c == 30.0
    assert corridor.hot_breakout_c == 30.0
    assert corridor.breakout_margin_c == 0.0
    assert corridor.sample_size == 1


def test_temperature_corridor_requires_today_prefix() -> None:
    outcomes = [_analog_outcome("a", remaining_warming=4.0, final_max=32.0)]
    assert _build_temperature_corridor({}, outcomes, [4.0]) is None
