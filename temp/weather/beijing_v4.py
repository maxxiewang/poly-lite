import json
import math
import sys
import time
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import pandas as pd
import requests


CITY_KEY = "beijing"
CITY_NAME = "Beijing"
STATION_ID = "ZBAA"
ANCHOR_STATION_NAME = "Beijing Capital International Airport"
LAT, LON = 40.08, 116.58
TZ_NAME = "Asia/Shanghai"
TZ = ZoneInfo(TZ_NAME)
MODEL_ENDPOINT = "https://api.open-meteo.com/v1/forecast"

STATION_META = {
    "ZBAA": {"name": "Beijing Capital", "lat": 40.08, "lon": 116.58, "zone": "urban_core", "priority": 10},
    "ZBAD": {"name": "Beijing Daxing", "lat": 39.51, "lon": 116.41, "zone": "south_plain", "priority": 9},
    "ZBTJ": {"name": "Tianjin", "lat": 39.12, "lon": 117.35, "zone": "east_plain", "priority": 8},
    "ZBSJ": {"name": "Shijiazhuang", "lat": 38.28, "lon": 114.70, "zone": "south_plain", "priority": 8},
    "ZBTK": {"name": "Zhangjiakou", "lat": 40.74, "lon": 114.93, "zone": "northwest_mountain", "priority": 9},
    "ZBHH": {"name": "Hohhot", "lat": 40.85, "lon": 111.82, "zone": "north_mountain", "priority": 4},
}
NEARBY_STATIONS = [sid for sid in STATION_META if sid != STATION_ID]
CORE_ZONES = ("south_plain", "east_plain", "urban_ring")
MOUNTAIN_ZONES = ("northwest_mountain", "north_mountain")
PRIMARY_ANGLE_LIMIT = 45.0
SECONDARY_ANGLE_LIMIT = 80.0
PRIMARY_RADIUS_KM = 250.0
SECONDARY_RADIUS_KM = 350.0
DEGRADE_HOUR = 15.5
STOP_HOUR = 17.0

HISTORY_COLUMNS = ["time", "temp_c", "dewpoint_c", "wind_dir", "wind_spd", "wind_gust", "cloud_code", "wx"]


def fetch_with_retry(url, params=None, retries=3):
    headers = {"User-Agent": "poly-lite-weather/0.1"}
    for i in range(retries):
        try:
            res = requests.get(url, params=params, headers=headers, timeout=20)
            res.raise_for_status()
            return res.json()
        except Exception:
            if i == retries - 1:
                return None
            time.sleep(2 ** i)


def to_local_time(obs_time):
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
    if a is None or b is None or pd.isna(a) or pd.isna(b):
        return None
    diff = abs(float(a) - float(b)) % 360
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


def build_recent_trend_series(df, hours=4, step_minutes=30):
    if df.empty:
        return []

    end_time = df.iloc[-1]["time"]
    start_time = end_time - pd.Timedelta(hours=hours)
    timeline = []
    cursor = start_time
    while cursor <= end_time:
        row = select_row_at_or_before(df, cursor)
        if row is not None:
            timeline.append(
                {
                    "time": row["time"],
                    "temp_c": row["temp_c"],
                    "dewpoint_c": row["dewpoint_c"],
                    "wind_dir": row["wind_dir"],
                    "wind_spd": row["wind_spd"],
                    "cloud_code": row["cloud_code"],
                }
            )
        cursor += pd.Timedelta(minutes=step_minutes)
    return timeline


def compute_analysis_context(latest_time, model_state):
    hour_decimal = latest_time.hour + latest_time.minute / 60.0
    if hour_decimal >= STOP_HOUR:
        window_status = "expired"
        mode = "late_day"
        note = "当前已接近或进入北京白天升温链路的尾声，白天链路模型应明显降权。"
    elif hour_decimal >= DEGRADE_HOUR:
        window_status = "degraded"
        mode = "late_day"
        note = "当前处于北京升温链路尾段，仍可参考，但应更关注是否接近见顶。"
    elif hour_decimal >= 8.0:
        window_status = "optimal"
        mode = "daytime_heating"
        note = "当前处于北京白天升温链路的主要分析窗口。"
    else:
        window_status = "pre_window"
        mode = "early_day"
        note = "当前尚偏早，链路判断要注意日间加热尚未完全展开。"

    return {
        "local_time": latest_time,
        "window_status": window_status,
        "analysis_mode": mode,
        "degrade_after_hour": DEGRADE_HOUR,
        "stop_after_hour": STOP_HOUR,
        "hours_to_model_peak": None if not model_state else model_state["time_to_model_peak"],
        "note": note,
        "anchor_station": STATION_ID,
    }


def build_settlement_context(city_state, analysis_context):
    current_temp = city_state["temp_now"]
    current_high = city_state["current_max_so_far"]
    oracle_temp_now = int(math.floor(current_temp + 0.5))
    current_high_rounded = int(math.floor(current_high + 0.5))
    next_whole_degree_target = current_high_rounded + 1
    distance_to_next_whole_degree = next_whole_degree_target - current_temp

    if current_high_rounded % 2 == 0:
        current_bracket = [current_high_rounded, current_high_rounded + 1]
    else:
        current_bracket = [current_high_rounded - 1, current_high_rounded]

    if next_whole_degree_target % 2 == 0:
        next_bracket_if_breaks = [next_whole_degree_target, next_whole_degree_target + 1]
    else:
        next_bracket_if_breaks = [next_whole_degree_target - 1, next_whole_degree_target]

    return {
        "market_anchor_station": STATION_ID,
        "market_anchor_name": ANCHOR_STATION_NAME,
        "oracle_rounding_rule": "half_up_to_whole_celsius",
        "anchor_temp_now_rounded": oracle_temp_now,
        "current_high_c": current_high,
        "current_high_c_rounded": current_high_rounded,
        "current_bracket": current_bracket,
        "next_whole_degree_target": next_whole_degree_target,
        "distance_to_next_whole_degree": distance_to_next_whole_degree,
        "next_bracket_if_breaks": next_bracket_if_breaks,
        "settlement_risk_window": analysis_context["window_status"],
    }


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

        history[sid].append(
            {
                "time": to_local_time(obs_time),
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

    for sid, records in history.items():
        if records:
            df = pd.DataFrame(records).sort_values("time")
            df = df[df["time"] >= today_start].reset_index(drop=True)
        else:
            df = pd.DataFrame(columns=HISTORY_COLUMNS)
        history_frames[sid] = df
        if sid == STATION_ID and not df.empty:
            latest_time = df.iloc[-1]["time"]

    return history_frames, latest_obs, latest_time


def fetch_model_nowcast():
    params = {
        "latitude": LAT,
        "longitude": LON,
        "hourly": "temperature_2m,dew_point_2m,wind_speed_10m,wind_direction_10m,shortwave_radiation,cloud_cover",
        "timezone": TZ_NAME,
        "forecast_days": 2,
    }
    data = fetch_with_retry(MODEL_ENDPOINT, params=params)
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


def choose_upwind_stations(city_state, latest_obs):
    wind_dir = city_state["wind_dir_now"]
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
            "bearing_from_city": bearing,
            "distance_km": round(distance_km, 1),
            "angle_from_inflow": diff,
            "zone": meta["zone"],
            "priority": meta["priority"],
        }
        if meta["zone"] in MOUNTAIN_ZONES:
            mountain.append(station_info)
        if diff is None:
            continue
        if diff <= PRIMARY_ANGLE_LIMIT and distance_km <= PRIMARY_RADIUS_KM:
            primary.append(station_info)
        elif diff <= SECONDARY_ANGLE_LIMIT and distance_km <= SECONDARY_RADIUS_KM:
            secondary.append(station_info)

    sort_key = lambda item: (item["angle_from_inflow"], item["distance_km"], -item["priority"])
    primary.sort(key=sort_key)
    secondary.sort(key=sort_key)
    mountain.sort(key=lambda item: (item["distance_km"], -item["priority"]))
    return {"primary": primary[:4], "secondary": secondary[:4], "mountain": mountain[:4]}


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
        "bearing_from_city": round(bearing_degrees(LAT, LON, meta["lat"], meta["lon"]), 1),
        "temp_now": latest["temp_c"],
        "dewpoint_now": dew_now,
        "spread_now": None if dew_now is None or pd.isna(dew_now) else latest["temp_c"] - dew_now,
        "temp_trend_60m": None if temp_60 is None else latest["temp_c"] - temp_60,
        "wind_dir_now": latest["wind_dir"],
        "wind_spd_now": latest["wind_spd"],
        "cloud_code_now": latest["cloud_code"],
        "wx_now": latest["wx"],
    }


def summarize_station_group(stations, city_state):
    if not stations:
        return {
            "station_ids": [],
            "station_count": 0,
            "temp_mean": None,
            "temp_min": None,
            "temp_max": None,
            "temp_delta_mean_vs_city": None,
            "dewpoint_mean": None,
            "dewpoint_delta_mean_vs_city": None,
            "spread_mean": None,
            "spread_delta_mean_vs_city": None,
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
        diff = angular_diff(item["wind_dir_now"], city_state["wind_dir_now"])
        if diff is not None:
            alignments.append(diff)

    mean_temp = sum(temps) / len(temps)
    mean_dew = sum(dew_values) / len(dew_values) if dew_values else None
    mean_spread = sum(spread_values) / len(spread_values) if spread_values else None
    return {
        "station_ids": [item["station_id"] for item in stations],
        "station_count": len(stations),
        "temp_mean": mean_temp,
        "temp_min": min(temps),
        "temp_max": max(temps),
        "temp_delta_mean_vs_city": mean_temp - city_state["temp_now"],
        "dewpoint_mean": mean_dew,
        "dewpoint_delta_mean_vs_city": None
        if mean_dew is None or city_state["dewpoint_now"] is None or pd.isna(city_state["dewpoint_now"])
        else mean_dew - city_state["dewpoint_now"],
        "spread_mean": mean_spread,
        "spread_delta_mean_vs_city": None if mean_spread is None or city_state["spread_now"] is None else mean_spread - city_state["spread_now"],
        "temp_trend_60m_mean": None if not trend_values else sum(trend_values) / len(trend_values),
        "temp_trend_60m_min": None if not trend_values else min(trend_values),
        "temp_trend_60m_max": None if not trend_values else max(trend_values),
        "wind_alignment_mean": None if not alignments else sum(alignments) / len(alignments),
        "cloud_code_mean": None if not cloud_values else sum(cloud_values) / len(cloud_values),
        "cloud_code_max": None if not cloud_values else max(cloud_values),
        "wx_codes_present": sorted({item["wx_now"] for item in stations if item["wx_now"]}),
    }


def compute_neighbor_states(city_state, history_frames, latest_obs):
    groups = choose_upwind_stations(city_state, latest_obs)
    primary_stations = [build_neighbor_snapshot(item["station_id"], history_frames) for item in groups["primary"]]
    secondary_stations = [build_neighbor_snapshot(item["station_id"], history_frames) for item in groups["secondary"]]
    mountain_stations = [build_neighbor_snapshot(item["station_id"], history_frames) for item in groups["mountain"]]

    primary_stations = [item for item in primary_stations if item]
    secondary_stations = [item for item in secondary_stations if item]
    mountain_stations = [item for item in mountain_stations if item]
    core_stations = [build_neighbor_snapshot(sid, history_frames) for sid in NEARBY_STATIONS if STATION_META[sid]["zone"] in CORE_ZONES]
    core_stations = [item for item in core_stations if item]

    return {
        "selectionMeta": {
            "city_wind_dir_now": city_state["wind_dir_now"],
            "inflow_bearing": None if city_state["wind_dir_now"] is None else (city_state["wind_dir_now"] + 180) % 360,
            "primary_candidates": groups["primary"],
            "secondary_candidates": groups["secondary"],
            "mountain_candidates": groups["mountain"],
        },
        "coreNeighborState": summarize_station_group(core_stations, city_state),
        "primaryUpwindState": summarize_station_group(primary_stations, city_state),
        "secondaryUpwindState": summarize_station_group(secondary_stations, city_state),
        "mountainState": summarize_station_group(mountain_stations, city_state),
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

    return {
        "model_reference_time": current_row["time"],
        "model_data_age_hours": float(abs((now_time - current_row["time"]).total_seconds()) / 3600.0),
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
        "model_temp_trend_1h": safe_delta(current_row["temperature_2m"], model_value_after(1, "temperature_2m")),
        "model_temp_trend_2h": safe_delta(current_row["temperature_2m"], model_value_after(2, "temperature_2m")),
        "model_cloud_change_1h": safe_delta(current_row["cloud_cover"], model_value_after(1, "cloud_cover")),
        "model_radiation_change_1h": safe_delta(current_row["radiation"], model_value_after(1, "radiation")),
        "model_wind_shift_risk": angular_diff(to_float(current_row["wind_direction_10m"]), to_float(model_value_after(1, "wind_direction_10m"))),
        "model_wind_speed_change_1h": safe_delta(current_row["wind_speed_10m"], model_value_after(1, "wind_speed_10m")),
        "model_peak_time": peak_row["time"],
        "time_to_model_peak": float((peak_row["time"] - now_time).total_seconds() / 3600.0),
        "remaining_model_warming": safe_delta(current_row["temperature_2m"], peak_row["temperature_2m"]),
    }


def compute_model_observation_alignment(city_state, model_state):
    if not model_state:
        return None

    def safe_diff(a, b):
        if a is None or b is None or pd.isna(a) or pd.isna(b):
            return None
        return float(a - b)

    return {
        "temp_model_minus_obs": safe_diff(model_state["model_temp_now"], city_state["temp_now"]),
        "dewpoint_model_minus_obs": safe_diff(model_state["model_dewpoint_now"], city_state["dewpoint_now"]),
        "wind_dir_model_vs_obs_diff": angular_diff(model_state["model_wind_dir_now"], city_state["wind_dir_now"]),
        "wind_speed_model_minus_obs": safe_diff(model_state["model_wind_speed_now"], city_state["wind_speed_now"]),
        "cloud_model_minus_obs": safe_diff(model_state["model_cloud_now"], city_state["cloud_code_now"] * 33.0),
    }


def classify_signal_strength(score):
    if score >= 2:
        return "supportive"
    if score <= -2:
        return "disruptive"
    return "mixed"


def analyze_beijing_city_signals(facts):
    station = facts["stationState"]
    neighbors = facts["neighborStates"]
    model = facts["modelState"] or {}
    core = neighbors["coreNeighborState"]
    mountain = neighbors["mountainState"]
    score = 0
    supportive = []
    disruptive = []

    if station["spread_now"] is not None and station["spread_now"] >= 10:
        supportive.append("北京当前温露差较大，近地层偏干，支持白天深混合继续发展。")
        score += 1
    if station["warming_rate_1h"] is not None and station["warming_rate_1h"] > 0:
        supportive.append("北京最近1小时仍在升温，说明地面加热还没有停。")
        score += 1
    if mountain["temp_delta_mean_vs_city"] is not None and mountain["temp_delta_mean_vs_city"] >= 2:
        supportive.append("山前或北侧监视站明显更暖，符合北京山前下沉增温可向城区传输的结构。")
        score += 1
    if mountain["spread_delta_mean_vs_city"] is not None and mountain["spread_delta_mean_vs_city"] >= 2:
        supportive.append("山前或北侧站组比北京更干，说明上游更利于混合增温。")
        score += 1
    if model.get("model_temp_trend_1h") is not None and model["model_temp_trend_1h"] > 1 and model.get("model_radiation_change_1h") is not None and model["model_radiation_change_1h"] >= 0:
        supportive.append("模式未来1小时继续升温且辐射不减，支持白天升温惯性仍在。")
        score += 1

    city_wind = station["wind_dir_now"]
    if city_wind is not None and 45 <= city_wind <= 140:
        disruptive.append("北京当前偏东到东南风占优，要警惕华北平原东侧较湿气流削弱干热链路。")
        score -= 1
    if station["warming_rate_1h"] is not None and station["warming_rate_1h"] < 0:
        disruptive.append("北京最近1小时已经转为降温，链路有减弱迹象。")
        score -= 2
    if core["temp_delta_mean_vs_city"] is not None and core["temp_delta_mean_vs_city"] > 1 and core["dewpoint_delta_mean_vs_city"] is not None and core["dewpoint_delta_mean_vs_city"] >= 0:
        disruptive.append("外围平原站更暖但并不更干，说明热量并非主要来自典型干混合过程。")
        score -= 1

    return {
        "cityType": "dry_mountain_mixing",
        "diagnosticLabel": "北京干热山前混合诊断",
        "chainBias": classify_signal_strength(score),
        "supportiveSignals": supportive,
        "disruptiveSignals": disruptive,
        "keyMetrics": {
            "spread_now": station["spread_now"],
            "warming_rate_1h": station["warming_rate_1h"],
            "mountain_temp_delta_mean_vs_city": mountain["temp_delta_mean_vs_city"],
            "mountain_spread_delta_mean_vs_city": mountain["spread_delta_mean_vs_city"],
            "core_temp_delta_mean_vs_city": core["temp_delta_mean_vs_city"],
            "city_wind_dir_now": city_wind,
        },
        "summary": "这些中文字段属于程序基于事实做的规则化解释，不是原始观测本身。",
    }


def build_fact_pack(city_state, neighbor_state, model_state):
    return {
        "stationState": city_state,
        "neighborStates": neighbor_state,
        "modelState": model_state,
        "modelObservationAlignment": compute_model_observation_alignment(city_state, model_state),
    }


def build_result():
    history_frames, latest_obs, latest_time = fetch_metar_network()
    city_df = history_frames.get(STATION_ID, pd.DataFrame())
    model_df = fetch_model_nowcast()

    if city_df.empty or latest_time is None or model_df.empty:
        return {"error": "Data source failure"}

    city_state = compute_station_state(city_df)
    neighbor_state = compute_neighbor_states(city_state, history_frames, latest_obs)
    model_state = compute_model_state(model_df, latest_time)
    facts = build_fact_pack(city_state, neighbor_state, model_state)

    return {
        "cityKey": CITY_KEY,
        "cityName": CITY_NAME,
        "stationId": STATION_ID,
        "latestTime": city_state["obs_time"].isoformat(),
        "analysisContext": compute_analysis_context(city_state["obs_time"], model_state),
        "settlementContext": build_settlement_context(city_state, compute_analysis_context(city_state["obs_time"], model_state)),
        "recentTrendSeries": {
            "station": build_recent_trend_series(city_df),
            "mountainStations": {sid: build_recent_trend_series(history_frames[sid], hours=3, step_minutes=60) for sid in STATION_META if STATION_META[sid]["zone"] in MOUNTAIN_ZONES and sid in history_frames and not history_frames[sid].empty},
        },
        "facts": facts,
        "citySpecificAnalysis": analyze_beijing_city_signals(facts),
        "stationReadings": [
            {
                "icao": sid,
                "name": STATION_META[sid]["name"],
                "role": STATION_META[sid]["zone"],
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


def fmt_num(value, spec=".1f", suffix=""):
    if value is None:
        return "N/A"
    return f"{value:{spec}}{suffix}"


def run_analysis(as_json=False):
    result = sanitize_for_json(build_result())
    if as_json:
        print(json.dumps(result, ensure_ascii=False))
        return

    if "error" in result:
        print("[!] Data source failure")
        return

    station = result["facts"]["stationState"]
    neighbors = result["facts"]["neighborStates"]
    model = result["facts"]["modelState"]
    city_specific = result["citySpecificAnalysis"]
    context = result["analysisContext"]
    settlement = result["settlementContext"]

    print("=" * 70)
    print("Beijing v4：ZBAA 结算站升温事实包")
    print(f"观测时间：{result['latestTime']}")
    print(f"分析窗口：{context['window_status']} | {context['note']}")
    print("=" * 70)
    print(f"当前温度：{fmt_num(station['temp_now'], '.1f', 'C')}")
    print(f"最近1小时升温速率：{fmt_num(station['warming_rate_1h'], '.1f', 'C/h')}")
    print(f"当前温露差：{fmt_num(station['spread_now'], '.1f', 'C')}")
    print(f"截至当前已实现最高温：{fmt_num(station['current_max_so_far'], '.1f', 'C')}")
    print(f"当前整度结算高点：{settlement['current_high_c_rounded']}C")
    print(f"下一整度目标：{settlement['next_whole_degree_target']}C")
    print(f"距下一整度还差：{fmt_num(settlement['distance_to_next_whole_degree'], '.1f', 'C')}")
    print("")
    print(f"主上风向站组：{', '.join(neighbors['primaryUpwindState']['station_ids']) if neighbors['primaryUpwindState']['station_ids'] else '无'}")
    print(f"山前/北侧监视站组：{', '.join(neighbors['mountainState']['station_ids']) if neighbors['mountainState']['station_ids'] else '无'}")
    print(f"模式剩余升温空间：{fmt_num(model['remaining_model_warming'], '+.1f', 'C')}" if model else "模式剩余升温空间：N/A")
    print("")
    print(f"ZBAA 特化诊断：{city_specific['chainBias']}")
    for line in city_specific["supportiveSignals"][:2]:
        print(f"支持：{line}")
    for line in city_specific["disruptiveSignals"][:2]:
        print(f"风险：{line}")
    print("=" * 70)
    print("完整事实包：运行 `python beijing_v4.py --json`")


if __name__ == "__main__":
    run_analysis(as_json="--json" in sys.argv)
