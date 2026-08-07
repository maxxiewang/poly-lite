"""Run station downloads serially with resumable per-station caches."""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path


DEFAULT_STATIONS = (
    "RKSI",
    "RKPK",
    "ZSJN",
    "ZHCC",
    "ZSQD",
    "ZGGG",
    "ZHHH",
    "ZUUU",
    "ZUCK",
    "ZGSZ",
    "RPLL",
    "UUWW",
    "LLBG",
    "FACT",
    "LEMD",
    "SAEZ",
    "SBGR",
    "MMMX",
)


def command_for_station(
    station: str,
    phase: str,
    start_year: int,
    end_year: int,
    taf_interval: float,
) -> list[str]:
    command = [
        sys.executable,
        "-m",
        "zbaa_tmax.download_station",
        "--station",
        station,
        "--start-year",
        str(start_year),
        "--end-year",
        str(end_year),
        "--taf-interval",
        str(taf_interval),
    ]
    if phase == "metar":
        command.append("--skip-taf")
    elif phase == "taf":
        command.append("--skip-metar")
    return command


def parser() -> argparse.ArgumentParser:
    result = argparse.ArgumentParser(
        description=(
            "Download multiple airports serially. Existing METAR chunks and "
            "TAF months are reused when the command is rerun."
        )
    )
    result.add_argument(
        "--stations",
        nargs="+",
        type=str.upper,
        default=list(DEFAULT_STATIONS),
    )
    result.add_argument(
        "--phase",
        choices=("metar", "taf", "all"),
        default="all",
    )
    result.add_argument("--start-year", type=int, default=2016)
    result.add_argument("--end-year", type=int, default=2025)
    result.add_argument("--taf-interval", type=float, default=10.0)
    result.add_argument(
        "--log-dir",
        type=Path,
        default=Path("artifacts/download_logs"),
    )
    return result


def main() -> None:
    args = parser().parse_args()
    if args.end_year < args.start_year:
        raise SystemExit("--end-year must not be earlier than --start-year")
    if args.taf_interval < 0:
        raise SystemExit("--taf-interval cannot be negative")

    args.log_dir.mkdir(parents=True, exist_ok=True)
    failures: list[str] = []
    for index, station in enumerate(args.stations, start=1):
        command = command_for_station(
            station,
            args.phase,
            args.start_year,
            args.end_year,
            args.taf_interval,
        )
        log_path = args.log_dir / f"{station.lower()}_{args.phase}.log"
        print(
            f"[{index}/{len(args.stations)}] {station} phase={args.phase} "
            f"log={log_path}",
            flush=True,
        )
        with log_path.open("a", encoding="utf-8") as log:
            completed = subprocess.run(
                command,
                stdout=log,
                stderr=subprocess.STDOUT,
                check=False,
            )
        if completed.returncode:
            failures.append(station)
            print(
                f"{station}: FAILED (exit={completed.returncode}); "
                "continuing with the next station",
                flush=True,
            )
        else:
            print(f"{station}: completed", flush=True)

    if failures:
        raise SystemExit(
            "Failed stations (rerun is safe): " + ", ".join(failures)
        )
    print("All requested station downloads completed", flush=True)


if __name__ == "__main__":
    main()
