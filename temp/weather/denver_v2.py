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
MODEL_PROVIDER = "open-meteo_multi_model"
MODEL_SPECS = [
    {
        "key": "gfs",
        "label": "NOAA GFS",
        "endpoint": "https://api.open-meteo.com/v1/forecast",
        "provider": "open-meteo_gfs",
        "models": "gfs",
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
        "key": "gem",
        "label": "GEM",
        "endpoint": "https://api.open-meteo.com/v1/gem",
        "provider": "open-meteo_gem",
        "priority": 3,
    },
]

STATION_META = {
    "KDEN": {"name": "Denver International", "lat": 39.8617, "lon": -104.6731, "zone": "urban_core", "priority": 10, "source": "metar_anchor"},
    "KBJC": {"name": "Rocky Mountain Metro", "lat": 39.9088, "lon": -105.1172, "zone": "foothill_gateway", "priority": 9, "source": "metar_remote"},
    "KBDU": {"name": "Boulder Municipal", "lat": 40.0394, "lon": -105.2258, "zone": "foothill_gateway", "priority": 8, "source": "metar_remote"},
    "KEIK": {"name": "Erie Municipal", "lat": 40.0103, "lon": -105.0481, "zone": "north_plain", "priority": 8, "source": "metar_remote"},
    "KAPA": {"name": "Centennial", "lat": 39.5701, "lon": -104.8493, "zone": "south_plain", "priority": 8, "source": "metar_remote"},
    "KCFO": {"name": "Colorado Air and Space Port", "lat": 39.7850, "lon": -104.5450, "zone": "east_plain", "priority": 8, "source": "metar_remote"},
    "KFTG": {"name": "Front Range", "lat": 39.7867, "lon": -104.5430, "zone": "east_plain", "priority": 7, "source": "metar_remote"},
    "KGXY": {"name": "Greeley-Weld County", "lat": 40.4374, "lon": -104.6336, "zone": "north_plain", "priority": 7, "source": "metar_remote"},
    "KFNL": {"name": "Fort Collins-Loveland", "lat": 40.4518, "lon": -105.0113, "zone": "north_plain", "priority": 6, "source": "metar_remote"},
    "KAKO": {"name": "Colorado Plains Regional", "lat": 40.1756, "lon": -103.2221, "zone": "far_east_plain", "priority": 5, "source": "metar_remote"},
}

NEARBY_STATIONS = [sid for sid in STATION_META if sid != STATION_ID]
CORE_ZONES = ("north_plain", "east_plain", "south_plain", "far_east_plain")
DOWNSLOPE_GATEWAY_ZONES = ("foothill_gateway",)
PLAINS_SOURCE_ZONES = ("east_plain", "far_east_plain")
PRIMARY_ANGLE_LIMIT = 50.0
SECONDARY_ANGLE_LIMIT = 85.0
PRIMARY_RADIUS_KM = 220.0
SECONDARY_RADIUS_KM = 360.0
DEGRADE_HOUR = 16.5
STOP_HOUR = 18.0
MIN_ACTIVE_NEIGHBORS = 3
MIN_CORE_NEIGHBORS = 3
MIN_GATEWAY_NEIGHBORS = 1
MIN_PLAINS_NEIGHBORS = 1
MIN_ANCHOR_HISTORY_POINTS = 6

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
        note = "Denver daytime heating window is likely finished."
    elif hour_decimal >= DEGRADE_HOUR:
        window_status = "degraded"
        mode = "late_day"
        note = "Denver is in a degraded late-day warming window."
    elif hour_decimal >= 8.0:
        window_status = "optimal"
        mode = "daytime_heating"
        note = "Denver is in its core daytime warming-analysis window."
    else:
        window_status = "pre_window"
        mode = "early_day"
        note = "It is still early, so Denver daytime mixing may not be fully established yet."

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


def fetch_observation_network():
    history_frames = {sid: pd.DataFrame(columns=HISTORY_COLUMNS) for sid in STATION_META}
    history, latest_obs, latest_time = fetch_metar_subset([STATION_ID, *NEARBY_STATIONS])
    for sid, df in history.items():
        history_frames[sid] = df

    diagnostics = {
        sid: {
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
    if model_spec.get("models"):
        params["models"] = model_spec["models"]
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
        if diff is None:
            continue
        station_info = {
            "station_id": sid,
            "bearing_from_city": bearing,
            "distance_km": round(distance_km, 1),
            "angle_from_inflow": diff,
            "zone": meta["zone"],
            "priority": meta["priority"],
        }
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

    plains_warmer = south_state["temp_delta_mean_vs_city"]
    plains_drier = south_state["spread_delta_mean_vs_city"]
    foothill_warming = north_state["temp_trend_60m_mean"]
    foothill_warmer = north_state["temp_delta_mean_vs_city"]
    city_wind = city_state["wind_dir_now"]
    city_spread_change = city_state["spread_change_60m"]

    if plains_warmer is not None and plains_warmer >= 1.5:
        supportive.append("Eastern plains stations are warmer than KDEN, leaving room for warm advection into Denver.")
        score += 1
    if plains_drier is not None and plains_drier >= 1.5:
        supportive.append("Eastern plains stations are drier than KDEN, supporting an extension of dry mixing into the metro.")
        score += 1
    if foothill_warming is not None and foothill_warming > 0:
        supportive.append("Front Range gateway stations are still warming, consistent with ongoing downslope support.")
        score += 1
    if foothill_warmer is not None and foothill_warmer >= 0:
        supportive.append("Foothill stations are not colder than KDEN, so the mountain front is not showing an obvious cool blockage.")
        score += 1
    if city_wind is not None and 220 <= city_wind <= 320:
        supportive.append("KDEN wind is in a downslope-friendly westerly quadrant.")
        score += 1
    if city_spread_change is not None and city_spread_change > 0:
        supportive.append("KDEN spread is widening, matching stronger dry mixing at the surface.")
        score += 1

    if south_stations and plains_warmer is not None and plains_warmer < 0:
        disruptive.append("Eastern plains stations are not warmer than KDEN, so the regional background is not helping Denver step up.")
        score -= 1
    if south_stations and plains_drier is not None and plains_drier < 0:
        disruptive.append("Eastern plains stations are not drier than KDEN, weakening the dry-mixing signal.")
        score -= 1
    if north_stations and foothill_warming is not None and foothill_warming < 0:
        disruptive.append("Front Range gateway stations have turned cooler, so the downslope chain is fading.")
        score -= 2
    if city_wind is not None and 60 <= city_wind <= 150:
        disruptive.append("KDEN wind is in an easterly upslope quadrant, which usually works against Denver heat continuation.")
        score -= 1
    if city_state["warming_rate_1h"] is not None and city_state["warming_rate_1h"] < 0:
        disruptive.append("KDEN has already turned cooler over the last hour, so even a favorable regional setup may not carry the high higher.")
        score -= 2

    if not north_stations:
        disruptive.append("Missing Front Range foothill watchers, so downslope confirmation is weak.")
    if not south_stations:
        disruptive.append("Missing eastern plains watchers, so warm advection into Denver is less certain.")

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
        "north_temp_trend_60m_mean": foothill_warming,
        "south_temp_delta_mean_vs_city": plains_warmer,
        "south_spread_delta_mean_vs_city": plains_drier,
        "supportiveSignals": supportive,
        "disruptiveSignals": disruptive,
    }


def compute_neighbor_states(city_state, history_frames, latest_obs):
    groups = choose_upwind_stations(city_state, latest_obs)
    primary_stations = [build_neighbor_snapshot(item["station_id"], history_frames) for item in groups["primary"]]
    secondary_stations = [build_neighbor_snapshot(item["station_id"], history_frames) for item in groups["secondary"]]
    primary_stations = [item for item in primary_stations if item]
    secondary_stations = [item for item in secondary_stations if item]
    _, core_state = build_zone_station_group(history_frames, city_state, CORE_ZONES)
    gateway_stations, gateway_state = build_zone_station_group(history_frames, city_state, DOWNSLOPE_GATEWAY_ZONES)
    plains_stations, plains_state = build_zone_station_group(history_frames, city_state, PLAINS_SOURCE_ZONES)
    downslope_state = compute_foehn_signal(city_state, gateway_stations, plains_stations, gateway_state, plains_state)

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
        "foehnNorthState": gateway_state,
        "foehnSouthState": plains_state,
        "foehnSignalState": downslope_state,
        "primaryUpwindStations": primary_stations,
        "secondaryUpwindStations": secondary_stations,
        "foehnNorthStations": gateway_stations,
        "foehnSouthStations": plains_stations,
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
        "model_provider": MODEL_PROVIDER,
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
    gateway_neighbors = [sid for sid in active_neighbors if STATION_META[sid]["zone"] in DOWNSLOPE_GATEWAY_ZONES]
    plains_neighbors = [sid for sid in active_neighbors if STATION_META[sid]["zone"] in PLAINS_SOURCE_ZONES]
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

    if city_df.empty:
        add_hard("no_anchor_data", "anchor station has no valid METAR history")
    elif len(city_df) < MIN_ANCHOR_HISTORY_POINTS:
        add_hard("anchor_history_too_short", "anchor station history is too short for intraday trend analysis")
    if len(active_neighbors) < MIN_ACTIVE_NEIGHBORS:
        add_hard("not_enough_neighbors", "not enough nearby observation stations")
    elif len(core_neighbors) < MIN_CORE_NEIGHBORS:
        add_hard("not_enough_core_neighbors", "not enough core plains observation stations")
    if analysis_context["window_status"] == "expired":
        add_hard("outside_valid_window", "outside the recommended daytime heating window")
    if not any(not model_df.empty for model_df in model_dfs.values()):
        add_soft("model_missing", "model layer unavailable")
    if len(gateway_neighbors) < MIN_GATEWAY_NEIGHBORS:
        add_soft("not_enough_gateway_watchers", "not enough Front Range gateway watcher stations")
    if len(plains_neighbors) < MIN_PLAINS_NEIGHBORS:
        add_soft("not_enough_plains_watchers", "not enough eastern plains watcher stations")

    status_codes = hard_block_codes + soft_block_codes
    return {
        "anchor_ok": not city_df.empty and len(city_df) >= MIN_ANCHOR_HISTORY_POINTS,
        "neighbor_count_ok": len(active_neighbors) >= MIN_ACTIVE_NEIGHBORS,
        "core_neighbor_ok": len(core_neighbors) >= MIN_CORE_NEIGHBORS,
        "model_ok": any(not model_df.empty for model_df in model_dfs.values()),
        "time_window_ok": analysis_context["window_status"] != "expired",
        "foehn_north_ok": len(gateway_neighbors) >= MIN_GATEWAY_NEIGHBORS,
        "foehn_south_ok": len(plains_neighbors) >= MIN_PLAINS_NEIGHBORS,
        "active_neighbor_count": len(active_neighbors),
        "active_core_neighbor_count": len(core_neighbors),
        "active_foehn_north_count": len(gateway_neighbors),
        "active_foehn_south_count": len(plains_neighbors),
        "analysis_allowed": not hard_block_codes,
        "foehn_analysis_allowed": not hard_block_codes and len(gateway_neighbors) >= MIN_GATEWAY_NEIGHBORS and len(plains_neighbors) >= MIN_PLAINS_NEIGHBORS,
        "hard_block_codes": hard_block_codes,
        "soft_block_codes": soft_block_codes,
        "status_codes": status_codes,
        "hard_block_reasons": hard_block_reasons,
        "soft_block_reasons": soft_block_reasons,
        "blocking_reasons": hard_block_reasons + soft_block_reasons,
    }


def classify_signal_strength(score):
    if score >= 2:
        return "supportive"
    if score <= -2:
        return "disruptive"
    return "mixed"


def analyze_denver_city_signals(facts, data_sufficiency):
    station = facts["stationState"]
    neighbors = facts["neighborStates"]
    model = facts["modelState"] or {}
    core = neighbors["coreNeighborState"]
    downslope = neighbors["foehnSignalState"]
    if not data_sufficiency["analysis_allowed"]:
        return {"cityType": "high_plains_front_range", "diagnosticLabel": "Denver data insufficient", "chainBias": "insufficient_data", "supportiveSignals": [], "disruptiveSignals": [], "keyMetrics": {"status_codes": data_sufficiency["status_codes"]}, "summary": "Current data is insufficient for a Denver production-grade warming-chain read."}
    score = 0
    supportive = []
    disruptive = []
    if station["warming_rate_1h"] is not None and station["warming_rate_1h"] > 0:
        supportive.append("KDEN is still warming over the last hour, so surface heating is still active.")
        score += 1
    if station["spread_now"] is not None and station["spread_now"] >= 8:
        supportive.append("KDEN has a large temperature-dewpoint spread, leaving room for more dry mixing.")
        score += 1
    if core["temp_delta_mean_vs_city"] is not None and core["temp_delta_mean_vs_city"] >= 0:
        supportive.append("Core plains stations are not cooler than KDEN, so the broader regional background is not holding Denver back.")
        score += 1
    if model.get("model_temp_trend_1h") is not None and model["model_temp_trend_1h"] > 0.5:
        supportive.append("The model still warms over the next hour, which supports more upside for Denver.")
        score += 1
    if station["cloud_code_now"] is not None and station["cloud_code_now"] >= 2:
        disruptive.append("KDEN cloud cover is elevated, so solar support may be fading.")
        score -= 1
    if station["warming_rate_1h"] is not None and station["warming_rate_1h"] < 0:
        disruptive.append("KDEN has already started cooling over the last hour, suggesting the warming chain is decaying.")
        score -= 2
    if core["dewpoint_delta_mean_vs_city"] is not None and core["dewpoint_delta_mean_vs_city"] > 2:
        disruptive.append("Core plains stations are moister than KDEN, hinting that low-level moistening could cap efficient heating.")
        score -= 1
    if downslope["signal"] == "supportive":
        supportive.append("Front Range and plains stations line up with a supportive downslope or Chinook-style bonus.")
        score += 2
    elif downslope["signal"] == "disruptive":
        disruptive.append("The downslope support chain is not confirmed, so Denver should be treated as a more ordinary plains mixing day.")
        score -= 1
    if not data_sufficiency["foehn_analysis_allowed"]:
        disruptive.append("The downslope watcher set is incomplete, so Chinook-style enhancement should not be treated as a high-confidence primary edge.")
    return {"cityType": "high_plains_front_range", "diagnosticLabel": "Denver plains mixing and Front Range downslope diagnostic", "chainBias": classify_signal_strength(score), "supportiveSignals": supportive + downslope["supportiveSignals"][:3], "disruptiveSignals": disruptive + downslope["disruptiveSignals"][:3], "keyMetrics": {"spread_now": station["spread_now"], "warming_rate_1h": station["warming_rate_1h"], "core_temp_delta_mean_vs_city": core["temp_delta_mean_vs_city"], "core_dewpoint_delta_mean_vs_city": core["dewpoint_delta_mean_vs_city"], "foehn_signal": downslope["signal"], "foehn_score": downslope["score"], "foehn_analysis_allowed": data_sufficiency["foehn_analysis_allowed"], "status_codes": data_sufficiency["status_codes"]}, "summary": "These explanation strings are rule-based interpretations built from the facts, not raw observations themselves."}


def build_fact_pack(city_state, neighbor_state, model_state):
    return {"stationState": city_state, "neighborStates": neighbor_state, "modelState": model_state, "modelEnsembleMembers": [] if not model_state else model_state.get("ensemble_members", []), "modelObservationAlignment": compute_model_observation_alignment(city_state, model_state)}


def build_station_reading(sid, obs):
    return {"icao": sid, "name": STATION_META[sid]["name"], "role": STATION_META[sid]["zone"], "source": obs.get("source", "metar"), "temp": to_float(obs.get("temp")), "dewpoint": to_float(obs.get("dewp")), "windDir": parse_wind_dir(obs.get("wdir")), "windSpd": to_float(obs.get("wspd"), 0.0), "wx": obs.get("wxString", ""), "cloudCode": cloud_code(obs.get("clouds", []))}


def build_result():
    history_frames, latest_obs, latest_time, diagnostics = fetch_observation_network()
    city_df = history_frames.get(STATION_ID, pd.DataFrame())
    model_dfs = fetch_model_nowcasts()
    if city_df.empty or latest_time is None:
        return {"error": "Data source failure"}
    city_state = compute_station_state(city_df)
    neighbor_state = compute_neighbor_states(city_state, history_frames, latest_obs)
    per_model_states = {spec["key"]: compute_model_state(model_dfs[spec["key"]], latest_time, spec) for spec in MODEL_SPECS}
    model_state = build_multi_model_state(per_model_states)
    analysis_context = compute_analysis_context(city_state["obs_time"], model_state)
    data_sufficiency = assess_data_sufficiency(city_df, latest_obs, model_dfs, analysis_context)
    facts = build_fact_pack(city_state, neighbor_state, model_state)
    return {"cityKey": CITY_KEY, "cityName": CITY_NAME, "stationId": STATION_ID, "observationNetwork": "metar_mesh", "latestTime": city_state["obs_time"].isoformat(), "analysisContext": analysis_context, "dataSufficiency": data_sufficiency, "recentTrendSeries": {"station": build_recent_trend_series(city_df), "neighborStations": {sid: build_recent_trend_series(history_frames[sid], hours=3, step_minutes=60) for sid in NEARBY_STATIONS if sid in history_frames and not history_frames[sid].empty}}, "facts": facts, "citySpecificAnalysis": analyze_denver_city_signals(facts, data_sufficiency), "stationReadings": [build_station_reading(sid, obs) for sid, obs in latest_obs.items()], "dataSourceDiagnostics": {"anchor_source": "metar", "neighbor_primary_source": "metar", "remote_alpine_source": None, "model_source": MODEL_PROVIDER, "model_sources": [spec["provider"] for spec in MODEL_SPECS], "networkStations": diagnostics}}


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
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    run_analysis(as_json="--json" in sys.argv)
