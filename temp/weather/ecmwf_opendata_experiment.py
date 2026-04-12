"""
Minimal experiment script for ECMWF open data.

Goals:
1. Inspect the public directory layout under:
   https://data.ecmwf.int/forecasts/YYYYMMDD/
2. Confirm cycle folders such as 00z / 06z.
3. Inspect model folders such as ifs / aifs-single / aifs-ens.
4. Optionally inspect `ecmwf.opendata.Client` if the package is installed.
5. Optionally download 2m temperature slices and extract a nearest-grid value
   for a target point such as SAEZ.

Notes:
- ECMWF cycle names like 00z / 06z are UTC cycles.
- This script does not require `ecmwf-opendata` to inspect the directory tree.
- If `ecmwf-opendata` is installed, the script also prints Client signatures.
"""

from __future__ import annotations

import argparse
import importlib
import inspect
import os
import re
import tempfile
from dataclasses import dataclass
from urllib.parse import urlparse
from typing import Iterable

import requests


BASE_URL = "https://data.ecmwf.int/forecasts"
LINK_PATTERN = re.compile(r'href="([^"]+)"', re.IGNORECASE)


@dataclass
class DirectorySnapshot:
    url: str
    links: list[str]


def normalize_href(href: str) -> str:
    parsed = urlparse(href)
    path = parsed.path if parsed.path else href
    return path.rstrip("/").split("/")[-1]


def fetch_directory(url: str) -> DirectorySnapshot:
    response = requests.get(url, timeout=20)
    response.raise_for_status()
    ignored = {"favicon.ico", "forecasts", "open-ecpds"}
    links = sorted(
        {
            normalize_href(href)
            for href in LINK_PATTERN.findall(response.text)
            if href
            and href not in ("../", "/")
            and normalize_href(href)
            and normalize_href(href) not in ignored
        }
    )
    return DirectorySnapshot(url=url, links=links)


def filter_links(links: Iterable[str], pattern: str) -> list[str]:
    regex = re.compile(pattern)
    return [link for link in links if regex.fullmatch(link)]


def inspect_client() -> None:
    print("\n[ecmwf.opendata]")
    try:
        module = importlib.import_module("ecmwf.opendata")
    except ModuleNotFoundError:
        print("Package not installed: pip install ecmwf-opendata")
        return

    client_cls = getattr(module, "Client", None)
    if client_cls is None:
        print("Imported ecmwf.opendata, but no Client symbol was found.")
        return

    print(f"Module: {module.__file__}")
    print(f"Client signature: {inspect.signature(client_cls)}")

    for method_name in ("latest", "retrieve", "download"):
        method = getattr(client_cls, method_name, None)
        if method is None:
            continue
        try:
            signature = inspect.signature(method)
        except (TypeError, ValueError):
            signature = "<signature unavailable>"
        print(f"Client.{method_name}{signature}")


def extract_point_value(
    *,
    date: str,
    cycle: str,
    lat: float,
    lon: float,
    models: list[str],
    step: int,
) -> None:
    print("\n[point extraction]")
    try:
        from ecmwf.opendata import Client
    except ModuleNotFoundError:
        print("Package not installed: pip install ecmwf-opendata")
        return

    try:
        import xarray as xr
    except ModuleNotFoundError:
        print("Package not installed: pip install cfgrib eccodes xarray")
        return

    year = int(date[:4])
    month = int(date[4:6])
    day = int(date[6:8])
    cycle_hour = int(cycle.replace("z", ""))

    request_map: dict[str, dict[str, int | str]] = {
        "ifs": {"stream": "oper", "type": "fc"},
        "aifs-single": {"stream": "oper", "type": "fc"},
        "aifs-ens-cf": {"stream": "enfo", "type": "cf"},
        "aifs-ens-pf": {"stream": "enfo", "type": "pf", "number": 1},
    }

    for model_name in models:
        kwargs = request_map.get(model_name)
        if kwargs is None:
            print(f"- {model_name}: unsupported for point extraction")
            continue

        client_model = "aifs-ens" if model_name.startswith("aifs-ens") else model_name
        target_path = os.path.join(tempfile.gettempdir(), f"{model_name}-2t-step{step}.grib2")

        client = Client(model=client_model)
        client.retrieve(
            date=year * 10000 + month * 100 + day,
            time=cycle_hour,
            step=step,
            param="2t",
            target=target_path,
            **kwargs,
        )

        dataset = xr.open_dataset(target_path, engine="cfgrib")
        point = dataset["t2m"].sel(latitude=lat, longitude=lon, method="nearest")
        value_c = float(point.values) - 273.15
        point_lat = float(point.latitude.values)
        point_lon = float(point.longitude.values)

        print(
            f"- {model_name}: {value_c:.3f} C at "
            f"({point_lat:.2f}, {point_lon:.2f}) valid={dataset.valid_time.values}"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Inspect ECMWF open data layout and optional Python client.")
    parser.add_argument("--date", default="20260412", help="Date in YYYYMMDD format")
    parser.add_argument("--cycle", default=None, help="Optional cycle folder such as 00z or 06z")
    parser.add_argument(
        "--models",
        default="ifs,aifs-single,aifs-ens",
        help="Comma-separated model names to probe inside the cycle folder",
    )
    parser.add_argument("--extract-point", action="store_true", help="Download 2t and extract nearest-grid point values")
    parser.add_argument("--lat", type=float, default=-34.8222, help="Latitude for point extraction")
    parser.add_argument("--lon", type=float, default=-58.5358, help="Longitude for point extraction")
    parser.add_argument("--step", type=int, default=0, help="Forecast step hour for point extraction")
    args = parser.parse_args()

    date_url = f"{BASE_URL}/{args.date}/"
    print(f"[date directory] {date_url}")
    date_snapshot = fetch_directory(date_url)

    cycle_links = filter_links(date_snapshot.links, r"\d{2}z")
    print(f"Detected cycle folders: {cycle_links or 'none'}")
    print("Interpretation: cycle folders such as 00z / 06z are UTC run times.")

    inspect_client()

    if not args.cycle:
        return

    cycle_url = f"{date_url}{args.cycle}/"
    print(f"\n[cycle directory] {cycle_url}")
    cycle_snapshot = fetch_directory(cycle_url)
    requested_models = [item.strip() for item in args.models.split(",") if item.strip()]

    print(f"Requested model folders: {requested_models}")
    for model in requested_models:
        model_exists = model in cycle_snapshot.links
        print(f"- {model}: {'present' if model_exists else 'missing'}")

        if not model_exists:
            continue

        model_url = f"{cycle_url}{model}/"
        model_snapshot = fetch_directory(model_url)
        print(f"  {model_url}")
        print(f"  children: {model_snapshot.links[:20]}")

    if args.extract_point:
        expanded_models: list[str] = []
        for model in requested_models:
            if model == "aifs-ens":
                expanded_models.extend(["aifs-ens-cf", "aifs-ens-pf"])
            else:
                expanded_models.append(model)

        extract_point_value(
            date=args.date,
            cycle=args.cycle,
            lat=args.lat,
            lon=args.lon,
            models=expanded_models,
            step=args.step,
        )


if __name__ == "__main__":
    main()
