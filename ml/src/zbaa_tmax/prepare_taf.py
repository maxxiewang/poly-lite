"""Create a leakage-safe, local-day TAF feature table and audit report."""

from __future__ import annotations

import argparse
import json
from collections import Counter
from datetime import timezone
from pathlib import Path

import pandas as pd

from .taf import build_daily_taf_features, parse_taf


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--audit", type=Path, required=True)
    parser.add_argument("--start-date", default="2016-01-02")
    parser.add_argument("--end-date", default="2025-12-31")
    parser.add_argument("--timezone", default="Asia/Shanghai")
    parser.add_argument("--decision-hour", type=int, default=12)
    parser.add_argument("--availability-delay-minutes", type=int, default=10)
    parser.add_argument(
        "--station",
        default="ZBAA",
        help="Expected four-letter ICAO station in each TAF",
    )
    args = parser.parse_args()

    source = pd.read_csv(args.input, low_memory=False)
    issued = pd.to_datetime(source["issued_utc"], utc=True)
    reports = [
        parse_taf(
            row.taf_raw,
            timestamp.to_pydatetime(),
            row.taf_status,
            expected_station=args.station.upper(),
        )
        for row, timestamp in zip(source.itertuples(index=False), issued)
    ]
    daily = build_daily_taf_features(
        reports,
        args.start_date,
        args.end_date,
        timezone_name=args.timezone,
        decision_hour_local=args.decision_hour,
        availability_delay_minutes=args.availability_delay_minutes,
    )

    args.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = args.output.with_suffix(args.output.suffix + ".tmp")
    daily.to_csv(temporary, index=False)
    temporary.replace(args.output)

    parse_errors = Counter(
        report.parse_error for report in reports if report.parse_error
    )
    status_counts = Counter(report.status for report in reports)
    usable = sum(report.usable for report in reports)
    tx_available = daily["taf_tx_c"].notna()
    fallback_available = daily["taf_last_target_tx_c"].notna()
    selected_issued = pd.to_datetime(
        daily["selected_taf_issued_utc"], utc=True
    )
    decision = pd.to_datetime(daily["decision_time_utc"], utc=True)
    years = pd.to_datetime(daily["local_date"]).dt.year

    def coverage(mask: pd.Series, column: str) -> dict[str, object]:
        available = daily.loc[mask, column].notna()
        return {
            "days": int(mask.sum()),
            "available": int(available.sum()),
            "missing": int((~available).sum()),
            "coverage": float(available.mean()),
        }

    audit = {
        "source_csv": str(args.input.resolve()),
        "output_csv": str(args.output.resolve()),
        "station": args.station.upper(),
        "raw_record_count": len(reports),
        "usable_raw_record_count": usable,
        "raw_status_counts": dict(sorted(status_counts.items())),
        "parse_error_counts": dict(sorted(parse_errors.items())),
        "internal_issue_time_missing_count": sum(
            report.parse_error is None and report.internal_issued_utc is None
            for report in reports
        ),
        "internal_issue_time_mismatch_count": sum(
            report.parse_error is None
            and report.internal_issued_utc is not None
            and not report.issue_time_consistent
            for report in reports
        ),
        "daily_row_count": len(daily),
        "daily_taf_selected_count": int(daily["taf_available"].sum()),
        "daily_tx_available_count": int(tx_available.sum()),
        "daily_tx_missing_count": int((~tx_available).sum()),
        "daily_tx_coverage": float(tx_available.mean()),
        "daily_last_target_tx_available_count": int(fallback_available.sum()),
        "daily_last_target_tx_missing_count": int((~fallback_available).sum()),
        "daily_last_target_tx_coverage": float(fallback_available.mean()),
        "current_tx_coverage_by_year": {
            str(year): coverage(years == year, "taf_tx_c")
            for year in sorted(years.unique())
        },
        "last_target_tx_coverage_by_year": {
            str(year): coverage(years == year, "taf_last_target_tx_c")
            for year in sorted(years.unique())
        },
        "experiment_split_coverage": {
            "train_2016_2023": {
                "current_tx": coverage(years <= 2023, "taf_tx_c"),
                "last_target_tx": coverage(
                    years <= 2023, "taf_last_target_tx_c"
                ),
            },
            "validation_2024": {
                "current_tx": coverage(years == 2024, "taf_tx_c"),
                "last_target_tx": coverage(
                    years == 2024, "taf_last_target_tx_c"
                ),
            },
            "test_2025": {
                "current_tx": coverage(years == 2025, "taf_tx_c"),
                "last_target_tx": coverage(
                    years == 2025, "taf_last_target_tx_c"
                ),
            },
        },
        "selected_status_counts": daily[
            "selected_taf_status"
        ].value_counts(dropna=False).to_dict(),
        "selected_after_cutoff_count": int(
            (selected_issued > decision).fillna(False).sum()
        ),
        "selected_inside_propagation_buffer_count": int(
            (
                selected_issued
                > decision
                - pd.to_timedelta(
                    args.availability_delay_minutes, unit="minutes"
                )
            )
            .fillna(False)
            .sum()
        ),
        "first_local_date": daily["local_date"].iloc[0],
        "last_local_date": daily["local_date"].iloc[-1],
        "decision_hour_local": args.decision_hour,
        "availability_delay_minutes": args.availability_delay_minutes,
        "timezone": args.timezone,
        "selection_rule": (
            "At local decision time, choose the latest usable TAF whose "
            "OGIMET timestamp is not later than the cutoff, is no older than "
            "36 hours, and whose validity overlaps the remaining local day."
        ),
        "target_mapping": (
            f"Use TX occurrences whose {args.timezone} local date equals the "
            "sample local_date; if multiple exist, use the maximum TX."
        ),
        "availability_assumption": (
            "OGIMET row time plus the configured propagation delay is treated "
            "as availability time. Internal TAF issue time must agree within "
            "one minute."
        ),
        "generated_utc": pd.Timestamp.now(tz=timezone.utc).isoformat(),
    }
    args.audit.parent.mkdir(parents=True, exist_ok=True)
    audit_tmp = args.audit.with_suffix(args.audit.suffix + ".tmp")
    audit_tmp.write_text(
        json.dumps(audit, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    audit_tmp.replace(args.audit)
    print(json.dumps(audit, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
