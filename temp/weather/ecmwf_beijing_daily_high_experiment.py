#!/usr/bin/env python3
from __future__ import annotations

import argparse
import contextlib
import json
import os
import re
import sys
import tempfile
import time
import warnings
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import requests
import xarray as xr
from ecmwf.opendata import Client

warnings.filterwarnings("ignore", category=FutureWarning)


BEIJING_LAT = 40.0799
BEIJING_LON = 116.6031
BEIJING_TZ = "Asia/Shanghai"
BASE_URL = "https://data.ecmwf.int/forecasts"

MODEL_SPECS = [
    {
        "name": "aifs-single",
        "client_model": "aifs-single",
        "stream": "oper",
        "type": "fc",
        "regex": r"-(\d+)h-oper-fc\.grib2",
        "path": "aifs-single/0p25/oper",
    },
    {
        "name": "aifs-ens-cf",
        "client_model": "aifs-ens",
        "stream": "enfo",
        "type": "cf",
        "regex": r"-(\d+)h-enfo-cf\.grib2",
        "path": "aifs-ens/0p25/enfo",
    },
    {
        "name": "aifs-ens-pf",
        "client_model": "aifs-ens",
        "stream": "enfo",
        "type": "pf",
        "regex": r"-(\d+)h-enfo-pf\.grib2",
        "path": "aifs-ens/0p25/enfo",
    },
]


@dataclass
class StepPoint:
    source_date: str
    cycle: str
    step: int
    valid_utc: str
    valid_local: str
    temp_c: float | None = None
    members: dict[int, float] | None = None
    error: str | None = None


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Fetch ECMWF open-data AIFS forecasts and compute the target local day's daily high temperature."
    )
    parser.add_argument("--target-date", default="2026-04-12", help="Target local date in YYYY-MM-DD")
    parser.add_argument("--timezone", default=BEIJING_TZ, help="Local timezone, default: Asia/Shanghai")
    parser.add_argument("--lat", type=float, default=BEIJING_LAT, help="Target latitude")
    parser.add_argument("--lon", type=float, default=BEIJING_LON, help="Target longitude")
    parser.add_argument("--lookback-days", type=int, default=1, help="How many UTC dates back to scan for runs")
    parser.add_argument("--expand-pf-members", action="store_true", help="Print all 50 PF member daily highs")
    return parser.parse_args()


def list_steps(source_date: str, cycle: str, spec: dict[str, str]) -> list[int]:
    url = f"{BASE_URL}/{source_date}/{cycle}/{spec['path']}/"
    response = requests.get(url, timeout=20)
    if response.status_code != 200:
        return []
    steps = sorted({int(match) for match in re.findall(spec["regex"], response.text)})
    return steps


def valid_local_datetime(source_date: str, cycle: str, step: int, tz_name: str) -> datetime:
    run_utc = datetime.strptime(f"{source_date}{cycle[:2]}", "%Y%m%d%H").replace(tzinfo=timezone.utc)
    valid_utc = run_utc + timedelta(hours=step)
    return valid_utc.astimezone(ZoneInfo(tz_name))


def collect_relevant_steps(target_date: str, tz_name: str, lookback_days: int) -> dict[str, list[StepPoint]]:
    target = date.fromisoformat(target_date)
    results: dict[str, list[StepPoint]] = {spec["name"]: [] for spec in MODEL_SPECS}

    for day_offset in range(lookback_days, -1, -1):
        source_date = (target - timedelta(days=day_offset)).strftime("%Y%m%d")
        for cycle in ("00z", "06z", "12z", "18z"):
            for spec in MODEL_SPECS:
                for step in list_steps(source_date, cycle, spec):
                    local_dt = valid_local_datetime(source_date, cycle, step, tz_name)
                    if local_dt.date().isoformat() != target_date:
                        continue
                    results[spec["name"]].append(
                        StepPoint(
                            source_date=source_date,
                            cycle=cycle,
                            step=step,
                            valid_utc=local_dt.astimezone(timezone.utc).isoformat(),
                            valid_local=local_dt.isoformat(),
                        )
                    )

    for key in results:
        results[key].sort(key=lambda item: (item.source_date, item.cycle, item.step))
    return results


def download_and_extract(
    spec: dict[str, str],
    point: StepPoint,
    lat: float,
    lon: float,
) -> StepPoint:
    target_path = Path(tempfile.gettempdir()) / (
        f"{spec['name']}-{point.source_date}-{point.cycle}-{point.step}h-2t.grib2"
    )

    client = Client(model=spec["client_model"])
    attempts = 3

    for attempt in range(1, attempts + 1):
        try:
            with open(os.devnull, "w") as devnull, contextlib.redirect_stdout(devnull), contextlib.redirect_stderr(devnull):
                client.retrieve(
                    date=int(point.source_date),
                    time=int(point.cycle[:2]),
                    step=point.step,
                    param="2t",
                    stream=spec["stream"],
                    type=spec["type"],
                    target=str(target_path),
                )

                dataset = xr.open_dataset(target_path, engine="cfgrib")
                field = dataset["t2m"].sel(latitude=lat, longitude=lon, method="nearest")

                if "number" in field.dims:
                    members = {
                        int(number): round(float(field.sel(number=number).values) - 273.15, 3)
                        for number in field["number"].values
                    }
                    point.members = members
                else:
                    point.temp_c = round(float(field.values) - 273.15, 3)
            return point
        except Exception as exc:
            point.error = f"{type(exc).__name__}: {exc}"
            if attempt < attempts:
                time.sleep(attempt)
            else:
                return point

    return point


def hydrate_points(
    spec: dict[str, str],
    points: list[StepPoint],
    lat: float,
    lon: float,
) -> list[StepPoint]:
    hydrated: list[StepPoint] = []
    total = len(points)
    for idx, point in enumerate(points, start=1):
        print(
            f"[{spec['name']}] processing {idx}/{total}: "
            f"{point.source_date} {point.cycle} +{point.step}h -> {point.valid_local}",
            flush=True,
        )
        hydrated_point = download_and_extract(spec, point, lat, lon)
        if hydrated_point.error:
            print(
                f"[{spec['name']}] failed {idx}/{total}: "
                f"{point.source_date} {point.cycle} +{point.step}h -> {hydrated_point.error}",
                flush=True,
            )
        else:
            if hydrated_point.temp_c is not None:
                detail = f"{hydrated_point.temp_c:.3f}C"
            elif hydrated_point.members:
                detail = f"{len(hydrated_point.members)} members"
            else:
                detail = "ok"
            print(
                f"[{spec['name']}] done {idx}/{total}: "
                f"{point.source_date} {point.cycle} +{point.step}h -> {detail}",
                flush=True,
            )
        hydrated.append(hydrated_point)
    return hydrated


def summarize(points: list[StepPoint]) -> dict[str, Any]:
    succeeded = [point for point in points if point.error is None]
    failed = [point for point in points if point.error is not None]
    scalar_values = [point.temp_c for point in succeeded if point.temp_c is not None]
    member_maps = [point.members for point in succeeded if point.members]

    summary: dict[str, Any] = {
        "steps": [
            {
                "source_date": point.source_date,
                "cycle": point.cycle,
                "step": point.step,
                "valid_local": point.valid_local,
                "temp_c": point.temp_c,
            }
            for point in succeeded
            if point.temp_c is not None
        ]
    }
    if failed:
        summary["failed_steps"] = [
            {
                "source_date": point.source_date,
                "cycle": point.cycle,
                "step": point.step,
                "error": point.error,
            }
            for point in failed
        ]

    if scalar_values:
        best_idx = max(range(len(scalar_values)), key=lambda idx: scalar_values[idx])
        scalar_points = [point for point in succeeded if point.temp_c is not None]
        best = scalar_points[best_idx]
        summary["daily_high_c"] = best.temp_c
        summary["peak_at_local"] = best.valid_local
        return summary

    if member_maps:
        member_highs: dict[int, float] = {}
        for member in member_maps[0].keys():
            member_highs[member] = max(members[member] for members in member_maps if members and member in members)
        values = list(member_highs.values())
        summary["member_highs_c"] = member_highs
        summary["daily_high_mean_c"] = round(sum(values) / len(values), 3)
        summary["daily_high_min_c"] = round(min(values), 3)
        summary["daily_high_max_c"] = round(max(values), 3)
        summary["daily_high_spread_c"] = round(max(values) - min(values), 3)
        return summary

    summary["note"] = "No relevant steps found or source run unavailable"
    return summary


def main() -> int:
    args = parse_args()
    relevant = collect_relevant_steps(args.target_date, args.timezone, args.lookback_days)

    print(f"target_date={args.target_date}")
    print(f"timezone={args.timezone}")
    print(f"lat={args.lat}")
    print(f"lon={args.lon}")
    print()

    for spec in MODEL_SPECS:
        name = spec["name"]
        points = relevant[name]
        print(f"[{name}] relevant_steps={len(points)}")
        if not points:
            print(json.dumps({"model": name, "note": "No official runs matched the target local date"}, ensure_ascii=False))
            print()
            continue

        hydrated = hydrate_points(spec, points, args.lat, args.lon)
        summary = summarize(hydrated)

        print(json.dumps({"model": name, **summary}, ensure_ascii=False))
        if summary.get("failed_steps"):
            print("failed_steps_summary")
            for item in summary["failed_steps"]:
                print(f"{item['source_date']} {item['cycle']} +{item['step']}h -> {item['error']}")
        if name == "aifs-ens-pf" and "member_highs_c" in summary:
            print("pf_member_highs_c")
            member_highs = summary["member_highs_c"]
            members_to_print = member_highs if args.expand_pf_members else {k: member_highs[k] for k in sorted(member_highs)}
            for member in sorted(members_to_print):
                print(f"pf{member},{members_to_print[member]:.3f}")
        print()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
