import json
import math
import os
import sys
import time
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import pandas as pd
import requests

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

CITY_KEY = "denver"
CITY_NAME = "Denver"
STATION_ID = "KDEN"
ANCHOR_STATION_NAME = "Denver International Airport"
LAT, LON = 39.8617, -104.6731
TZ_NAME = "America/Denver"
TZ = ZoneInfo(TZ_NAME)
MODEL_ENDPOINT = "https://api.open-meteo.com/v1/forecast"
MODEL_PROVIDER = "open-meteo_gfs"
MODEL_SPECS = [
    {
        "key": "gfs",
        "label": "NOAA GFS",
        "endpoint": "https://api.open-meteo.com/v1/forecast",
        "provider": "open-meteo_gfs",
        "priority": 1,
    },
    {
        "key": "ecmwf_ifs",
        "label": "ECMWF IFS",
        "endpoint": "https://api.open-meteo.com/v1/ecmwf",
        "provider": "open-meteo_ecmwf-ifs",
        "priority": 2,
    },
    {
        "key": "meteofrance",
        "label": "Meteo-France",
        "endpoint": "https://api.open-meteo.com/v1/meteofrance",
        "provider": "open-meteo_meteofrance",
        "priority": 3,
    },
]

STATION_META = {
    "KDEN": {"name": "Denver International", "lat": 39.8617, "lon": -104.6731, "zone": "urban_core", "priority": 10, "source": "metar_anchor"},
    "KBJC": {"name": "Rocky Mountain Metro", "lat": 39.9088, "lon": -105.1172, "zone": "foothill_gateway", "priority": 9, "source": "metar_remote"},
    "KBDU": {"name": "Boulder Municipal", "lat": 40.0394, "lon": -105.2258, "zone": "foothill_gateway", "priority": 8, "source": "metar_remote"},
    "KEIK": {"name": "Erie Municipal", "lat": 40.0103, "lon": -105.0481, "zone": "north_plain", "priority": 7, "source": "metar_remote"},
    "KAPA": {"name": "Centennial", "lat": 39.5701, "lon": -104.8493, "zone": "south_plain", "priority": 8, "source": "metar_remote"},
    "KCFO": {"name": "Colorado Air and Space Port", "lat": 39.7850, "lon": -104.5450, "zone": "east_plain", "priority": 8, "source": "metar_remote"},
    "KFTG": {"name": "Front Range", "lat": 39.7867, "lon": -104.5430, "zone": "east_plain", "priority": 7, "source": "metar_remote"},
    "KGXY": {"name": "Greeley-Weld County", "lat": 40.4374, "lon": -104.6336, "zone": "north_plain", "priority": 7, "source": "metar_remote"},
    "KFNL": {"name": "Fort Collins-Loveland", "lat": 40.4518, "lon": -105.0113, "zone": "north_plain", "priority": 6, "source": "metar_remote"},
    "KAKO": {"name": "Colorado Plains Regional", "lat": 40.1756, "lon": -103.2221, "zone": "far_east_plain", "priority": 5, "source": "metar_remote"},
}
NEARBY_STATIONS = [sid for sid in STATION_META if sid != STATION_ID]
CORE_ZONES = ("north_plain", "east_plain", "south_plain", "far_east_plain")
FOEHN_NORTH_ZONES = ("foothill_gateway",)
FOEHN_SOUTH_ZONES = ("east_plain", "far_east_plain")
PRIMARY_ANGLE_LIMIT = 50.0
SECONDARY_ANGLE_LIMIT = 85.0
PRIMARY_RADIUS_KM = 220.0
SECONDARY_RADIUS_KM = 360.0
DEGRADE_HOUR = 16.5
STOP_HOUR = 18.0
MIN_ACTIVE_NEIGHBORS = 3
MIN_CORE_NEIGHBORS = 3
MIN_FOEHN_NORTH_NEIGHBORS = 1
MIN_FOEHN_SOUTH_NEIGHBORS = 1
MIN_ANCHOR_HISTORY_POINTS = 6
REMOTE_METAR_STATIONS = tuple(sid for sid in STATION_META if sid != STATION_ID)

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


def mean_or_none(values):
    cleaned = [float(v) for v in values if v is not None and not pd.isna(v)]
    if not cleaned:
        return None
    return float(sum(cleaned) / len(cleaned))


def timestamps_or_none(values):
    cleaned = [pd.Timestamp(v) for v in values if v is not None and not pd.isna(v)]
    if not cleaned:
        return []
    return cleaned


def compute_analysis_context(latest_time, model_state):
    hour_decimal = latest_time.hour + latest_time.minute / 60.0
    if hour_decimal >= STOP_HOUR:
        window_status = "expired"
        mode = "late_day"
        note = "当前已接近或进入 Munich 白天升温尾声，后续刷高判断应明显降权。"
    elif hour_decimal >= DEGRADE_HOUR:
        window_status = "degraded"
        mode = "late_day"
        note = "当前处于 Munich 升温链路尾段，仍可参考，但更应关注是否接近见顶。"
    elif hour_decimal >= 8.0:
        window_status = "optimal"
        mode = "daytime_heating"
        note = "当前处于 Munich 白天升温链路的主要分析窗口。"
    else:
        window_status = "pre_window"
        mode = "early_day"
        note = "当前尚偏早，Munich 日间混合和地面加热还没有完全展开。"

    return {
        "local_time": latest_time,
        "window_status": window_status,
        "analysis_mode": mode,
        "degrade_after_hour": DEGRADE_HOUR,
        "stop_after_hour": STOP_HOUR,
        "hours_to_model_peak": None if not model_state else model_state["time_to_model_peak"],
        "model_peak_timing_label": None if not model_state else model_state.get("peak_timing_label"),
        "model_peak_window_start": None if not model_state else model_state.get("model_peak_window_start"),
        "model_peak_window_end": None if not model_state else model_state.get("model_peak_window_end"),
        "model_consensus_score": None if not model_state else model_state.get("model_consensus_score"),
        "note": note,
        "anchor_station": STATION_ID,
    }


def fetch_metar_subset(station_ids):
    query_ids = ",".join(station_ids)
    url = "https://aviationweather.gov/api/data/metar"
    params = {"ids": query_ids, "format": "json", "hours": 24}
    data = fetch_with_retry(url, params=params)
    if not data:
        return {}, {}, None

    history = {sid: [] for sid in station_ids}
    latest_obs = {}
    for obs in data:
        sid = obs.get("icaoId")
        if sid not in history:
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


def fetch_hybrid_observation_network():
    history_frames = {sid: pd.DataFrame(columns=HISTORY_COLUMNS) for sid in STATION_META}
    metar_history, latest_obs, latest_time = fetch_metar_subset([STATION_ID, *REMOTE_METAR_STATIONS])

    for sid, df in metar_history.items():
        if sid in history_frames:
            history_frames[sid] = df

    diagnostics = {
        sid: {
            "logical_id": sid,
            "source": "metar",
            "history_points": len(history_frames[sid]),
            "latest_obs_available": sid in latest_obs,
        }
        for sid in STATION_META
    }
    return history_frames, latest_obs, latest_time, diagnostics


def fetch_model_nowcast_for_spec(model_spec):
    params = {
        "latitude": LAT,
        "longitude": LON,
        "hourly": "temperature_2m,dew_point_2m,wind_speed_10m,wind_direction_10m,shortwave_radiation,cloud_cover",
        "timezone": TZ_NAME,
        "forecast_days": 2,
    }
    data = fetch_with_retry(model_spec["endpoint"], params=params)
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


def fetch_model_nowcasts():
    return {spec["key"]: fetch_model_nowcast_for_spec(spec) for spec in MODEL_SPECS}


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
        "wind_speed_change_60m": None if get_value_n_minutes_ago(df, "wind_spd", 60) is None else latest["wind_spd"] - get_value_n_minutes_ago(df, "wind_spd", 60),
        "cloud_code_now": latest["cloud_code"],
        "cloud_code_change_60m": None if get_value_n_minutes_ago(df, "cloud_code", 60) is None else latest["cloud_code"] - get_value_n_minutes_ago(df, "cloud_code", 60),
        "current_max_so_far": float(df["temp_c"].max()),
        "distance_above_morning_base": temp_now - morning_base,
        "wx_now": latest["wx"],
    }


def choose_upwind_stations(city_state, latest_obs):
    wind_dir = city_state["wind_dir_now"]
    if wind_dir is None:
        return {"primary": [], "secondary": []}

    inflow_bearing = (wind_dir + 180) % 360
    primary = []
    secondary = []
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
        if diff is None:
            continue
        if diff <= PRIMARY_ANGLE_LIMIT and distance_km <= PRIMARY_RADIUS_KM:
            primary.append(station_info)
        elif diff <= SECONDARY_ANGLE_LIMIT and distance_km <= SECONDARY_RADIUS_KM:
            secondary.append(station_info)

    sort_key = lambda item: (item["angle_from_inflow"], item["distance_km"], -item["priority"])
    primary.sort(key=sort_key)
    secondary.sort(key=sort_key)
    return {"primary": primary[:4], "secondary": secondary[:4]}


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
        "dewpoint_delta_mean_vs_city": None if mean_dew is None or city_state["dewpoint_now"] is None or pd.isna(city_state["dewpoint_now"]) else mean_dew - city_state["dewpoint_now"],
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


def build_zone_station_group(history_frames, city_state, zones):
    stations = [build_neighbor_snapshot(sid, history_frames) for sid in NEARBY_STATIONS if STATION_META[sid]["zone"] in zones]
    stations = [item for item in stations if item]
    return stations, summarize_station_group(stations, city_state)


def compute_foehn_signal(city_state, north_stations, south_stations, north_state, south_state):
    supportive = []
    disruptive = []
    score = 0

    south_warmer = south_state["temp_delta_mean_vs_city"]
    south_drier = south_state["spread_delta_mean_vs_city"]
    north_warming = north_state["temp_trend_60m_mean"]
    north_warmer = north_state["temp_delta_mean_vs_city"]
    city_wind = city_state["wind_dir_now"]
    city_spread_change = city_state["spread_change_60m"]

    if south_warmer is not None and south_warmer >= 1.5:
        supportive.append("阿尔卑斯南侧/山口站整体更暖，具备向北侧输入暖空气的背景。")
        score += 1
    if south_drier is not None and south_drier >= 1.5:
        supportive.append("阿尔卑斯南侧/山口站整体更干，符合焚风型暖干下沉的前置信号。")
        score += 1
    if north_warming is not None and north_warming > 0:
        supportive.append("阿尔卑斯北麓站最近1小时仍在升温，说明山前暖干推进仍在延续。")
        score += 1
    if north_warmer is not None and north_warmer >= 0:
        supportive.append("阿尔卑斯北麓站整体不比 EDDM 更冷，山前并未显示冷池阻断。")
        score += 1
    if city_wind is not None and 120 <= city_wind <= 220:
        supportive.append("EDDM 当前风向落在偏南象限，和潜在焚风入流方向并不冲突。")
        score += 1
    if city_spread_change is not None and city_spread_change > 0:
        supportive.append("EDDM 最近1小时温露差继续扩大，符合暖干混合增强的地面响应。")
        score += 1

    if south_stations and south_warmer is not None and south_warmer < 0:
        disruptive.append("阿尔卑斯南侧/山口站并不比 EDDM 更暖，南侧热力优势不足。")
        score -= 1
    if south_stations and south_drier is not None and south_drier < 0:
        disruptive.append("阿尔卑斯南侧/山口站并不更干，典型焚风暖干信号偏弱。")
        score -= 1
    if north_stations and north_warming is not None and north_warming < 0:
        disruptive.append("阿尔卑斯北麓站最近1小时转为降温，山前链路未见继续推进。")
        score -= 2
    if city_wind is not None and (city_wind >= 260 or city_wind <= 40):
        disruptive.append("EDDM 当前风向更接近西北向冷平流背景，不利于典型南侧焚风输入。")
        score -= 1
    if city_state["warming_rate_1h"] is not None and city_state["warming_rate_1h"] < 0:
        disruptive.append("EDDM 本站已转为降温，即使上游存在焚风背景也难支持继续刷高。")
        score -= 2

    if not north_stations:
        disruptive.append("缺少阿尔卑斯北麓哨兵站，无法确认焚风信号是否已推进到山前。")
    if not south_stations:
        disruptive.append("缺少阿尔卑斯南侧/山口哨兵站，无法确认南侧暖干输入是否存在。")

    if score >= 4:
        signal = "supportive"
    elif score <= -2:
        signal = "disruptive"
    else:
        signal = "mixed"

    return {
        "signal": signal,
        "score": score,
        "north_station_count": len(north_stations),
        "south_station_count": len(south_stations),
        "north_temp_trend_60m_mean": north_warming,
        "south_temp_delta_mean_vs_city": south_warmer,
        "south_spread_delta_mean_vs_city": south_drier,
        "supportiveSignals": supportive,
        "disruptiveSignals": disruptive,
    }


def compute_neighbor_states(city_state, history_frames, latest_obs):
    groups = choose_upwind_stations(city_state, latest_obs)
    primary_stations = [build_neighbor_snapshot(item["station_id"], history_frames) for item in groups["primary"]]
    secondary_stations = [build_neighbor_snapshot(item["station_id"], history_frames) for item in groups["secondary"]]
    primary_stations = [item for item in primary_stations if item]
    secondary_stations = [item for item in secondary_stations if item]
    core_stations, core_state = build_zone_station_group(history_frames, city_state, CORE_ZONES)
    foehn_north_stations, foehn_north_state = build_zone_station_group(history_frames, city_state, FOEHN_NORTH_ZONES)
    foehn_south_stations, foehn_south_state = build_zone_station_group(history_frames, city_state, FOEHN_SOUTH_ZONES)
    foehn_signal_state = compute_foehn_signal(
        city_state,
        foehn_north_stations,
        foehn_south_stations,
        foehn_north_state,
        foehn_south_state,
    )

    return {
        "selectionMeta": {
            "city_wind_dir_now": city_state["wind_dir_now"],
            "inflow_bearing": None if city_state["wind_dir_now"] is None else (city_state["wind_dir_now"] + 180) % 360,
            "primary_candidates": groups["primary"],
            "secondary_candidates": groups["secondary"],
        },
        "coreNeighborState": core_state,
        "primaryUpwindState": summarize_station_group(primary_stations, city_state),
        "secondaryUpwindState": summarize_station_group(secondary_stations, city_state),
        "foehnNorthState": foehn_north_state,
        "foehnSouthState": foehn_south_state,
        "foehnSignalState": foehn_signal_state,
        "primaryUpwindStations": primary_stations,
        "secondaryUpwindStations": secondary_stations,
        "foehnNorthStations": foehn_north_stations,
        "foehnSouthStations": foehn_south_stations,
    }


def compute_model_state(model_df, now_time, model_spec):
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
        "model_key": model_spec["key"],
        "model_label": model_spec["label"],
        "model_provider": model_spec["provider"],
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


def classify_peak_timing_label(hours_to_peak_values):
    cleaned = [value for value in hours_to_peak_values if value is not None]
    if not cleaned:
        return "unknown"
    median_hours = sorted(cleaned)[len(cleaned) // 2]
    if median_hours <= 0:
        return "peak_likely_passed"
    if median_hours <= 1.0:
        return "near_peak"
    if median_hours <= 3.0:
        return "late_rising_window"
    return "still_rising_window"


def build_multi_model_state(model_states):
    available = [state for state in model_states.values() if state]
    if not available:
        return None

    priority_map = {spec["key"]: spec["priority"] for spec in MODEL_SPECS}
    primary = min(available, key=lambda item: priority_map.get(item["model_key"], 999))
    peak_times = timestamps_or_none([state.get("model_peak_time") for state in available])
    hours_to_peak_values = [state.get("time_to_model_peak") for state in available if state.get("time_to_model_peak") is not None]
    remaining_warming_values = [state.get("remaining_model_warming") for state in available if state.get("remaining_model_warming") is not None]
    trend_1h_values = [state.get("model_temp_trend_1h") for state in available if state.get("model_temp_trend_1h") is not None]
    trend_2h_values = [state.get("model_temp_trend_2h") for state in available if state.get("model_temp_trend_2h") is not None]

    sorted_hours = sorted(hours_to_peak_values)
    median_hours = None if not sorted_hours else sorted_hours[len(sorted_hours) // 2]
    peak_window_start = None if not peak_times else min(peak_times)
    peak_window_end = None if not peak_times else max(peak_times)
    consensus_span_hours = None
    if peak_window_start is not None and peak_window_end is not None:
        consensus_span_hours = float((peak_window_end - peak_window_start).total_seconds() / 3600.0)
    consensus_score = None
    if consensus_span_hours is not None:
        consensus_score = max(0.0, min(1.0, 1.0 - consensus_span_hours / 3.0))

    member_summaries = []
    for state in sorted(available, key=lambda item: priority_map.get(item["model_key"], 999)):
        member_summaries.append(
            {
                "model_key": state["model_key"],
                "model_label": state["model_label"],
                "model_provider": state["model_provider"],
                "model_reference_time": state["model_reference_time"],
                "model_peak_time": state["model_peak_time"],
                "time_to_model_peak": state["time_to_model_peak"],
                "remaining_model_warming": state["remaining_model_warming"],
                "model_temp_trend_1h": state["model_temp_trend_1h"],
                "model_temp_trend_2h": state["model_temp_trend_2h"],
            }
        )

    return {
        **primary,
        "model_key": "multi_model_consensus",
        "model_label": "Multi-model consensus",
        "model_provider": "open-meteo_multi_model",
        "primary_model_key": primary["model_key"],
        "primary_model_label": primary["model_label"],
        "ensemble_member_count": len(available),
        "ensemble_members": member_summaries,
        "model_peak_window_start": peak_window_start,
        "model_peak_window_end": peak_window_end,
        "time_to_model_peak": median_hours,
        "remaining_model_warming": mean_or_none(remaining_warming_values),
        "model_temp_trend_1h": mean_or_none(trend_1h_values),
        "model_temp_trend_2h": mean_or_none(trend_2h_values),
        "model_consensus_score": None if consensus_score is None else round(consensus_score, 4),
        "peak_timing_label": classify_peak_timing_label(hours_to_peak_values),
        "peak_window_span_hours": None if consensus_span_hours is None else round(consensus_span_hours, 2),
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


def assess_data_sufficiency(city_df, latest_obs, model_dfs, analysis_context):
    active_neighbors = [sid for sid in latest_obs if sid != STATION_ID]
    core_neighbors = [sid for sid in active_neighbors if STATION_META[sid]["zone"] in CORE_ZONES]
    foehn_north_neighbors = [sid for sid in active_neighbors if STATION_META[sid]["zone"] in FOEHN_NORTH_ZONES]
    foehn_south_neighbors = [sid for sid in active_neighbors if STATION_META[sid]["zone"] in FOEHN_SOUTH_ZONES]

    hard_block_codes = []
    soft_block_codes = []
    hard_block_reasons = []
    soft_block_reasons = []

    def add_hard(code, reason):
        hard_block_codes.append(code)
        hard_block_reasons.append(reason)

    def add_soft(code, reason):
        soft_block_codes.append(code)
        soft_block_reasons.append(reason)

    anchor_ok = not city_df.empty and len(city_df) >= MIN_ANCHOR_HISTORY_POINTS
    core_neighbor_ok = len(core_neighbors) >= MIN_CORE_NEIGHBORS
    model_ok = any(not model_df.empty for model_df in model_dfs.values())
    time_window_ok = analysis_context["window_status"] != "expired"
    overall_neighbor_ok = len(active_neighbors) >= MIN_ACTIVE_NEIGHBORS
    foehn_north_ok = len(foehn_north_neighbors) >= MIN_FOEHN_NORTH_NEIGHBORS
    foehn_south_ok = len(foehn_south_neighbors) >= MIN_FOEHN_SOUTH_NEIGHBORS

    if city_df.empty:
        add_hard("no_anchor_data", "anchor station has no valid METAR history")
    elif len(city_df) < MIN_ANCHOR_HISTORY_POINTS:
        add_hard("anchor_history_too_short", "anchor station history is too short for intraday trend analysis")

    if not overall_neighbor_ok:
        add_hard("not_enough_neighbors", "not enough nearby observation stations")
    elif not core_neighbor_ok:
        add_hard("not_enough_core_neighbors", "not enough core plain observation stations")

    if not time_window_ok:
        add_hard("outside_valid_window", "outside the recommended daytime heating window")

    if not model_ok:
        add_soft("model_missing", "model layer unavailable")
    if not foehn_north_ok:
        add_soft("not_enough_foehn_north_watchers", "not enough alpine north foehn watcher stations")
    if not foehn_south_ok:
        add_soft("not_enough_foehn_south_watchers", "not enough alpine south foehn watcher stations")

    status_codes = hard_block_codes + soft_block_codes
    blocking_reasons = hard_block_reasons + soft_block_reasons

    return {
        "anchor_ok": anchor_ok,
        "neighbor_count_ok": overall_neighbor_ok,
        "core_neighbor_ok": core_neighbor_ok,
        "model_ok": model_ok,
        "time_window_ok": time_window_ok,
        "foehn_north_ok": foehn_north_ok,
        "foehn_south_ok": foehn_south_ok,
        "active_neighbor_count": len(active_neighbors),
        "active_core_neighbor_count": len(core_neighbors),
        "active_foehn_north_count": len(foehn_north_neighbors),
        "active_foehn_south_count": len(foehn_south_neighbors),
        "analysis_allowed": not hard_block_codes,
        "foehn_analysis_allowed": not hard_block_codes and foehn_north_ok and foehn_south_ok,
        "hard_block_codes": hard_block_codes,
        "soft_block_codes": soft_block_codes,
        "status_codes": status_codes,
        "hard_block_reasons": hard_block_reasons,
        "soft_block_reasons": soft_block_reasons,
        "blocking_reasons": blocking_reasons,
    }


def classify_signal_strength(score):
    if score >= 2:
        return "supportive"
    if score <= -2:
        return "disruptive"
    return "mixed"


def analyze_munich_city_signals(facts, data_sufficiency):
    if not data_sufficiency["analysis_allowed"]:
        return {
            "cityType": "temperate_plain_alpine_edge",
            "diagnosticLabel": "Munich 数据不足",
            "chainBias": "insufficient_data",
            "supportiveSignals": [],
            "disruptiveSignals": [],
            "keyMetrics": {
                "status_codes": data_sufficiency["status_codes"],
            },
            "summary": "当前数据不足以支持 Munich 生产级升温链判断。",
        }

    station = facts["stationState"]
    neighbors = facts["neighborStates"]
    model = facts["modelState"] or {}
    core = neighbors["coreNeighborState"]
    foehn = neighbors["foehnSignalState"]
    score = 0
    supportive = []
    disruptive = []

    if station["warming_rate_1h"] is not None and station["warming_rate_1h"] > 0:
        supportive.append("EDDM 最近1小时仍在升温，说明地面加热仍在推进。")
        score += 1
    if station["spread_now"] is not None and station["spread_now"] >= 5:
        supportive.append("Munich 当前温露差不小，白天混合仍有继续深化的空间。")
        score += 1
    if core["temp_delta_mean_vs_city"] is not None and core["temp_delta_mean_vs_city"] >= 0:
        supportive.append("周边平原站整体不比 EDDM 更冷，说明区域背景并未拖累主站。")
        score += 1
    if model.get("model_temp_trend_1h") is not None and model["model_temp_trend_1h"] > 0.5:
        supportive.append("模式未来1小时继续升温，对 Munich 后续抬温有支持。")
        score += 1

    if station["cloud_code_now"] is not None and station["cloud_code_now"] >= 2:
        disruptive.append("EDDM 当前云量偏多，辐射支撑可能被削弱。")
        score -= 1
    if station["warming_rate_1h"] is not None and station["warming_rate_1h"] < 0:
        disruptive.append("EDDM 最近1小时已转为降温，升温链路可能开始减弱。")
        score -= 2
    if core["dewpoint_delta_mean_vs_city"] is not None and core["dewpoint_delta_mean_vs_city"] > 2:
        disruptive.append("周边站整体更湿，说明低层湿化不利于高效继续升温。")
        score -= 1

    if foehn["signal"] == "supportive":
        supportive.append("阿尔卑斯南北两侧站组出现暖干推进特征，Munich 可能存在焚风增强加分项。")
        score += 2
    elif foehn["signal"] == "disruptive":
        disruptive.append("阿尔卑斯焚风链路未获支持，Munich 更应按普通平原混合升温处理。")
        score -= 1

    if not data_sufficiency["foehn_analysis_allowed"]:
        disruptive.append("焚风哨兵站不足，当前即使分析允许，也不能把焚风增强当成高置信主逻辑。")

    return {
        "cityType": "temperate_plain_alpine_edge",
        "diagnosticLabel": "Munich 平原混合与阿尔卑斯边缘诊断",
        "chainBias": classify_signal_strength(score),
        "supportiveSignals": supportive + foehn["supportiveSignals"][:3],
        "disruptiveSignals": disruptive + foehn["disruptiveSignals"][:3],
        "keyMetrics": {
            "spread_now": station["spread_now"],
            "warming_rate_1h": station["warming_rate_1h"],
            "core_temp_delta_mean_vs_city": core["temp_delta_mean_vs_city"],
            "core_dewpoint_delta_mean_vs_city": core["dewpoint_delta_mean_vs_city"],
            "foehn_signal": foehn["signal"],
            "foehn_score": foehn["score"],
            "foehn_analysis_allowed": data_sufficiency["foehn_analysis_allowed"],
            "status_codes": data_sufficiency["status_codes"],
        },
        "summary": "这些中文字段属于程序基于事实做的规则化解释，不是原始观测本身。",
    }


def build_fact_pack(city_state, neighbor_state, model_state):
    return {
        "stationState": city_state,
        "neighborStates": neighbor_state,
        "modelState": model_state,
        "modelEnsembleMembers": [] if not model_state else model_state.get("ensemble_members", []),
        "modelObservationAlignment": compute_model_observation_alignment(city_state, model_state),
    }


def build_station_reading(sid, obs):
    source = obs.get("source", "metar")
    if source == "dwd":
        return {
            "icao": sid,
            "name": STATION_META[sid]["name"],
            "role": STATION_META[sid]["zone"],
            "source": source,
            "temp": to_float(obs.get("temp")),
            "dewpoint": to_float(obs.get("dewp")),
            "windDir": parse_wind_dir(obs.get("wdir")) if isinstance(obs.get("wdir"), str) else obs.get("wdir"),
            "windSpd": to_float(obs.get("wspd"), 0.0),
            "wx": obs.get("wxString", ""),
            "cloudCode": 0,
        }
    return {
        "icao": sid,
        "name": STATION_META[sid]["name"],
        "role": STATION_META[sid]["zone"],
        "source": source,
        "temp": to_float(obs.get("temp")),
        "dewpoint": to_float(obs.get("dewp")),
        "windDir": parse_wind_dir(obs.get("wdir")),
        "windSpd": to_float(obs.get("wspd"), 0.0),
        "wx": obs.get("wxString", ""),
        "cloudCode": cloud_code(obs.get("clouds", [])),
    }


def build_result():
    history_frames, latest_obs, latest_time, dwd_diagnostics = fetch_hybrid_observation_network()
    city_df = history_frames.get(STATION_ID, pd.DataFrame())
    model_dfs = fetch_model_nowcasts()

    if city_df.empty or latest_time is None:
        return {"error": "Data source failure"}

    city_state = compute_station_state(city_df)
    neighbor_state = compute_neighbor_states(city_state, history_frames, latest_obs)
    per_model_states = {
        spec["key"]: compute_model_state(model_dfs[spec["key"]], latest_time, spec) for spec in MODEL_SPECS
    }
    model_state = build_multi_model_state(per_model_states)
    analysis_context = compute_analysis_context(city_state["obs_time"], model_state)
    data_sufficiency = assess_data_sufficiency(city_df, latest_obs, model_dfs, analysis_context)
    facts = build_fact_pack(city_state, neighbor_state, model_state)

    result = {
        "cityKey": CITY_KEY,
        "cityName": CITY_NAME,
        "stationId": STATION_ID,
        "observationNetwork": "hybrid_metar_dwd",
        "latestTime": city_state["obs_time"].isoformat(),
        "analysisContext": analysis_context,
        "dataSufficiency": data_sufficiency,
        "recentTrendSeries": {
            "station": build_recent_trend_series(city_df),
            "neighborStations": {sid: build_recent_trend_series(history_frames[sid], hours=3, step_minutes=60) for sid in NEARBY_STATIONS if sid in history_frames and not history_frames[sid].empty},
        },
        "facts": facts,
        "citySpecificAnalysis": analyze_munich_city_signals(facts, data_sufficiency),
        "stationReadings": [build_station_reading(sid, obs) for sid, obs in latest_obs.items()],
        "dataSourceDiagnostics": {
            "anchor_source": "metar",
            "neighbor_primary_source": "dwd",
            "remote_alpine_source": "metar",
            "model_source": MODEL_PROVIDER,
            "model_sources": [spec["provider"] for spec in MODEL_SPECS],
            "dwdStations": dwd_diagnostics,
        },
    }
    return result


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
    city_specific = result["citySpecificAnalysis"]
    context = result["analysisContext"]
    suff = result["dataSufficiency"]

    print("=" * 70)
    print("Munich v2：EDDM 混合观测升温链路事实包")
    print(f"观测时间：{result['latestTime']}")
    print(f"分析窗口：{context['window_status']} | {context['note']}")
    print("=" * 70)
    print(f"当前温度：{fmt_num(station['temp_now'], '.1f', 'C')}")
    print(f"最近1小时升温速率：{fmt_num(station['warming_rate_1h'], '.1f', 'C/h')}")
    print(f"当前温露差：{fmt_num(station['spread_now'], '.1f', 'C')}")
    print(f"截至当前已实现最高温：{fmt_num(station['current_max_so_far'], '.1f', 'C')}")
    print(f"活跃邻站数：{suff['active_neighbor_count']}")
    print(f"平原核心站数：{suff['active_core_neighbor_count']}")
    print(f"焚风北麓站数：{suff['active_foehn_north_count']}")
    print(f"焚风南侧站数：{suff['active_foehn_south_count']}")
    print("")
    print(f"主上风向站组：{', '.join(neighbors['primaryUpwindState']['station_ids']) if neighbors['primaryUpwindState']['station_ids'] else '无'}")
    print(f"周边站组：{', '.join(neighbors['coreNeighborState']['station_ids']) if neighbors['coreNeighborState']['station_ids'] else '无'}")
    print(f"焚风北麓站组：{', '.join(neighbors['foehnNorthState']['station_ids']) if neighbors['foehnNorthState']['station_ids'] else '无'}")
    print(f"焚风南侧站组：{', '.join(neighbors['foehnSouthState']['station_ids']) if neighbors['foehnSouthState']['station_ids'] else '无'}")
    dwd_stations = result["dataSourceDiagnostics"]["dwdStations"]
    dwd_temp_count = sum(1 for item in dwd_stations.values() if item["air_now_available"])
    dwd_wind_count = sum(1 for item in dwd_stations.values() if item["wind_now_available"])
    print(f"DWD 本地站网：temp={dwd_temp_count} | wind={dwd_wind_count}")
    print("")
    if suff["analysis_allowed"]:
        print(f"城市特化诊断：{city_specific['chainBias']}")
        print(f"焚风链状态：{neighbors['foehnSignalState']['signal']} (foehn_analysis_allowed={suff['foehn_analysis_allowed']})")
        for line in city_specific["supportiveSignals"][:2]:
            print(f"支持：{line}")
        for line in city_specific["disruptiveSignals"][:2]:
            print(f"风险：{line}")
    else:
        print("分析状态：数据不足，不输出生产级判断")
        for reason in suff["hard_block_reasons"]:
            print(f"阻断原因：{reason}")
        for reason in suff["soft_block_reasons"]:
            print(f"降权原因：{reason}")
    print("=" * 70)
    print("完整事实包：运行 `python munich_v2.py --json`")


if __name__ == "__main__":
    run_analysis(as_json="--json" in sys.argv)
