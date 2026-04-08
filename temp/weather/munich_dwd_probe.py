import argparse
import csv
import io
import json
import math
import re
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

import requests


BASE_URL = "https://opendata.dwd.de/climate_environment/CDC/observations_germany/climate/10_minutes"
MUNICH_LAT = 48.1372
MUNICH_LON = 11.5761
TZ = ZoneInfo("Europe/Berlin")
USER_AGENT = "poly-lite-dwd-probe/0.1"

AIR_DATASET = {
    "name": "air_temperature",
    "meta_dir": "air_temperature/meta_data/",
    "now_dir": "air_temperature/now/",
    "recent_dir": "air_temperature/recent/",
    "meta_pattern": r"Meta_Daten_zehn_min_tu_(\d+)\.zip",
    "now_pattern": r"10minutenwerte_TU_(\d+)_now\.zip",
    "recent_pattern": r"10minutenwerte_TU_(\d+)_akt\.zip",
    "geo_prefix": "Metadaten_Geographie_",
}

WIND_DATASET = {
    "name": "wind",
    "meta_dir": "wind/meta_data/",
    "now_dir": "wind/now/",
    "recent_dir": "wind/recent/",
    "meta_pattern": r"Meta_Daten_zehn_min_ff_(\d+)\.zip",
    "now_pattern": r"10minutenwerte_wind_(\d+)_now\.zip",
    "recent_pattern": r"10minutenwerte_wind_(\d+)_akt\.zip",
}


@dataclass
class StationMeta:
    station_id: str
    name: str
    lat: float
    lon: float
    elevation_m: Optional[float]
    from_date: Optional[str]
    to_date: Optional[str]
    distance_km: float


def fetch_text(session: requests.Session, url: str) -> str:
    response = session.get(url, timeout=30)
    response.raise_for_status()
    return response.text


def fetch_bytes(session: requests.Session, url: str) -> bytes:
    response = session.get(url, timeout=30)
    response.raise_for_status()
    return response.content


def parse_directory_index(html: str, pattern: str) -> Dict[str, Dict[str, str]]:
    entries = {}
    regex = re.compile(r'<a href="([^"]+)">[^<]+</a>\s+(\d{2}-[A-Za-z]{3}-\d{4}\s+\d{2}:\d{2}:\d{2})')
    id_pattern = re.compile(pattern)
    for filename, modified in regex.findall(html):
        match = id_pattern.search(filename)
        if not match:
            continue
        entries[match.group(1).zfill(5)] = {"filename": filename, "modified": modified}
    return entries


def parse_dwd_timestamp(value: str) -> datetime:
    return datetime.strptime(value, "%d-%b-%Y %H:%M:%S").replace(tzinfo=timezone.utc)


def parse_obs_timestamp(value: str) -> datetime:
    return datetime.strptime(value.strip(), "%Y%m%d%H%M").replace(tzinfo=timezone.utc)


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    radius_km = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = math.sin(d_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lon / 2) ** 2
    return 2 * radius_km * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def decode_zip_text(blob: bytes, preferred_prefix: Optional[str] = None) -> Tuple[str, str]:
    with zipfile.ZipFile(io.BytesIO(blob)) as zf:
        names = zf.namelist()
        if preferred_prefix:
            for name in names:
                if name.startswith(preferred_prefix) and name.endswith(".txt"):
                    return name, zf.read(name).decode("latin-1")
        for name in names:
            if name.endswith(".txt"):
                return name, zf.read(name).decode("latin-1")
    raise ValueError("no text payload in zip")


def parse_geo_metadata(blob: bytes) -> StationMeta:
    _, text = decode_zip_text(blob, AIR_DATASET["geo_prefix"])
    rows = [line.strip() for line in text.splitlines() if line.strip() and "generiert:" not in line]
    reader = csv.DictReader(rows, delimiter=";")
    records = list(reader)
    if not records:
        raise ValueError("metadata file contains no station rows")
    record = records[-1]
    station_id = record["Stations_id"].strip().zfill(5)
    elevation = record["Stationshoehe"].strip()
    lat = float(record["Geogr.Breite"].strip())
    lon = float(record["Geogr.Laenge"].strip())
    name = record["Stationsname"].strip()
    distance_km = haversine_km(MUNICH_LAT, MUNICH_LON, lat, lon)
    return StationMeta(
        station_id=station_id,
        name=name,
        lat=lat,
        lon=lon,
        elevation_m=float(elevation) if elevation else None,
        from_date=record["von_datum"].strip() or None,
        to_date=record["bis_datum"].strip() or None,
        distance_km=distance_km,
    )


def parse_data_zip(blob: bytes) -> Dict[str, object]:
    filename, text = decode_zip_text(blob)
    rows = [line for line in text.splitlines() if line.strip()]
    reader = csv.DictReader(rows, delimiter=";")
    cleaned_rows = []
    for row in reader:
        cleaned = {key.strip(): (value.strip() if value is not None else None) for key, value in row.items() if key is not None}
        cleaned_rows.append(cleaned)
    if not cleaned_rows:
        raise ValueError(f"{filename} contains no rows")
    last = cleaned_rows[-1]
    fields = [key for key in last.keys() if key and key not in {"STATIONS_ID", "MESS_DATUM", "QN", "eor"}]
    field_values = {}
    for field in fields:
        value = last.get(field)
        field_values[field] = None if value in {"-999", "-999.0", ""} else value
    available_fields = sorted([field for field, value in field_values.items() if value is not None])
    return {
        "filename": filename,
        "latest_obs_time_utc": parse_obs_timestamp(last["MESS_DATUM"]),
        "quality_level": int(last["QN"]) if last.get("QN") else None,
        "available_fields": available_fields,
        "field_values": field_values,
        "row_count": len(cleaned_rows),
    }


def iso_local(dt: Optional[datetime]) -> Optional[str]:
    if dt is None:
        return None
    return dt.astimezone(TZ).isoformat()


def probe_station(
    session: requests.Session,
    station: StationMeta,
    air_now_index: Dict[str, Dict[str, str]],
    air_recent_index: Dict[str, Dict[str, str]],
    wind_now_index: Dict[str, Dict[str, str]],
    wind_recent_index: Dict[str, Dict[str, str]],
) -> Dict[str, object]:
    result = {
        "station_id": station.station_id,
        "name": station.name,
        "lat": station.lat,
        "lon": station.lon,
        "distance_km": round(station.distance_km, 1),
        "elevation_m": station.elevation_m,
        "temperature": {"has_now_file": False, "has_recent_file": False},
        "wind": {"has_now_file": False, "has_recent_file": False},
    }

    air_now_entry = air_now_index.get(station.station_id)
    air_recent_entry = air_recent_index.get(station.station_id)
    wind_now_entry = wind_now_index.get(station.station_id)
    wind_recent_entry = wind_recent_index.get(station.station_id)

    if air_now_entry:
        result["temperature"]["has_now_file"] = True
        result["temperature"]["now_file_modified_utc"] = parse_dwd_timestamp(air_now_entry["modified"])
        url = f"{BASE_URL}/{AIR_DATASET['now_dir']}{air_now_entry['filename']}"
        try:
            parsed = parse_data_zip(fetch_bytes(session, url))
            result["temperature"].update(parsed)
        except Exception as exc:
            result["temperature"]["error"] = str(exc)

    if air_recent_entry:
        result["temperature"]["has_recent_file"] = True
        result["temperature"]["recent_file_modified_utc"] = parse_dwd_timestamp(air_recent_entry["modified"])

    if wind_now_entry:
        result["wind"]["has_now_file"] = True
        result["wind"]["now_file_modified_utc"] = parse_dwd_timestamp(wind_now_entry["modified"])
        url = f"{BASE_URL}/{WIND_DATASET['now_dir']}{wind_now_entry['filename']}"
        try:
            parsed = parse_data_zip(fetch_bytes(session, url))
            result["wind"].update(parsed)
        except Exception as exc:
            result["wind"]["error"] = str(exc)

    if wind_recent_entry:
        result["wind"]["has_recent_file"] = True
        result["wind"]["recent_file_modified_utc"] = parse_dwd_timestamp(wind_recent_entry["modified"])

    now_utc = datetime.now(timezone.utc)
    for section_name in ("temperature", "wind"):
        latest_obs = result[section_name].get("latest_obs_time_utc")
        modified = result[section_name].get("now_file_modified_utc")
        result[section_name]["latest_obs_time_local"] = iso_local(latest_obs)
        result[section_name]["now_file_modified_local"] = iso_local(modified)
        result[section_name]["recent_file_modified_local"] = iso_local(result[section_name].get("recent_file_modified_utc"))
        result[section_name]["obs_age_minutes"] = None if latest_obs is None else round((now_utc - latest_obs).total_seconds() / 60.0, 1)
        result[section_name]["publish_lag_minutes"] = None if latest_obs is None or modified is None else round((modified - latest_obs).total_seconds() / 60.0, 1)
    return result


def load_candidate_stations(session: requests.Session, radius_km: float, max_workers: int) -> List[StationMeta]:
    meta_html = fetch_text(session, f"{BASE_URL}/{AIR_DATASET['meta_dir']}")
    meta_index = parse_directory_index(meta_html, AIR_DATASET["meta_pattern"])

    def fetch_one(station_id: str, filename: str) -> Optional[StationMeta]:
        url = f"{BASE_URL}/{AIR_DATASET['meta_dir']}{filename}"
        try:
            station = parse_geo_metadata(fetch_bytes(session, url))
        except Exception:
            return None
        if station.distance_km <= radius_km:
            return station
        return None

    stations = []
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        futures = [executor.submit(fetch_one, station_id, entry["filename"]) for station_id, entry in meta_index.items()]
        for future in as_completed(futures):
            station = future.result()
            if station is not None:
                stations.append(station)

    stations.sort(key=lambda item: item.distance_km)
    return stations


def build_probe(radius_km: float, limit: Optional[int], max_workers: int) -> Dict[str, object]:
    session = requests.Session()
    session.headers.update({"User-Agent": USER_AGENT})

    air_now_index = parse_directory_index(fetch_text(session, f"{BASE_URL}/{AIR_DATASET['now_dir']}"), AIR_DATASET["now_pattern"])
    air_recent_index = parse_directory_index(fetch_text(session, f"{BASE_URL}/{AIR_DATASET['recent_dir']}"), AIR_DATASET["recent_pattern"])
    wind_now_index = parse_directory_index(fetch_text(session, f"{BASE_URL}/{WIND_DATASET['now_dir']}"), WIND_DATASET["now_pattern"])
    wind_recent_index = parse_directory_index(fetch_text(session, f"{BASE_URL}/{WIND_DATASET['recent_dir']}"), WIND_DATASET["recent_pattern"])

    stations = load_candidate_stations(session, radius_km=radius_km, max_workers=max_workers)
    if limit is not None:
        stations = stations[:limit]

    probed = []
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        futures = [
            executor.submit(
                probe_station,
                session,
                station,
                air_now_index,
                air_recent_index,
                wind_now_index,
                wind_recent_index,
            )
            for station in stations
        ]
        for future in as_completed(futures):
            probed.append(future.result())

    probed.sort(key=lambda item: item["distance_km"])
    stations_with_temp_now = sum(1 for item in probed if item["temperature"]["has_now_file"])
    stations_with_wind_now = sum(1 for item in probed if item["wind"]["has_now_file"])
    stations_with_full_now = sum(1 for item in probed if item["temperature"]["has_now_file"] and item["wind"]["has_now_file"])

    return {
        "probe_time_utc": datetime.now(timezone.utc).isoformat(),
        "probe_time_local": datetime.now(timezone.utc).astimezone(TZ).isoformat(),
        "center": {"name": "Munich", "lat": MUNICH_LAT, "lon": MUNICH_LON},
        "radius_km": radius_km,
        "candidate_station_count": len(probed),
        "stations_with_temp_now": stations_with_temp_now,
        "stations_with_wind_now": stations_with_wind_now,
        "stations_with_full_now": stations_with_full_now,
        "stations": sanitize_for_json(probed),
    }


def sanitize_for_json(obj):
    if isinstance(obj, dict):
        return {key: sanitize_for_json(value) for key, value in obj.items()}
    if isinstance(obj, list):
        return [sanitize_for_json(value) for value in obj]
    if isinstance(obj, datetime):
        return obj.isoformat()
    return obj


def print_human_report(result: Dict[str, object]) -> None:
    print("=" * 76)
    print("Munich DWD Probe")
    print(f"Probe time (local): {result['probe_time_local']}")
    print(f"Radius: {result['radius_km']} km")
    print(
        "Stations: "
        f"{result['candidate_station_count']} candidates | "
        f"temp now={result['stations_with_temp_now']} | "
        f"wind now={result['stations_with_wind_now']} | "
        f"full now={result['stations_with_full_now']}"
    )
    print("=" * 76)
    for station in result["stations"]:
        temp = station["temperature"]
        wind = station["wind"]
        temp_fields = ",".join(temp.get("available_fields", [])) if temp.get("available_fields") else "-"
        wind_fields = ",".join(wind.get("available_fields", [])) if wind.get("available_fields") else "-"
        print(f"{station['station_id']} {station['name']} ({station['distance_km']} km)")
        print(
            "  temp: "
            f"now={temp['has_now_file']} obs={temp.get('latest_obs_time_local', 'N/A')} "
            f"age={temp.get('obs_age_minutes', 'N/A')}m publish_lag={temp.get('publish_lag_minutes', 'N/A')}m "
            f"fields={temp_fields}"
        )
        print(
            "  wind: "
            f"now={wind['has_now_file']} obs={wind.get('latest_obs_time_local', 'N/A')} "
            f"age={wind.get('obs_age_minutes', 'N/A')}m publish_lag={wind.get('publish_lag_minutes', 'N/A')}m "
            f"fields={wind_fields}"
        )


def main():
    parser = argparse.ArgumentParser(description="Probe DWD 10-minute stations around Munich.")
    parser.add_argument("--radius-km", type=float, default=150.0)
    parser.add_argument("--limit", type=int, default=20)
    parser.add_argument("--max-workers", type=int, default=12)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    result = build_probe(radius_km=args.radius_km, limit=args.limit, max_workers=args.max_workers)
    if args.json:
        print(json.dumps(result, ensure_ascii=False))
        return
    print_human_report(result)


if __name__ == "__main__":
    main()
