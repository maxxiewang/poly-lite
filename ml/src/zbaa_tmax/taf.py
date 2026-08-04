"""Parse archived airport TAF reports and build point-in-time daily features."""

from __future__ import annotations

import hashlib
import re
from bisect import bisect_left, bisect_right
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pandas as pd


HEADER_RE = re.compile(
    r"^TAF(?:\s+(?P<status>AMD|COR))?\s+(?P<station>[A-Z]{4})"
    r"(?:\s+(?P<issue>\d{6})Z)?"
    r"\s+(?P<validity>\d{4}/\d{4}|\d{6})\b"
)
TX_RE = re.compile(r"\bTX(?P<temperature>M?\d{2})/(?P<when>\d{2}|\d{4})Z")
PRECIPITATION_RE = re.compile(
    r"\b[-+]?(?:SH|TS|FZ)?(?:RA|SN|DZ|PL|GR|GS|SG|IC)\b"
)
FOG_RE = re.compile(r"\b(?:FG|BR|HZ)\b")


@dataclass(frozen=True)
class TafTemperature:
    temperature_c: int
    occurrence_utc: datetime


@dataclass(frozen=True)
class ParsedTaf:
    raw: str
    normalized: str
    status: str
    ogimet_issued_utc: datetime
    internal_issued_utc: datetime | None
    issue_time_consistent: bool
    valid_start_utc: datetime | None
    valid_end_utc: datetime | None
    temperatures: tuple[TafTemperature, ...]
    parse_error: str | None

    @property
    def usable(self) -> bool:
        return (
            self.parse_error is None
            and self.issue_time_consistent
            and self.valid_start_utc is not None
            and self.valid_end_utc is not None
        )


def normalize_taf(raw: str) -> str:
    return re.sub(r"\s+", " ", raw).strip()


def _month_candidates(anchor: datetime, day: int, hour: int) -> list[datetime]:
    candidates: list[datetime] = []
    for offset in (-2, -1, 0, 1, 2):
        month_index = anchor.year * 12 + anchor.month - 1 + offset
        year, month_zero = divmod(month_index, 12)
        month = month_zero + 1
        try:
            base = datetime(year, month, day, tzinfo=timezone.utc)
        except ValueError:
            continue
        candidates.append(base + timedelta(hours=hour))
    return candidates


def _closest_day_hour(anchor: datetime, day: int, hour: int) -> datetime:
    candidates = _month_candidates(anchor, day, hour)
    if not candidates:
        raise ValueError(f"invalid day/hour: {day:02d}/{hour:02d}")
    return min(candidates, key=lambda value: abs(value - anchor))


def _parse_internal_issue(token: str | None, anchor: datetime) -> datetime | None:
    if token is None:
        return None
    return _closest_day_hour(
        anchor,
        int(token[:2]),
        int(token[2:4]),
    ).replace(minute=int(token[4:6]))


def _parse_validity(token: str, anchor: datetime) -> tuple[datetime, datetime]:
    if "/" in token:
        start_token, end_token = token.split("/")
        start = _closest_day_hour(
            anchor, int(start_token[:2]), int(start_token[2:])
        )
        end_candidates = _month_candidates(
            start, int(end_token[:2]), int(end_token[2:])
        )
        possible = [
            value
            for value in end_candidates
            if start < value <= start + timedelta(hours=48)
        ]
        if not possible:
            raise ValueError(f"cannot resolve validity end: {token}")
        return start, min(possible)

    day = int(token[:2])
    start_hour = int(token[2:4])
    end_hour = int(token[4:6])
    start = _closest_day_hour(anchor, day, start_hour)
    if end_hour == 24:
        end = start.replace(hour=0) + timedelta(days=1)
    else:
        end = start.replace(hour=end_hour)
        if end <= start:
            end += timedelta(days=1)
    return start, end


def _parse_temperature(value: str) -> int:
    return -int(value[1:]) if value.startswith("M") else int(value)


def _parse_tx(
    normalized: str,
    anchor: datetime,
    valid_start: datetime,
    valid_end: datetime,
) -> tuple[TafTemperature, ...]:
    values: list[TafTemperature] = []
    for match in TX_RE.finditer(normalized):
        token = match.group("when")
        if len(token) == 4:
            occurrence = _closest_day_hour(
                anchor, int(token[:2]), int(token[2:])
            )
        else:
            hour = int(token)
            candidates: list[datetime] = []
            current = valid_start.replace(minute=0, second=0, microsecond=0)
            while current <= valid_end:
                if current.hour == hour:
                    candidates.append(current)
                current += timedelta(hours=1)
            if not candidates:
                continue
            occurrence = candidates[0]
        if valid_start <= occurrence <= valid_end:
            values.append(
                TafTemperature(
                    temperature_c=_parse_temperature(
                        match.group("temperature")
                    ),
                    occurrence_utc=occurrence,
                )
            )
    return tuple(values)


def parse_taf(
    raw: str,
    ogimet_issued_utc: datetime,
    status: str,
    expected_station: str | None = None,
) -> ParsedTaf:
    if ogimet_issued_utc.tzinfo is None:
        raise ValueError("ogimet_issued_utc must be timezone-aware")
    anchor = ogimet_issued_utc.astimezone(timezone.utc)
    normalized = normalize_taf(raw)
    header = HEADER_RE.match(normalized)
    if (
        header is None
        or (
            expected_station is not None
            and header.group("station") != expected_station
        )
    ):
        return ParsedTaf(
            raw=raw,
            normalized=normalized,
            status=status,
            ogimet_issued_utc=anchor,
            internal_issued_utc=None,
            issue_time_consistent=False,
            valid_start_utc=None,
            valid_end_utc=None,
            temperatures=(),
            parse_error="header_unrecognized",
        )
    try:
        internal_issue = _parse_internal_issue(header.group("issue"), anchor)
        valid_start, valid_end = _parse_validity(
            header.group("validity"), internal_issue or anchor
        )
        temperatures = _parse_tx(
            normalized, internal_issue or anchor, valid_start, valid_end
        )
    except ValueError as error:
        return ParsedTaf(
            raw=raw,
            normalized=normalized,
            status=status,
            ogimet_issued_utc=anchor,
            internal_issued_utc=None,
            issue_time_consistent=False,
            valid_start_utc=None,
            valid_end_utc=None,
            temperatures=(),
            parse_error=str(error),
        )
    consistent = (
        internal_issue is not None
        and abs(internal_issue - anchor) <= timedelta(minutes=1)
    )
    return ParsedTaf(
        raw=raw,
        normalized=normalized,
        status=header.group("status") or status,
        ogimet_issued_utc=anchor,
        internal_issued_utc=internal_issue,
        issue_time_consistent=consistent,
        valid_start_utc=valid_start,
        valid_end_utc=valid_end,
        temperatures=temperatures,
        parse_error=None,
    )


def build_daily_taf_features(
    reports: list[ParsedTaf],
    start_date: str,
    end_date: str,
    timezone_name: str = "Asia/Shanghai",
    decision_hour_local: int = 12,
    availability_delay_minutes: int = 10,
) -> pd.DataFrame:
    """Select only TAF information available at each local decision time."""
    local_zone = ZoneInfo(timezone_name)
    ordered = sorted(reports, key=lambda report: report.ogimet_issued_utc)
    issued_times = [report.ogimet_issued_utc for report in ordered]
    rows: list[dict[str, object]] = []
    for target in pd.date_range(start_date, end_date, freq="D"):
        local_date = target.date()
        decision_local = datetime(
            local_date.year,
            local_date.month,
            local_date.day,
            decision_hour_local,
            tzinfo=local_zone,
        )
        decision_utc = decision_local.astimezone(timezone.utc)
        availability_cutoff = decision_utc - timedelta(
            minutes=availability_delay_minutes
        )
        day_end_utc = (
            datetime(
                local_date.year,
                local_date.month,
                local_date.day,
                tzinfo=local_zone,
            )
            + timedelta(days=1)
        ).astimezone(timezone.utc)
        recent_start = bisect_left(
            issued_times, decision_utc - timedelta(hours=36)
        )
        available_end = bisect_right(issued_times, availability_cutoff)
        candidates = [
            report
            for report in ordered[recent_start:available_end]
            if report.usable
            and report.valid_end_utc > decision_utc
            and report.valid_start_utc < day_end_utc
        ]
        selected = candidates[-1] if candidates else None
        base: dict[str, object] = {
            "local_date": local_date.isoformat(),
            "decision_time_local": decision_local.isoformat(),
            "decision_time_utc": decision_utc.isoformat().replace("+00:00", "Z"),
            "taf_available": int(selected is not None),
            "selected_taf_issued_utc": None,
            "selected_taf_valid_start_utc": None,
            "selected_taf_valid_end_utc": None,
            "selected_taf_status": None,
            "selected_taf_age_minutes": None,
            "selected_taf_sha256": None,
            "taf_tx_c": None,
            "taf_tx_time_utc": None,
            "taf_tx_time_local": None,
            "taf_tx_lead_hours": None,
            "taf_target_day_tx_count": 0,
            "taf_last_target_tx_c": None,
            "taf_last_target_tx_time_utc": None,
            "taf_last_target_tx_issued_utc": None,
            "taf_last_target_tx_age_minutes": None,
            "taf_last_target_tx_is_current": 0,
            "taf_selected_next_tx_c": None,
            "taf_selected_next_tx_time_utc": None,
            "taf_has_precipitation": 0,
            "taf_has_thunderstorm": 0,
            "taf_has_fog_mist_haze": 0,
            "taf_is_cavok": 0,
            "taf_revision_count_before_cutoff": sum(
                report.status in {"AMD", "COR"} for report in candidates
            ),
        }
        if selected is not None:
            def target_temperatures(report: ParsedTaf) -> list[TafTemperature]:
                return [
                    value
                    for value in report.temperatures
                    if value.occurrence_utc.astimezone(local_zone).date()
                    == local_date
                ]

            selected_target_temperatures = target_temperatures(selected)
            chosen = (
                max(
                    selected_target_temperatures,
                    key=lambda value: value.temperature_c,
                )
                if selected_target_temperatures
                else None
            )
            target_bearing_reports = [
                report for report in candidates if target_temperatures(report)
            ]
            last_target_report = (
                target_bearing_reports[-1] if target_bearing_reports else None
            )
            last_target = (
                max(
                    target_temperatures(last_target_report),
                    key=lambda value: value.temperature_c,
                )
                if last_target_report is not None
                else None
            )
            next_temperatures = [
                value
                for value in selected.temperatures
                if value.occurrence_utc.astimezone(local_zone).date() > local_date
            ]
            next_temperature = (
                min(next_temperatures, key=lambda value: value.occurrence_utc)
                if next_temperatures
                else None
            )
            base.update(
                {
                    "selected_taf_issued_utc": selected.ogimet_issued_utc.isoformat().replace(
                        "+00:00", "Z"
                    ),
                    "selected_taf_valid_start_utc": selected.valid_start_utc.isoformat().replace(
                        "+00:00", "Z"
                    ),
                    "selected_taf_valid_end_utc": selected.valid_end_utc.isoformat().replace(
                        "+00:00", "Z"
                    ),
                    "selected_taf_status": selected.status,
                    "selected_taf_age_minutes": (
                        decision_utc - selected.ogimet_issued_utc
                    ).total_seconds()
                    / 60,
                    "selected_taf_sha256": hashlib.sha256(
                        selected.raw.encode("utf-8")
                    ).hexdigest(),
                    "taf_target_day_tx_count": len(
                        selected_target_temperatures
                    ),
                    "taf_has_precipitation": int(
                        bool(PRECIPITATION_RE.search(selected.normalized))
                    ),
                    "taf_has_thunderstorm": int(
                        bool(re.search(r"\b(?:TS|[-+]?\w*TS\w*)\b", selected.normalized))
                    ),
                    "taf_has_fog_mist_haze": int(
                        bool(FOG_RE.search(selected.normalized))
                    ),
                    "taf_is_cavok": int(" CAVOK" in selected.normalized),
                }
            )
            if chosen is not None:
                occurrence_local = chosen.occurrence_utc.astimezone(local_zone)
                base.update(
                    {
                        "taf_tx_c": chosen.temperature_c,
                        "taf_tx_time_utc": chosen.occurrence_utc.isoformat().replace(
                            "+00:00", "Z"
                        ),
                        "taf_tx_time_local": occurrence_local.isoformat(),
                        "taf_tx_lead_hours": (
                            chosen.occurrence_utc - decision_utc
                        ).total_seconds()
                        / 3600,
                    }
                )
            if last_target is not None and last_target_report is not None:
                base.update(
                    {
                        "taf_last_target_tx_c": last_target.temperature_c,
                        "taf_last_target_tx_time_utc": last_target.occurrence_utc.isoformat().replace(
                            "+00:00", "Z"
                        ),
                        "taf_last_target_tx_issued_utc": last_target_report.ogimet_issued_utc.isoformat().replace(
                            "+00:00", "Z"
                        ),
                        "taf_last_target_tx_age_minutes": (
                            decision_utc - last_target_report.ogimet_issued_utc
                        ).total_seconds()
                        / 60,
                        "taf_last_target_tx_is_current": int(
                            last_target_report is selected
                        ),
                    }
                )
            if next_temperature is not None:
                base.update(
                    {
                        "taf_selected_next_tx_c": next_temperature.temperature_c,
                        "taf_selected_next_tx_time_utc": next_temperature.occurrence_utc.isoformat().replace(
                            "+00:00", "Z"
                        ),
                    }
                )
        rows.append(base)
    result = pd.DataFrame(rows)
    issued = pd.to_datetime(result["selected_taf_issued_utc"], utc=True)
    decisions = pd.to_datetime(result["decision_time_utc"], utc=True)
    if (issued.dropna() > decisions[issued.notna()]).any():
        raise RuntimeError("TAF selection leaked a post-decision report")
    return result
