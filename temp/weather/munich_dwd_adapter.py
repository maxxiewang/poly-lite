import csv
import io
import re
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from typing import Dict, Optional
from zoneinfo import ZoneInfo

import pandas as pd
import requests


BASE_URL = "https://opendata.dwd.de/climate_environment/CDC/observations_germany/climate/10_minutes"
TZ = ZoneInfo("Europe/Berlin")
USER_AGENT = "poly-lite-dwd-adapter/0.1"
HISTORY_COLUMNS = ["time", "temp_c", "dewpoint_c", "wind_dir", "wind_spd", "wind_gust", "cloud_code", "wx"]

AIR_DATASET = {
    "dir": "air_temperature",
    "now_pattern": r"10minutenwerte_TU_(\d+)_now\.zip",
    "recent_pattern": r"10minutenwerte_TU_(\d+)_akt\.zip",
}

WIND_DATASET = {
    "dir": "wind",
    "now_pattern": r"10minutenwerte_wind_(\d+)_now\.zip",
    "recent_pattern": r"10minutenwerte_wind_(\d+)_akt\.zip",
}

# Curated station set based on the Munich DWD probe. These logical ids can be
# merged into the city logic later without exposing raw DWD station ids
# everywhere in the analysis code.
DWD_MUNICH_STATION_META = {
    "DWD_MUC_CITY": {"dwd_id": "03379", "name": "Munchen-Stadt", "lat": 48.1632, "lon": 11.5429, "zone": "urban_core", "priority": 10},
    "DWD_MUC_AIRPORT": {"dwd_id": "01262", "name": "Munchen-Flughafen", "lat": 48.3477, "lon": 11.8134, "zone": "urban_core", "priority": 10},
    "DWD_HOLZKIRCHEN": {"dwd_id": "02319", "name": "Holzkirchen", "lat": 47.8823, "lon": 11.6961, "zone": "alpine_north_foothill", "priority": 9},
    "DWD_OBERHACHING": {"dwd_id": "07431", "name": "Oberhaching-Laufzorn", "lat": 48.0130, "lon": 11.5524, "zone": "alpine_north_foothill", "priority": 8},
    "DWD_HOHENPEISSENBERG": {"dwd_id": "02290", "name": "Hohenpeissenberg", "lat": 47.8018, "lon": 11.0096, "zone": "alpine_north_foothill", "priority": 9},
    "DWD_ATTENKAM": {"dwd_id": "00217", "name": "Attenkam", "lat": 47.9500, "lon": 11.4833, "zone": "southwest_plain", "priority": 7},
    "DWD_MAISACH": {"dwd_id": "06346", "name": "Maisach-Galgen", "lat": 48.2070, "lon": 11.2035, "zone": "west_plain", "priority": 8},
    "DWD_AUGSBURG": {"dwd_id": "00232", "name": "Augsburg", "lat": 48.4253, "lon": 10.9318, "zone": "west_plain", "priority": 8},
    "DWD_ALTOMUENSTER": {"dwd_id": "00142", "name": "Altomunster-Maisbrunn", "lat": 48.3833, "lon": 11.2500, "zone": "north_plain", "priority": 6},
    "DWD_WEIHENSTEPHAN": {"dwd_id": "05404", "name": "Weihenstephan-Durnast", "lat": 48.4094, "lon": 11.7289, "zone": "north_plain", "priority": 7},
    "DWD_EBERSBERG": {"dwd_id": "01103", "name": "Ebersberg-Halbing", "lat": 48.1194, "lon": 11.9981, "zone": "east_plain", "priority": 6},
    "DWD_WIELENBACH": {"dwd_id": "05538", "name": "Wielenbach", "lat": 47.8745, "lon": 11.1573, "zone": "southwest_plain", "priority": 6},
}


def fetch_text(session: requests.Session, url: str) -> str:
    response = session.get(url, timeout=30)
    response.raise_for_status()
    return response.text


def fetch_bytes(session: requests.Session, url: str) -> bytes:
    response = session.get(url, timeout=30)
    response.raise_for_status()
    return response.content


def parse_directory_index(html: str, pattern: str) -> Dict[str, Dict[str, str]]:
    regex = re.compile(r'<a href="([^"]+)">[^<]+</a>\s+(\d{2}-[A-Za-z]{3}-\d{4}\s+\d{2}:\d{2}:\d{2})')
    id_pattern = re.compile(pattern)
    entries = {}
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


def utc_series_to_local_naive(series: pd.Series) -> pd.Series:
    # Avoid pandas timezone conversion here because some pandas builds can emit
    # internal DST exceptions while converting ZoneInfo-backed timestamps.
    converted = [ts.to_pydatetime().astimezone(TZ).replace(tzinfo=None) for ts in series]
    return pd.Series(pd.to_datetime(converted), index=series.index)


def decode_zip_text(blob: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(blob)) as zf:
        for name in zf.namelist():
            if name.endswith(".txt"):
                return zf.read(name).decode("latin-1")
    raise ValueError("no text payload in zip")


def parse_data_rows(blob: bytes) -> pd.DataFrame:
    text = decode_zip_text(blob)
    reader = csv.DictReader([line for line in text.splitlines() if line.strip()], delimiter=";")
    rows = []
    for row in reader:
        cleaned = {key.strip(): (value.strip() if value is not None else None) for key, value in row.items() if key is not None}
        rows.append(cleaned)
    if not rows:
        return pd.DataFrame()

    df = pd.DataFrame(rows)
    df["MESS_DATUM"] = pd.to_datetime(df["MESS_DATUM"].str.strip(), format="%Y%m%d%H%M", utc=True)
    for column in df.columns:
        if column in {"STATIONS_ID", "MESS_DATUM", "QN", "eor"}:
            continue
        df[column] = pd.to_numeric(df[column].replace({"-999": None, "-999.0": None, "": None}), errors="coerce")
    return df


def load_directory_indexes(session: requests.Session) -> Dict[str, Dict[str, Dict[str, str]]]:
    air_now = parse_directory_index(fetch_text(session, f"{BASE_URL}/{AIR_DATASET['dir']}/now/"), AIR_DATASET["now_pattern"])
    air_recent = parse_directory_index(fetch_text(session, f"{BASE_URL}/{AIR_DATASET['dir']}/recent/"), AIR_DATASET["recent_pattern"])
    wind_now = parse_directory_index(fetch_text(session, f"{BASE_URL}/{WIND_DATASET['dir']}/now/"), WIND_DATASET["now_pattern"])
    wind_recent = parse_directory_index(fetch_text(session, f"{BASE_URL}/{WIND_DATASET['dir']}/recent/"), WIND_DATASET["recent_pattern"])
    return {
        "air_now": air_now,
        "air_recent": air_recent,
        "wind_now": wind_now,
        "wind_recent": wind_recent,
    }


def fetch_station_bundle(session: requests.Session, dwd_id: str, indexes: Dict[str, Dict[str, Dict[str, str]]]) -> Dict[str, object]:
    result = {
        "air_df": pd.DataFrame(),
        "wind_df": pd.DataFrame(),
        "air_now_modified": None,
        "wind_now_modified": None,
        "air_recent_modified": None,
        "wind_recent_modified": None,
    }

    air_now_entry = indexes["air_now"].get(dwd_id)
    if air_now_entry:
        result["air_now_modified"] = parse_dwd_timestamp(air_now_entry["modified"])
        url = f"{BASE_URL}/{AIR_DATASET['dir']}/now/{air_now_entry['filename']}"
        result["air_df"] = parse_data_rows(fetch_bytes(session, url))

    air_recent_entry = indexes["air_recent"].get(dwd_id)
    if air_recent_entry:
        result["air_recent_modified"] = parse_dwd_timestamp(air_recent_entry["modified"])

    wind_now_entry = indexes["wind_now"].get(dwd_id)
    if wind_now_entry:
        result["wind_now_modified"] = parse_dwd_timestamp(wind_now_entry["modified"])
        url = f"{BASE_URL}/{WIND_DATASET['dir']}/now/{wind_now_entry['filename']}"
        result["wind_df"] = parse_data_rows(fetch_bytes(session, url))

    wind_recent_entry = indexes["wind_recent"].get(dwd_id)
    if wind_recent_entry:
        result["wind_recent_modified"] = parse_dwd_timestamp(wind_recent_entry["modified"])

    return result


def normalize_station_timeseries(bundle: Dict[str, object]) -> pd.DataFrame:
    air_df = bundle["air_df"]
    wind_df = bundle["wind_df"]
    if air_df.empty and wind_df.empty:
        return pd.DataFrame(columns=HISTORY_COLUMNS)

    if air_df.empty:
        merged = wind_df.copy()
    elif wind_df.empty:
        merged = air_df.copy()
    else:
        merged = pd.merge(air_df, wind_df, on=["STATIONS_ID", "MESS_DATUM"], how="outer", suffixes=("", "_wind"))

    merged = merged.sort_values("MESS_DATUM").reset_index(drop=True)
    merged["time"] = utc_series_to_local_naive(merged["MESS_DATUM"])
    merged["temp_c"] = merged.get("TT_10")
    merged["dewpoint_c"] = merged.get("TD_10")
    merged["wind_dir"] = merged.get("DD_10")
    merged["wind_spd"] = merged.get("FF_10")
    merged["wind_gust"] = None
    merged["cloud_code"] = 0
    merged["wx"] = ""
    return merged[HISTORY_COLUMNS].copy()


def build_latest_obs(df: pd.DataFrame) -> Optional[Dict[str, object]]:
    if df.empty:
        return None
    latest = df.iloc[-1]
    obs_time = latest["time"].replace(tzinfo=TZ).astimezone(timezone.utc).timestamp()
    return {
        "source": "dwd",
        "obsTime": obs_time,
        "temp": None if pd.isna(latest["temp_c"]) else float(latest["temp_c"]),
        "dewp": None if pd.isna(latest["dewpoint_c"]) else float(latest["dewpoint_c"]),
        "wdir": None if pd.isna(latest["wind_dir"]) else int(latest["wind_dir"]),
        "wspd": None if pd.isna(latest["wind_spd"]) else float(latest["wind_spd"]),
        "wgst": None,
        "wxString": "",
        "clouds": [],
    }


def build_station_diagnostics(logical_id: str, bundle: Dict[str, object], df: pd.DataFrame) -> Dict[str, object]:
    latest_temp_time = None if bundle["air_df"].empty else bundle["air_df"]["MESS_DATUM"].iloc[-1].to_pydatetime()
    latest_wind_time = None if bundle["wind_df"].empty else bundle["wind_df"]["MESS_DATUM"].iloc[-1].to_pydatetime()
    temp_fields = []
    wind_fields = []
    if not bundle["air_df"].empty:
        latest_air = bundle["air_df"].iloc[-1]
        temp_fields = [field for field in ("TT_10", "TD_10", "RF_10", "PP_10") if field in latest_air and not pd.isna(latest_air[field])]
    if not bundle["wind_df"].empty:
        latest_wind = bundle["wind_df"].iloc[-1]
        wind_fields = [field for field in ("FF_10", "DD_10") if field in latest_wind and not pd.isna(latest_wind[field])]
    return {
        "logical_id": logical_id,
        "air_now_available": not bundle["air_df"].empty,
        "wind_now_available": not bundle["wind_df"].empty,
        "latest_temp_time_local": None if latest_temp_time is None else latest_temp_time.astimezone(TZ).isoformat(),
        "latest_wind_time_local": None if latest_wind_time is None else latest_wind_time.astimezone(TZ).isoformat(),
        "air_publish_time_local": None if bundle["air_now_modified"] is None else bundle["air_now_modified"].astimezone(TZ).isoformat(),
        "wind_publish_time_local": None if bundle["wind_now_modified"] is None else bundle["wind_now_modified"].astimezone(TZ).isoformat(),
        "available_temp_fields": temp_fields,
        "available_wind_fields": wind_fields,
        "history_points": len(df),
    }


def fetch_munich_dwd_network(max_workers: int = 8) -> Dict[str, object]:
    session = requests.Session()
    session.headers.update({"User-Agent": USER_AGENT})
    indexes = load_directory_indexes(session)

    bundles = {}
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        futures = {
            executor.submit(fetch_station_bundle, session, meta["dwd_id"], indexes): logical_id
            for logical_id, meta in DWD_MUNICH_STATION_META.items()
        }
        for future in as_completed(futures):
            bundles[futures[future]] = future.result()

    today_start = datetime.now(TZ).replace(hour=0, minute=0, second=0, microsecond=0).replace(tzinfo=None)
    history_frames = {}
    latest_obs = {}
    diagnostics = {}
    latest_time = None

    for logical_id, meta in DWD_MUNICH_STATION_META.items():
        df = normalize_station_timeseries(bundles[logical_id])
        if not df.empty:
            df = df[df["time"] >= today_start].reset_index(drop=True)
        history_frames[logical_id] = df
        latest_obs_entry = build_latest_obs(df)
        if latest_obs_entry:
            latest_obs[logical_id] = latest_obs_entry
        diagnostics[logical_id] = build_station_diagnostics(logical_id, bundles[logical_id], df)
        if not df.empty:
            station_latest = df.iloc[-1]["time"]
            if latest_time is None or station_latest > latest_time:
                latest_time = station_latest

    return {
        "station_meta": DWD_MUNICH_STATION_META,
        "history_frames": history_frames,
        "latest_obs": latest_obs,
        "latest_time": latest_time,
        "diagnostics": diagnostics,
    }
