"""Point-in-time snapshot construction.

No function here is allowed to silently fall back to a later NWP run. Doing so
would make a backtest look better by using forecasts unavailable at the time.
"""

from datetime import datetime
from typing import Iterable, Sequence

from .contracts import DecisionSnapshot, MetarObservation, NwpForecastPoint
from .quality import RejectionReason


class SnapshotRejected(ValueError):
    def __init__(self, reason: RejectionReason):
        super().__init__(reason.value)
        self.reason = reason


def select_asof_metar(
    observations: Iterable[MetarObservation],
    station_icao: str,
    decision_at_utc: datetime,
    minimum_rows: int = 2,
) -> tuple[MetarObservation, ...]:
    rows = tuple(
        sorted(
            (
                row
                for row in observations
                if row.station_icao == station_icao and row.observed_at_utc <= decision_at_utc
            ),
            key=lambda row: row.observed_at_utc,
        )
    )
    if len(rows) < minimum_rows:
        raise SnapshotRejected(RejectionReason.INSUFFICIENT_METAR_HISTORY)
    return rows


def select_asof_nwp_path(
    points: Iterable[NwpForecastPoint],
    station_icao: str,
    decision_at_utc: datetime,
) -> tuple[NwpForecastPoint, ...]:
    eligible = [
        point
        for point in points
        if point.station_icao == station_icao
        and point.run_available_at_utc <= decision_at_utc
        and point.valid_at_utc >= decision_at_utc
    ]
    if not eligible:
        raise SnapshotRejected(RejectionReason.NWP_NOT_AVAILABLE_AT_DECISION)

    # Use the latest run that was actually available, then retain its future path.
    selected_run = max(point.run_available_at_utc for point in eligible)
    selected = tuple(
        sorted(
            (point for point in eligible if point.run_available_at_utc == selected_run),
            key=lambda point: point.valid_at_utc,
        )
    )
    if not selected:
        raise SnapshotRejected(RejectionReason.NWP_MISSING_FUTURE_PATH)
    return selected


def build_snapshot(
    observations: Sequence[MetarObservation],
    forecast_points: Sequence[NwpForecastPoint],
    station_icao: str,
    decision_at_utc: datetime,
) -> DecisionSnapshot:
    metar_rows = select_asof_metar(observations, station_icao, decision_at_utc)
    nwp_rows = select_asof_nwp_path(forecast_points, station_icao, decision_at_utc)
    return DecisionSnapshot(
        station_icao=station_icao,
        decision_at_utc=decision_at_utc,
        metar_rows=metar_rows,
        nwp_rows=nwp_rows,
    )

