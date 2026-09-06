"""Offline, airport-day-weighted verification of frozen threshold decisions.

No data collection, LLM calls, trading or automatic policy promotion occurs here.
Inputs must be exported frozen forecasts with independently verified METAR labels.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from pathlib import Path
from statistics import mean
from typing import Literal
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field, model_validator

from weather_agent.profiles import StationProfileRepository


class FrozenThresholdCase(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    task_id: str = Field(min_length=1)
    station: str
    local_date: date
    as_of: datetime
    latest_evidence_available_at: datetime
    strategy_version: str = Field(min_length=1)
    model_name: str = Field(min_length=1)
    threshold_c: int
    decision: Literal["YES", "NO", "WAIT"]
    confidence: Literal["LOW", "MEDIUM", "HIGH"]
    observed_maximum_c: int | None = None
    taf_reported_maximum_c: int | None = None
    taf_available_at: datetime | None = None
    model_reported_maximum_c: int | None = None
    model_available_at: datetime | None = None
    probability_exceeds: float | None = Field(default=None, ge=0, le=1)
    duration_seconds: float = Field(default=0, ge=0)
    # Weather labels, not a market bucket or another station's settlement.
    observation_contract: Literal["station_local_day_integer_metar_strict_gt"]
    verified_reported_maximum_c: int
    settlement_verified: Literal[True]
    settlement_source: str = Field(min_length=1)
    settlement_verified_at: datetime

    @model_validator(mode="after")
    def validate_frozen_time(self):
        profile = StationProfileRepository().load(self.station)
        zone = ZoneInfo(profile.timezone)
        times = [self.as_of, self.latest_evidence_available_at, self.settlement_verified_at]
        times.extend(at for at in (self.taf_available_at, self.model_available_at) if at is not None)
        if any(at.tzinfo is None for at in times):
            raise ValueError("evaluation timestamps must be timezone-aware")
        if self.as_of.astimezone(zone).date() != self.local_date:
            raise ValueError("evaluation local date does not match airport timezone")
        if self.latest_evidence_available_at > self.as_of:
            raise ValueError("forecast contains evidence unavailable at its cutoff")
        day_end = datetime.combine(self.local_date + timedelta(days=1), time(), zone)
        if self.settlement_verified_at < day_end:
            raise ValueError("final METAR label must be verified after the airport local day")
        if self.observed_maximum_c is not None and self.verified_reported_maximum_c < self.observed_maximum_c:
            raise ValueError("final maximum contradicts the frozen observed maximum")
        for prefix in ("taf", "model"):
            value = getattr(self, f"{prefix}_reported_maximum_c")
            at = getattr(self, f"{prefix}_available_at")
            if (value is None) != (at is None) or (at is not None and at > self.as_of):
                raise ValueError(f"{prefix} baseline requires its matching pre-cutoff availability time")
        return self


def _day_mean(rows, function):
    by_day = defaultdict(list)
    for row in rows:
        value = function(row)
        if value is not None:
            by_day[(row.station, row.local_date)].append(float(value))
    return mean(mean(values) for values in by_day.values()) if by_day else None


def _truth(row):
    return row.verified_reported_maximum_c > row.threshold_c


def _baseline(row, prefix):
    temperature = getattr(row, f"{prefix}_reported_maximum_c")
    if temperature is None:
        return None
    maximum = max(temperature, row.observed_maximum_c) if row.observed_maximum_c is not None else temperature
    return maximum > row.threshold_c


def _summary(rows):
    answered = [row for row in rows if row.decision != "WAIT"]
    probability_rows = [row for row in rows if row.probability_exceeds is not None]
    paired = {}
    for prefix in ("taf", "model"):
        common = [row for row in rows if _baseline(row, prefix) is not None]
        paired[prefix] = {
            "case_count": len(common), "airport_days": len({(r.station, r.local_date) for r in common}),
            "baseline_accuracy": _day_mean(common, lambda r: _baseline(r, prefix) == _truth(r)),
            "agent_coverage": _day_mean(common, lambda r: r.decision != "WAIT"),
            "agent_answered_accuracy": _day_mean(common, lambda r: None if r.decision == "WAIT" else (r.decision == "YES") == _truth(r)),
            "corrected_baseline_errors": sum(r.decision != "WAIT" and (r.decision == "YES") == _truth(r)
                                              and _baseline(r, prefix) != _truth(r) for r in common),
            "introduced_errors": sum(r.decision != "WAIT" and (r.decision == "YES") != _truth(r)
                                      and _baseline(r, prefix) == _truth(r) for r in common),
            "withheld_correct_baseline_cases": sum(r.decision == "WAIT" and _baseline(r, prefix) == _truth(r) for r in common),
            "withheld_incorrect_baseline_cases": sum(r.decision == "WAIT" and _baseline(r, prefix) != _truth(r) for r in common),
        }
    return {
        "case_count": len(rows), "airport_days": len({(r.station, r.local_date) for r in rows}),
        "answered_case_count": len(answered),
        "coverage": _day_mean(rows, lambda r: r.decision != "WAIT"),
        "answered_accuracy": _day_mean(answered, lambda r: (r.decision == "YES") == _truth(r)),
        "false_yes_count": sum(r.decision == "YES" and not _truth(r) for r in rows),
        "false_no_count": sum(r.decision == "NO" and _truth(r) for r in rows),
        "mean_duration_seconds": _day_mean(rows, lambda r: r.duration_seconds),
        "probability_case_count": len(probability_rows),
        "brier_score": _day_mean(probability_rows, lambda r: (r.probability_exceeds - int(_truth(r))) ** 2),
        "confidence_reliability": {
            level: {"case_count": len(group := [r for r in answered if r.confidence == level]),
                    "answered_accuracy": _day_mean(group, lambda r: (r.decision == "YES") == _truth(r))}
            for level in ("LOW", "MEDIUM", "HIGH")
        },
        "paired_baselines": paired,
    }


def evaluate_threshold_cases(cases: list[FrozenThresholdCase]) -> dict:
    if not cases:
        raise ValueError("threshold evaluation requires frozen cases")
    ids = [row.task_id for row in cases]
    if len(ids) != len(set(ids)):
        raise ValueError("duplicate task ids would overcount forecasts")
    versions = {(r.strategy_version, r.model_name) for r in cases}
    if len(versions) != 1:
        raise ValueError("evaluate each strategy/model version separately")
    identities = {(r.station, r.as_of, r.threshold_c) for r in cases}
    if len(identities) != len(cases):
        raise ValueError("duplicate airport/cutoff/threshold forecasts must be evaluated separately for repeatability")
    cohorts = defaultdict(list)
    for row in cases:
        zone = ZoneInfo(StationProfileRepository().load(row.station).timezone)
        local = row.as_of.astimezone(zone)
        already = row.observed_maximum_c is not None and row.observed_maximum_c > row.threshold_c
        cohorts[f"{row.station}|month={local.month:02d}|hour={local.hour:02d}|{'already_crossed' if already else 'unresolved_event'}"].append(row)
    unresolved = [r for r in cases if r.observed_maximum_c is None or r.observed_maximum_c <= r.threshold_c]
    canonical = json.dumps([r.model_dump(mode="json") for r in sorted(cases, key=lambda r: r.task_id)], sort_keys=True)
    strategy, model = next(iter(versions))
    return {
        "evaluation_version": "threshold-evaluation-v1", "strategy_version": strategy, "model_name": model,
        "input_sha256": hashlib.sha256(canonical.encode()).hexdigest(),
        "weighting": "mean within airport-day, then equal weight per airport-day; diagnostic counts remain raw",
        "overall": _summary(cases), "unresolved_events": _summary(unresolved),
        "cohorts": {name: _summary(rows) for name, rows in sorted(cohorts.items())},
        "production_promotion_allowed": False,
        "limitations": [
            "Source verification and original frozen input provenance must be independently audited.",
            "Cohort samples, seasonal coverage and paired errors require review; no automatic admission is inferred.",
            "Repeated intraday forecasts and thresholds are not independent sample days.",
            "Brier score is absent without supplied probabilities; confidence labels are never converted to probabilities.",
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cases", type=Path, required=True, help="JSONL frozen forecasts with verified same-station METAR labels")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.cases.resolve() == args.output.resolve():
        parser.error("output must not overwrite the frozen input")
    rows = [FrozenThresholdCase.model_validate_json(line) for line in args.cases.read_text(encoding="utf-8").splitlines() if line.strip()]
    report = evaluate_threshold_cases(rows)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"output": str(args.output), "airport_days": report["overall"]["airport_days"]}))


if __name__ == "__main__":
    main()
