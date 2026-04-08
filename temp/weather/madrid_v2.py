import json
import math
import sys
import time
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import pandas as pd
import requests


STATION_ID = "LEMD"
LAT, LON = 40.47, -3.56
TZ_NAME = "Europe/Madrid"
TZ = ZoneInfo(TZ_NAME)

# 继续沿用 madrid.py 已验证可用的 METAR 接口，但将周边站升级为
# 一个可做风向相对分析的“局地站网”。
STATION_META = {
    "LEMD": {
        "name": "Madrid Barajas",
        "lat": 40.47,
        "lon": -3.56,
        "zone": "urban_core",
        "priority": 10,
    },
    "LETO": {
        "name": "Torrejon",
        "lat": 40.49,
        "lon": -3.46,
        "zone": "east_plain",
        "priority": 9,
    },
    "LEGT": {
        "name": "Getafe",
        "lat": 40.30,
        "lon": -3.72,
        "zone": "south_plain",
        "priority": 8,
    },
    "LECU": {
        "name": "Cuatro Vientos",
        "lat": 40.37,
        "lon": -3.78,
        "zone": "west_plain",
        "priority": 8,
    },
    "LEVS": {
        "name": "Villanubla",
        "lat": 41.71,
        "lon": -4.85,
        "zone": "north_plain",
        "priority": 5,
    },
    "LEAB": {
        "name": "Albacete",
        "lat": 38.95,
        "lon": -1.86,
        "zone": "east_plain",
        "priority": 4,
    },
    "LEBZ": {
        "name": "Badajoz",
        "lat": 38.89,
        "lon": -6.82,
        "zone": "west_plain",
        "priority": 3,
    },
    "LEVT": {
        "name": "Vitoria",
        "lat": 42.88,
        "lon": -2.72,
        "zone": "north_plain",
        "priority": 4,
    },
}
NEARBY_STATIONS = [sid for sid in STATION_META if sid != STATION_ID]


def fetch_with_retry(url, params=None, retries=3):
    for i in range(retries):
        try:
            res = requests.get(url, params=params, timeout=20)
            res.raise_for_status()
            return res.json()
        except Exception:
            if i == retries - 1:
                return None
            time.sleep(2 ** i)


def to_local_time(obs_time):
    # Avoid pandas timezone conversion here because some pandas builds can emit
    # noisy internal DST exceptions while still returning a value.
    local_dt = datetime.fromtimestamp(float(obs_time), tz=timezone.utc).astimezone(TZ).replace(tzinfo=None)
    return pd.Timestamp(local_dt)


def to_float(value, default=None):
    try:
        if value in (None, "", "M"):
            return default
        return float(value)
    except (TypeError, ValueError):
        return default


def safe_float(value, default=None):
    if value is None or pd.isna(value):
        return default
    return float(value)


def parse_wind_dir(value):
    try:
        if value in (None, "", "VRB"):
            return None
        return int(value)
    except (TypeError, ValueError):
        return None


def cloud_code(clouds):
    if not clouds:
        return 0
    covers = [layer.get("cover") for layer in clouds if layer.get("cover")]
    if any(code == "OVC" for code in covers):
        return 3
    if any(code == "BKN" for code in covers):
        return 2
    if any(code == "SCT" for code in covers):
        return 1
    return 0


def angular_diff(a, b):
    if a is None or b is None:
        return None
    diff = abs(a - b) % 360
    return min(diff, 360 - diff)


def bearing_degrees(lat1, lon1, lat2, lon2):
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_lon = math.radians(lon2 - lon1)
    y = math.sin(d_lon) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(d_lon)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def haversine_km(lat1, lon1, lat2, lon2):
    radius_km = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = math.sin(d_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lon / 2) ** 2
    return 2 * radius_km * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def select_row_at_or_before(df, target_time):
    subset = df[df["time"] <= target_time]
    if subset.empty:
        return None
    return subset.iloc[-1]


def get_value_n_minutes_ago(df, column, minutes):
    if df.empty:
        return None
    target_time = df.iloc[-1]["time"] - pd.Timedelta(minutes=minutes)
    row = select_row_at_or_before(df, target_time)
    if row is None:
        return None
    return row[column]


def fetch_metar_network():
    query_ids = ",".join(STATION_META.keys())
    url = "https://aviationweather.gov/api/data/metar"
    params = {"ids": query_ids, "format": "json", "hours": 24}
    data = fetch_with_retry(url, params=params)
    if not data:
        return {}, {}, None

    history = {sid: [] for sid in STATION_META}
    latest_obs = {}

    for obs in data:
        sid = obs.get("icaoId")
        if sid not in STATION_META:
            continue

        if sid not in latest_obs:
            latest_obs[sid] = obs

        obs_time = obs.get("obsTime")
        temp_c = to_float(obs.get("temp"))
        if obs_time is None or temp_c is None:
            continue

        local_time = to_local_time(obs_time)
        history[sid].append(
            {
                "time": local_time,
                "temp_c": temp_c,
                "dewpoint_c": to_float(obs.get("dewp")),
                "wind_dir": parse_wind_dir(obs.get("wdir")),
                "wind_spd": to_float(obs.get("wspd"), 0.0),
                "wind_gust": to_float(obs.get("wgst"), 0.0),
                "cloud_code": cloud_code(obs.get("clouds", [])),
                "wx": obs.get("wxString", ""),
            }
        )

    today_start = datetime.now(TZ).replace(hour=0, minute=0, second=0, microsecond=0).replace(tzinfo=None)
    history_frames = {}
    latest_time = None
    history_columns = ["time", "temp_c", "dewpoint_c", "wind_dir", "wind_spd", "wind_gust", "cloud_code", "wx"]
    for sid, records in history.items():
        if records:
            df = pd.DataFrame(records).sort_values("time")
        else:
            df = pd.DataFrame(columns=history_columns)
        if not df.empty:
            df = df[df["time"] >= today_start].reset_index(drop=True)
        history_frames[sid] = df
        if sid == STATION_ID and not df.empty:
            latest_time = df.iloc[-1]["time"]

    return history_frames, latest_obs, latest_time


def fetch_arome_nowcast():
    url = "https://api.open-meteo.com/v1/meteofrance"
    params = {
        "latitude": LAT,
        "longitude": LON,
        "hourly": "temperature_2m,dew_point_2m,wind_speed_10m,wind_direction_10m,shortwave_radiation,cloud_cover",
        "models": "arome_france_hd",
        "timezone": "Europe/Madrid",
        "forecast_days": 2,
    }
    data = fetch_with_retry(url, params=params)
    if not data:
        return pd.DataFrame()

    hourly = data.get("hourly", {})
    return pd.DataFrame(
        {
            "time": pd.to_datetime(hourly.get("time", [])),
            "temperature_2m": hourly.get("temperature_2m", []),
            "dew_point_2m": hourly.get("dew_point_2m", []),
            "wind_speed_10m": hourly.get("wind_speed_10m", []),
            "wind_direction_10m": hourly.get("wind_direction_10m", []),
            "radiation": hourly.get("shortwave_radiation", []),
            "cloud_cover": hourly.get("cloud_cover", []),
        }
    )


def compute_station_state(df):
    latest = df.iloc[-1]
    temp_now = latest["temp_c"]
    dew_now = latest["dewpoint_c"]
    spread_now = temp_now - dew_now if dew_now is not None and not pd.isna(dew_now) else None

    temp_30 = get_value_n_minutes_ago(df, "temp_c", 30)
    temp_60 = get_value_n_minutes_ago(df, "temp_c", 60)
    temp_120 = get_value_n_minutes_ago(df, "temp_c", 120)
    dew_60 = get_value_n_minutes_ago(df, "dewpoint_c", 60)
    spread_60 = None
    if temp_60 is not None and dew_60 is not None and not pd.isna(temp_60) and not pd.isna(dew_60):
        spread_60 = temp_60 - dew_60

    last_30_rate = None
    prev_30_rate = None
    if temp_30 is not None and temp_60 is not None:
        last_30_rate = temp_now - temp_30
        prev_30_rate = temp_30 - temp_60

    morning_df = df[df["time"].dt.hour.between(8, 10)]
    morning_base = morning_df["temp_c"].mean() if not morning_df.empty else df.iloc[0]["temp_c"]

    return {
        "obs_time": latest["time"],
        "temp_now": temp_now,
        "dewpoint_now": dew_now,
        "spread_now": spread_now,
        "temp_change_30m": None if temp_30 is None else temp_now - temp_30,
        "temp_change_60m": None if temp_60 is None else temp_now - temp_60,
        "temp_change_120m": None if temp_120 is None else temp_now - temp_120,
        "warming_rate_1h": None if temp_60 is None else temp_now - temp_60,
        "warming_rate_2h": None if temp_120 is None else (temp_now - temp_120) / 2.0,
        "warming_acceleration": None if last_30_rate is None or prev_30_rate is None else last_30_rate - prev_30_rate,
        "dewpoint_change_60m": None if dew_60 is None or dew_now is None or pd.isna(dew_now) else dew_now - dew_60,
        "spread_change_60m": None if spread_now is None or spread_60 is None else spread_now - spread_60,
        "wind_dir_now": latest["wind_dir"],
        "wind_speed_now": latest["wind_spd"],
        "wind_dir_change_60m": angular_diff(latest["wind_dir"], get_value_n_minutes_ago(df, "wind_dir", 60)),
        "wind_speed_change_60m": None
        if get_value_n_minutes_ago(df, "wind_spd", 60) is None
        else latest["wind_spd"] - get_value_n_minutes_ago(df, "wind_spd", 60),
        "cloud_code_now": latest["cloud_code"],
        "cloud_code_change_60m": None
        if get_value_n_minutes_ago(df, "cloud_code", 60) is None
        else latest["cloud_code"] - get_value_n_minutes_ago(df, "cloud_code", 60),
        "current_max_so_far": float(df["temp_c"].max()),
        "distance_above_morning_base": temp_now - morning_base,
        "wx_now": latest["wx"],
    }


def choose_upwind_stations(madrid_state, latest_obs):
    wind_dir = madrid_state["wind_dir_now"]
    if wind_dir is None:
        return {"primary": [], "secondary": [], "mountain": []}

    inflow_bearing = (wind_dir + 180) % 360
    primary = []
    secondary = []
    mountain = []
    for sid in NEARBY_STATIONS:
        meta = STATION_META[sid]
        if sid not in latest_obs:
            continue
        bearing = bearing_degrees(LAT, LON, meta["lat"], meta["lon"])
        distance_km = haversine_km(LAT, LON, meta["lat"], meta["lon"])
        diff = angular_diff(inflow_bearing, bearing)
        station_info = {
            "station_id": sid,
            "bearing_from_madrid": bearing,
            "distance_km": round(distance_km, 1),
            "angle_from_inflow": diff,
            "zone": meta["zone"],
            "priority": meta["priority"],
        }
        if meta["zone"] in ("mountain_front", "mountain_high", "north_plain"):
            mountain.append(station_info)
        if diff is None:
            continue
        if diff <= 45 and distance_km <= 250:
            primary.append(station_info)
        elif diff <= 80 and distance_km <= 300:
            secondary.append(station_info)

    sort_key = lambda item: (item["angle_from_inflow"], item["distance_km"], -item["priority"])
    primary.sort(key=sort_key)
    secondary.sort(key=sort_key)
    mountain.sort(key=lambda item: (item["distance_km"], -item["priority"]))
    return {
        "primary": primary[:4],
        "secondary": secondary[:4],
        "mountain": mountain[:4],
    }


def build_neighbor_snapshot(sid, history_frames):
    df = history_frames.get(sid, pd.DataFrame())
    if df.empty:
        return None

    latest = df.iloc[-1]
    temp_60 = get_value_n_minutes_ago(df, "temp_c", 60)
    dew_now = latest["dewpoint_c"]
    meta = STATION_META[sid]
    return {
        "station_id": sid,
        "name": meta["name"],
        "zone": meta["zone"],
        "distance_km": round(haversine_km(LAT, LON, meta["lat"], meta["lon"]), 1),
        "bearing_from_madrid": round(bearing_degrees(LAT, LON, meta["lat"], meta["lon"]), 1),
        "temp_now": latest["temp_c"],
        "dewpoint_now": dew_now,
        "spread_now": None if dew_now is None or pd.isna(dew_now) else latest["temp_c"] - dew_now,
        "temp_trend_60m": None if temp_60 is None else latest["temp_c"] - temp_60,
        "wind_dir_now": latest["wind_dir"],
        "wind_spd_now": latest["wind_spd"],
        "cloud_code_now": latest["cloud_code"],
        "wx_now": latest["wx"],
    }


def summarize_station_group(stations, madrid_state):
    if not stations:
        return {
            "station_ids": [],
            "station_count": 0,
            "temp_mean": None,
            "temp_min": None,
            "temp_max": None,
            "temp_delta_mean_vs_madrid": None,
            "dewpoint_mean": None,
            "dewpoint_delta_mean_vs_madrid": None,
            "spread_mean": None,
            "spread_delta_mean_vs_madrid": None,
            "temp_trend_60m_mean": None,
            "temp_trend_60m_min": None,
            "temp_trend_60m_max": None,
            "wind_alignment_mean": None,
            "cloud_code_mean": None,
            "cloud_code_max": None,
            "wx_codes_present": [],
        }

    temps = [item["temp_now"] for item in stations]
    dew_values = [item["dewpoint_now"] for item in stations if item["dewpoint_now"] is not None and not pd.isna(item["dewpoint_now"])]
    spread_values = [item["spread_now"] for item in stations if item["spread_now"] is not None]
    trend_values = [item["temp_trend_60m"] for item in stations if item["temp_trend_60m"] is not None]
    cloud_values = [item["cloud_code_now"] for item in stations if item["cloud_code_now"] is not None]
    alignments = []
    for item in stations:
        diff = angular_diff(item["wind_dir_now"], madrid_state["wind_dir_now"])
        if diff is not None:
            alignments.append(diff)

    wx_codes = sorted({item["wx_now"] for item in stations if item["wx_now"]})
    mean_temp = sum(temps) / len(temps)
    mean_dew = sum(dew_values) / len(dew_values) if dew_values else None
    mean_spread = sum(spread_values) / len(spread_values) if spread_values else None

    return {
        "station_ids": [item["station_id"] for item in stations],
        "station_count": len(stations),
        "temp_mean": mean_temp,
        "temp_min": min(temps),
        "temp_max": max(temps),
        "temp_delta_mean_vs_madrid": mean_temp - madrid_state["temp_now"],
        "dewpoint_mean": mean_dew,
        "dewpoint_delta_mean_vs_madrid": None
        if mean_dew is None or madrid_state["dewpoint_now"] is None or pd.isna(madrid_state["dewpoint_now"])
        else mean_dew - madrid_state["dewpoint_now"],
        "spread_mean": mean_spread,
        "spread_delta_mean_vs_madrid": None if mean_spread is None or madrid_state["spread_now"] is None else mean_spread - madrid_state["spread_now"],
        "temp_trend_60m_mean": None if not trend_values else sum(trend_values) / len(trend_values),
        "temp_trend_60m_min": None if not trend_values else min(trend_values),
        "temp_trend_60m_max": None if not trend_values else max(trend_values),
        "wind_alignment_mean": None if not alignments else sum(alignments) / len(alignments),
        "cloud_code_mean": None if not cloud_values else sum(cloud_values) / len(cloud_values),
        "cloud_code_max": None if not cloud_values else max(cloud_values),
        "wx_codes_present": wx_codes,
    }


def compute_neighbor_states(madrid_state, history_frames, latest_obs):
    groups = choose_upwind_stations(madrid_state, latest_obs)
    primary_stations = [build_neighbor_snapshot(item["station_id"], history_frames) for item in groups["primary"]]
    secondary_stations = [build_neighbor_snapshot(item["station_id"], history_frames) for item in groups["secondary"]]
    mountain_stations = [build_neighbor_snapshot(item["station_id"], history_frames) for item in groups["mountain"]]

    primary_stations = [item for item in primary_stations if item]
    secondary_stations = [item for item in secondary_stations if item]
    mountain_stations = [item for item in mountain_stations if item]

    core_stations = [build_neighbor_snapshot(sid, history_frames) for sid in NEARBY_STATIONS if STATION_META[sid]["zone"] in ("east_plain", "south_plain", "west_plain")]
    core_stations = [item for item in core_stations if item]

    return {
        "selectionMeta": {
            "madrid_wind_dir_now": madrid_state["wind_dir_now"],
            "inflow_bearing": None if madrid_state["wind_dir_now"] is None else (madrid_state["wind_dir_now"] + 180) % 360,
            "primary_candidates": groups["primary"],
            "secondary_candidates": groups["secondary"],
            "mountain_candidates": groups["mountain"],
        },
        "coreNeighborState": summarize_station_group(core_stations, madrid_state),
        "primaryUpwindState": summarize_station_group(primary_stations, madrid_state),
        "secondaryUpwindState": summarize_station_group(secondary_stations, madrid_state),
        "mountainState": summarize_station_group(mountain_stations, madrid_state),
        "primaryUpwindStations": primary_stations,
        "secondaryUpwindStations": secondary_stations,
        "mountainStations": mountain_stations,
    }


def compute_model_state(model_df, now_time):
    if model_df.empty:
        return None

    today_df = model_df[model_df["time"].dt.date == now_time.date()].copy()
    if today_df.empty:
        return None

    current_row = select_row_at_or_before(today_df, now_time)
    if current_row is None:
        current_row = today_df.iloc[0]

    future_df = today_df[today_df["time"] >= current_row["time"]].copy()
    if future_df.empty:
        future_df = today_df.iloc[[-1]].copy()

    def model_value_after(hours, column):
        target = now_time + pd.Timedelta(hours=hours)
        row = select_row_at_or_before(today_df, target)
        if row is None:
            row = today_df.iloc[-1]
        return row[column]

    def safe_delta(current, future):
        if current is None or future is None or pd.isna(current) or pd.isna(future):
            return None
        return float(future - current)

    future_max_idx = future_df["temperature_2m"].idxmax()
    peak_row = future_df.loc[future_max_idx]

    temp_trend_1h = safe_delta(current_row["temperature_2m"], model_value_after(1, "temperature_2m"))
    temp_trend_2h = safe_delta(current_row["temperature_2m"], model_value_after(2, "temperature_2m"))
    cloud_change_1h = safe_delta(current_row["cloud_cover"], model_value_after(1, "cloud_cover"))
    radiation_change_1h = safe_delta(current_row["radiation"], model_value_after(1, "radiation"))
    nearest_model_time = current_row["time"]
    model_data_age_hours = float(abs((now_time - nearest_model_time).total_seconds()) / 3600.0)

    return {
        "model_reference_time": nearest_model_time,
        "model_data_age_hours": model_data_age_hours,
        "model_temp_now": safe_float(current_row["temperature_2m"]),
        "model_dewpoint_now": safe_float(current_row["dew_point_2m"]),
        "model_wind_speed_now": safe_float(current_row["wind_speed_10m"]),
        "model_wind_dir_now": to_float(current_row["wind_direction_10m"]),
        "model_cloud_now": safe_float(current_row["cloud_cover"]),
        "model_radiation_now": safe_float(current_row["radiation"]),
        "model_temp_plus1h": safe_float(model_value_after(1, "temperature_2m")),
        "model_temp_plus2h": safe_float(model_value_after(2, "temperature_2m")),
        "model_temp_plus3h": safe_float(model_value_after(3, "temperature_2m")),
        "model_cloud_plus1h": safe_float(model_value_after(1, "cloud_cover")),
        "model_radiation_plus1h": safe_float(model_value_after(1, "radiation")),
        "model_wind_dir_plus1h": to_float(model_value_after(1, "wind_direction_10m")),
        "model_wind_speed_plus1h": safe_float(model_value_after(1, "wind_speed_10m")),
        "model_temp_trend_1h": temp_trend_1h,
        "model_temp_trend_2h": temp_trend_2h,
        "model_cloud_change_1h": cloud_change_1h,
        "model_radiation_change_1h": radiation_change_1h,
        "model_wind_shift_risk": angular_diff(to_float(current_row["wind_direction_10m"]), to_float(model_value_after(1, "wind_direction_10m"))),
        "model_wind_speed_change_1h": safe_delta(current_row["wind_speed_10m"], model_value_after(1, "wind_speed_10m")),
        "model_peak_time": peak_row["time"],
        "time_to_model_peak": float((peak_row["time"] - now_time).total_seconds() / 3600.0),
        "remaining_model_warming": safe_delta(current_row["temperature_2m"], peak_row["temperature_2m"]),
    }


def compute_model_observation_alignment(madrid_state, model_state):
    if not model_state:
        return None

    def safe_diff(a, b):
        if a is None or b is None or pd.isna(a) or pd.isna(b):
            return None
        return float(a - b)

    dew_obs = madrid_state["dewpoint_now"]
    return {
        "temp_model_minus_obs": safe_diff(model_state["model_temp_now"], madrid_state["temp_now"]),
        "dewpoint_model_minus_obs": safe_diff(model_state["model_dewpoint_now"], dew_obs),
        "wind_dir_model_vs_obs_diff": angular_diff(model_state["model_wind_dir_now"], madrid_state["wind_dir_now"]),
        "wind_speed_model_minus_obs": safe_diff(model_state["model_wind_speed_now"], madrid_state["wind_speed_now"]),
        "cloud_model_minus_obs": safe_diff(model_state["model_cloud_now"], madrid_state["cloud_code_now"] * 33.0),
    }


def build_fact_pack(madrid_state, upwind_state, model_state):
    pack = {
        "stationState": madrid_state,
        "neighborStates": upwind_state,
        "modelState": model_state,
        "modelObservationAlignment": compute_model_observation_alignment(madrid_state, model_state),
    }
    return pack


def build_result():
    history_frames, latest_obs, latest_time = fetch_metar_network()
    madrid_df = history_frames.get(STATION_ID, pd.DataFrame())
    model_df = fetch_arome_nowcast()

    if madrid_df.empty or latest_time is None or model_df.empty:
        return {"error": "Data source failure"}

    madrid_state = compute_station_state(madrid_df)
    upwind_state = compute_neighbor_states(madrid_state, history_frames, latest_obs)
    model_state = compute_model_state(model_df, latest_time)

    return {
        "stationId": STATION_ID,
        "latestTime": madrid_state["obs_time"].isoformat(),
        "facts": build_fact_pack(madrid_state, upwind_state, model_state),
        "stationReadings": [
            {
                "icao": sid,
                "name": STATION_META[sid]["name"],
                "role": STATION_META[sid].get("role", STATION_META[sid]["zone"]),
                "temp": to_float(obs.get("temp")),
                "dewpoint": to_float(obs.get("dewp")),
                "windDir": parse_wind_dir(obs.get("wdir")),
                "windSpd": to_float(obs.get("wspd"), 0.0),
                "wx": obs.get("wxString", ""),
                "cloudCode": cloud_code(obs.get("clouds", [])),
            }
            for sid, obs in latest_obs.items()
        ],
    }


def sanitize_for_json(obj):
    if isinstance(obj, dict):
        return {k: sanitize_for_json(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [sanitize_for_json(v) for v in obj]
    if isinstance(obj, pd.Timestamp):
        return obj.isoformat()
    if hasattr(obj, "item"):
        obj = obj.item()
    if isinstance(obj, float) and math.isnan(obj):
        return None
    return obj


def run_analysis(as_json=False):
    result = sanitize_for_json(build_result())
    if as_json:
        print(json.dumps(result, ensure_ascii=False))
        return

    if "error" in result:
        print("[!] Data source failure")
        return

    facts = result["facts"]
    station = facts["stationState"]
    neighbors = facts["neighborStates"]
    model = facts["modelState"]
    alignment = facts["modelObservationAlignment"]

    def fmt_num(value, spec=".1f", suffix=""):
        if value is None:
            return "N/A"
        return f"{value:{spec}}{suffix}"

    print("=" * 70)
    print("Madrid v2：纯事实升温链路数据")
    print(f"观测时间：{result['latestTime']}")
    print("=" * 70)
    print(f"当前温度：{station['temp_now']:.1f}C")
    print(f"最近1小时升温速率：{station['warming_rate_1h']:.1f}C/h")
    print(f"当前温露差：{station['spread_now']:.1f}C" if station["spread_now"] is not None else "当前温露差：N/A")
    print(f"截至当前已实现最高温：{station['current_max_so_far']:.1f}C")
    print("")
    primary = neighbors["primaryUpwindState"]
    mountain = neighbors["mountainState"]
    print(f"主上风向站组：{', '.join(primary['station_ids']) if primary['station_ids'] else '无'}")
    print(
        f"主上风向相对 Madrid 平均温差：{primary['temp_delta_mean_vs_madrid']:+.1f}C"
        if primary["temp_delta_mean_vs_madrid"] is not None
        else "主上风向相对 Madrid 平均温差：N/A"
    )
    print(f"山地区站组：{', '.join(mountain['station_ids']) if mountain['station_ids'] else '无'}")
    print(f"山区天气码：{', '.join(mountain['wx_codes_present']) if mountain['wx_codes_present'] else '无'}")
    print("")
    print(f"AROME 剩余模式升温空间：{fmt_num(model['remaining_model_warming'], '+.1f', 'C')}")
    print(f"AROME 未来1小时云量变化：{fmt_num(model['model_cloud_change_1h'], '+.0f', '%')}")
    print(f"AROME 数据时效：{fmt_num(model['model_data_age_hours'], '.2f', 'h')}")
    print("")
    print("模式与观测的一致性：")
    if alignment:
        temp_bias = fmt_num(alignment["temp_model_minus_obs"], "+.1f", "C")
        dew_bias = fmt_num(alignment["dewpoint_model_minus_obs"], "+.1f", "C")
        wind_dir_bias = fmt_num(alignment["wind_dir_model_vs_obs_diff"], ".0f")
        wind_speed_bias = fmt_num(alignment["wind_speed_model_minus_obs"], "+.1f")
        if alignment["dewpoint_model_minus_obs"] is not None:
            print(f"温度偏差：{temp_bias}，露点偏差：{dew_bias}")
        else:
            print(f"温度偏差：{temp_bias}")
        print(f"风向差：{wind_dir_bias}，风速差：{wind_speed_bias}")
    else:
        print("一致性：N/A")
    print("=" * 70)
    print("完整事实包：运行 `python temp/weather/madrid_v2.py --json`")


if __name__ == "__main__":
    run_analysis(as_json="--json" in sys.argv)
