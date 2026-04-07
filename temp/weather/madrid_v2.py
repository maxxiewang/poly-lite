import json
import math
import sys
import time
from datetime import datetime

import pandas as pd
import pytz
import requests


STATION_ID = "LEMD"
LAT, LON = 40.47, -3.56
TZ = pytz.timezone("Europe/Madrid")

# Keep the same METAR API family as madrid.py, but promote the nearby stations
# into a small "local network" that can be used for wind-relative analysis.
STATION_META = {
    "LEMD": {"name": "Madrid Barajas", "lat": 40.47, "lon": -3.56, "role": "core"},
    "LETO": {"name": "Torrejon", "lat": 40.49, "lon": -3.46, "role": "east"},
    "LEGT": {"name": "Getafe", "lat": 40.30, "lon": -3.72, "role": "south"},
    "LECU": {"name": "Cuatro Vientos", "lat": 40.37, "lon": -3.78, "role": "west"},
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
    return pd.to_datetime(obs_time, unit="s", utc=True).tz_convert(TZ).tz_localize(None)


def to_float(value, default=None):
    try:
        if value in (None, "", "M"):
            return default
        return float(value)
    except (TypeError, ValueError):
        return default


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
    for sid, records in history.items():
        df = pd.DataFrame(records).sort_values("time")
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
        return []

    inflow_bearing = (wind_dir + 180) % 360
    chosen = []
    for sid in NEARBY_STATIONS:
        meta = STATION_META[sid]
        bearing = bearing_degrees(LAT, LON, meta["lat"], meta["lon"])
        diff = angular_diff(inflow_bearing, bearing)
        if diff is not None and diff <= 80 and sid in latest_obs:
            chosen.append((sid, diff))

    chosen.sort(key=lambda item: item[1])
    return [sid for sid, _ in chosen[:2]]


def build_neighbor_snapshot(sid, history_frames):
    df = history_frames.get(sid, pd.DataFrame())
    if df.empty:
        return None

    latest = df.iloc[-1]
    temp_60 = get_value_n_minutes_ago(df, "temp_c", 60)
    dew_now = latest["dewpoint_c"]
    return {
        "station_id": sid,
        "temp_now": latest["temp_c"],
        "dewpoint_now": dew_now,
        "spread_now": None if dew_now is None or pd.isna(dew_now) else latest["temp_c"] - dew_now,
        "temp_trend_60m": None if temp_60 is None else latest["temp_c"] - temp_60,
        "wind_dir_now": latest["wind_dir"],
        "cloud_code_now": latest["cloud_code"],
        "wx_now": latest["wx"],
    }


def compute_upwind_state(madrid_state, history_frames, latest_obs):
    upwind_ids = choose_upwind_stations(madrid_state, latest_obs)
    candidates = [build_neighbor_snapshot(sid, history_frames) for sid in upwind_ids]
    candidates = [item for item in candidates if item]

    fallback_ids = [sid for sid in NEARBY_STATIONS if sid not in upwind_ids]
    fallback = [build_neighbor_snapshot(sid, history_frames) for sid in fallback_ids]
    fallback = [item for item in fallback if item]

    support_group = candidates if candidates else fallback

    if not support_group:
        return {
            "upwind_station_ids": [],
            "upwind_temp_delta": None,
            "upwind_dewpoint_delta": None,
            "upwind_spread_delta": None,
            "upwind_temp_trend_60m": None,
            "upwind_wind_alignment": None,
            "nearby_convective_signal": False,
        }

    mean_temp = sum(item["temp_now"] for item in support_group) / len(support_group)
    dew_values = [item["dewpoint_now"] for item in support_group if item["dewpoint_now"] is not None and not pd.isna(item["dewpoint_now"])]
    mean_dew = sum(dew_values) / len(dew_values) if dew_values else None
    spread_values = [item["spread_now"] for item in support_group if item["spread_now"] is not None]
    mean_spread = sum(spread_values) / len(spread_values) if spread_values else None
    trend_values = [item["temp_trend_60m"] for item in support_group if item["temp_trend_60m"] is not None]
    align_values = []
    for item in support_group:
        diff = angular_diff(item["wind_dir_now"], madrid_state["wind_dir_now"])
        if diff is not None:
            align_values.append(1.0 if diff <= 45 else 0.0)

    convective_signal = any(("TS" in item["wx_now"]) or ("SH" in item["wx_now"]) for item in fallback + support_group)

    return {
        "upwind_station_ids": [item["station_id"] for item in support_group],
        "upwind_temp_delta": mean_temp - madrid_state["temp_now"],
        "upwind_dewpoint_delta": None
        if mean_dew is None or madrid_state["dewpoint_now"] is None or pd.isna(madrid_state["dewpoint_now"])
        else mean_dew - madrid_state["dewpoint_now"],
        "upwind_spread_delta": None if mean_spread is None or madrid_state["spread_now"] is None else mean_spread - madrid_state["spread_now"],
        "upwind_temp_trend_60m": None if not trend_values else sum(trend_values) / len(trend_values),
        "upwind_wind_alignment": None if not align_values else sum(align_values) / len(align_values),
        "nearby_convective_signal": convective_signal,
        "support_group": support_group,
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

    future_max_idx = future_df["temperature_2m"].idxmax()
    peak_row = future_df.loc[future_max_idx]

    temp_trend_1h = model_value_after(1, "temperature_2m") - current_row["temperature_2m"]
    temp_trend_2h = model_value_after(2, "temperature_2m") - current_row["temperature_2m"]
    cloud_change_1h = model_value_after(1, "cloud_cover") - current_row["cloud_cover"]
    radiation_change_1h = model_value_after(1, "radiation") - current_row["radiation"]
    nearest_model_time = current_row["time"]
    model_data_age_hours = float(abs((now_time - nearest_model_time).total_seconds()) / 3600.0)

    return {
        "model_reference_time": nearest_model_time,
        "model_data_age_hours": model_data_age_hours,
        "model_temp_now": float(current_row["temperature_2m"]),
        "model_dewpoint_now": float(current_row["dew_point_2m"]),
        "model_wind_speed_now": float(current_row["wind_speed_10m"]),
        "model_wind_dir_now": to_float(current_row["wind_direction_10m"]),
        "model_cloud_now": float(current_row["cloud_cover"]),
        "model_radiation_now": float(current_row["radiation"]),
        "model_temp_plus1h": float(model_value_after(1, "temperature_2m")),
        "model_temp_plus2h": float(model_value_after(2, "temperature_2m")),
        "model_temp_plus3h": float(model_value_after(3, "temperature_2m")),
        "model_cloud_plus1h": float(model_value_after(1, "cloud_cover")),
        "model_radiation_plus1h": float(model_value_after(1, "radiation")),
        "model_wind_dir_plus1h": to_float(model_value_after(1, "wind_direction_10m")),
        "model_wind_speed_plus1h": float(model_value_after(1, "wind_speed_10m")),
        "model_temp_trend_1h": float(temp_trend_1h),
        "model_temp_trend_2h": float(temp_trend_2h),
        "model_cloud_change_1h": float(cloud_change_1h),
        "model_radiation_change_1h": float(radiation_change_1h),
        "model_wind_shift_risk": angular_diff(to_float(current_row["wind_direction_10m"]), to_float(model_value_after(1, "wind_direction_10m"))),
        "model_wind_speed_change_1h": float(model_value_after(1, "wind_speed_10m") - current_row["wind_speed_10m"]),
        "model_peak_time": peak_row["time"],
        "time_to_model_peak": float((peak_row["time"] - now_time).total_seconds() / 3600.0),
        "remaining_model_warming": float(peak_row["temperature_2m"] - current_row["temperature_2m"]),
    }


def compute_model_observation_alignment(madrid_state, model_state):
    if not model_state:
        return None

    dew_obs = madrid_state["dewpoint_now"]
    return {
        "temp_model_minus_obs": model_state["model_temp_now"] - madrid_state["temp_now"],
        "dewpoint_model_minus_obs": None
        if dew_obs is None or pd.isna(dew_obs)
        else model_state["model_dewpoint_now"] - dew_obs,
        "wind_dir_model_vs_obs_diff": angular_diff(model_state["model_wind_dir_now"], madrid_state["wind_dir_now"]),
        "wind_speed_model_minus_obs": model_state["model_wind_speed_now"] - madrid_state["wind_speed_now"],
        "cloud_model_minus_obs": model_state["model_cloud_now"] - madrid_state["cloud_code_now"] * 33.0,
    }


def build_fact_pack(madrid_state, upwind_state, model_state):
    pack = {
        "stationState": madrid_state,
        "upwindState": upwind_state,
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
    upwind_state = compute_upwind_state(madrid_state, history_frames, latest_obs)
    model_state = compute_model_state(model_df, latest_time)

    return {
        "stationId": STATION_ID,
        "latestTime": madrid_state["obs_time"].isoformat(),
        "facts": build_fact_pack(madrid_state, upwind_state, model_state),
        "stationReadings": [
            {
                "icao": sid,
                "name": STATION_META[sid]["name"],
                "role": STATION_META[sid]["role"],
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
    upwind = facts["upwindState"]
    model = facts["modelState"]
    alignment = facts["modelObservationAlignment"]

    print("=" * 70)
    print("Madrid v2: fact-only heating-chain data")
    print(f"Observation time: {result['latestTime']}")
    print("=" * 70)
    print(f"Current temperature: {station['temp_now']:.1f}C")
    print(f"1h warming rate: {station['warming_rate_1h']:.1f}C/h")
    print(f"Current spread: {station['spread_now']:.1f}C" if station["spread_now"] is not None else "Current spread: N/A")
    print(f"Current max so far: {station['current_max_so_far']:.1f}C")
    print("")
    print(f"Upwind stations: {', '.join(upwind['upwind_station_ids']) if upwind['upwind_station_ids'] else 'None'}")
    print(
        f"Upwind temp delta: {upwind['upwind_temp_delta']:+.1f}C"
        if upwind["upwind_temp_delta"] is not None
        else "Upwind temp delta: N/A"
    )
    print(f"Nearby convective signal: {upwind['nearby_convective_signal']}")
    print("")
    print(f"AROME remaining warming: {model['remaining_model_warming']:+.1f}C")
    print(f"AROME 1h cloud change: {model['model_cloud_change_1h']:+.0f}%")
    print(f"AROME data age: {model['model_data_age_hours']:.2f}h")
    print("")
    print("Model vs observation alignment:")
    print(
        f"Temp diff: {alignment['temp_model_minus_obs']:+.1f}C, "
        f"dewpoint diff: "
        f"{alignment['dewpoint_model_minus_obs']:+.1f}C"
        if alignment and alignment["dewpoint_model_minus_obs"] is not None
        else f"Temp diff: {alignment['temp_model_minus_obs']:+.1f}C"
    )
    print(
        f"Wind dir diff: {alignment['wind_dir_model_vs_obs_diff']}, "
        f"wind speed diff: {alignment['wind_speed_model_minus_obs']:+.1f}"
        if alignment
        else "Alignment: N/A"
    )
    print("=" * 70)


if __name__ == "__main__":
    run_analysis(as_json="--json" in sys.argv)
