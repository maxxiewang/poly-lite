import argparse
import json
import math
import os
import sys
import time
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pandas as pd
import requests


CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)


CITY_KEY = "beijing"
CITY_NAME = "Beijing"
ANCHOR_ID = "WTX_CH101010100"
ANCHOR_NAME = "Beijing"
LAT, LON = 39.9042, 116.4074
TZ_NAME = "Asia/Shanghai"
TZ = ZoneInfo(TZ_NAME)
MODEL_ENDPOINT = "https://api.open-meteo.com/v1/forecast"
GEOVIS_ENDPOINT = "https://api.open.geovisearth.com/v2/cn/area/professional"
GEOVIS_TOKEN = "1773b5754a36d8f057b2d284bd8030e2"
CODEBOOK_PATH = Path(__file__).resolve().parents[2] / "docs" / "维天信天气全国市区县代码表V2.0.xlsx"
DEGRADE_HOUR = 15.5
STOP_HOUR = 17.0
MIN_ACTIVE_DISTRICTS = 7

DISTRICT_LAYOUT = {
    "urban_core": ["北京", "朝阳", "东城", "西城", "丰台"],
    "east_plain": ["通州", "顺义", "平谷"],
    "south_plain": ["大兴"],
    "north_outer": ["昌平", "密云"],
    "mountain_front": ["门头沟", "房山", "延庆"],
}

DISTRICT_META = {
    "北京": {"zone": "urban_core", "priority": 10},
    "朝阳": {"zone": "urban_core", "priority": 9},
    "东城": {"zone": "urban_core", "priority": 8},
    "西城": {"zone": "urban_core", "priority": 8},
    "丰台": {"zone": "urban_core", "priority": 8},
    "通州": {"zone": "east_plain", "priority": 9},
    "顺义": {"zone": "east_plain", "priority": 8},
    "平谷": {"zone": "east_plain", "priority": 7},
    "大兴": {"zone": "south_plain", "priority": 9},
    "昌平": {"zone": "north_outer", "priority": 7},
    "密云": {"zone": "north_outer", "priority": 7},
    "门头沟": {"zone": "mountain_front", "priority": 8},
    "房山": {"zone": "mountain_front", "priority": 8},
    "延庆": {"zone": "mountain_front", "priority": 9},
}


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


def to_float(value, default=None):
    try:
        if value in (None, "", "M"):
            return default
        return float(value)
    except (TypeError, ValueError):
        return default


def angular_diff(a, b):
    if a is None or b is None or pd.isna(a) or pd.isna(b):
        return None
    diff = abs(float(a) - float(b)) % 360
    return min(diff, 360 - diff)


def cloud_code_from_pct(value):
    cover = to_float(value)
    if cover is None:
        return None
    if cover >= 87:
        return 3
    if cover >= 60:
        return 2
    if cover >= 20:
        return 1
    return 0


def parse_local_timestamp(value):
    if not value:
        return None
    try:
        return pd.Timestamp(datetime.strptime(str(value), "%Y%m%d%H%M%S").replace(tzinfo=None))
    except ValueError:
        return None


def load_codebook(path):
    df = pd.read_excel(path)
    wanted = list(DISTRICT_META.keys())
    subset = df[(df["省区"] == "北京市") & (df["区县"].isin(wanted))].copy()
    subset = subset[["城市编码", "区县"]].drop_duplicates().sort_values("城市编码")
    return subset.reset_index(drop=True)


def fetch_geovis_snapshot(area_code):
    return fetch_with_retry(GEOVIS_ENDPOINT, params={"token": GEOVIS_TOKEN, "location": area_code})


def fetch_beijing_snapshots():
    codebook = load_codebook(CODEBOOK_PATH)
    rows = []
    obs_map = {}
    latest_times = []
    for item in codebook.to_dict("records"):
        payload = fetch_geovis_snapshot(item["城市编码"])
        if not payload or payload.get("status") != 0:
            continue
        result = payload.get("result", {})
        obs_time = parse_local_timestamp(payload.get("date", {}).get("time"))
        if obs_time is not None:
            latest_times.append(obs_time)
        district = item["区县"]
        row = {
            "district": district,
            "area_code": item["城市编码"],
            "obs_time": obs_time,
            "temp_c": to_float(result.get("tem")),
            "dewpoint_c": to_float(result.get("dp_tem")),
            "rh": to_float(result.get("rh")),
            "wind_dir": to_float(result.get("wd")),
            "wind_spd": to_float(result.get("ws")),
            "wind_gust": to_float(result.get("gust_speed")),
            "cloud_cover": to_float(result.get("cloud_cover")),
            "cloud_code": cloud_code_from_pct(result.get("cloud_cover")),
            "pressure_hpa": to_float(result.get("prs")),
            "radiation": to_float(result.get("rad")),
            "precip_1h": to_float(result.get("pre_1h"), 0.0),
            "precip_3h": to_float(result.get("pre_3h"), 0.0),
            "precip_6h": to_float(result.get("pre_6h"), 0.0),
            "vis_m": to_float(result.get("vis")),
            "weather": result.get("wp"),
            "real_temp_c": to_float(result.get("real_tem")),
            "temp_1h_max": to_float(result.get("tem_1h_max")),
            "temp_1h_max_time": parse_local_timestamp(result.get("tem_1h_max_time")),
            "temp_24h_change": to_float(result.get("tem_24h_chg")),
            "pressure_3h_change": to_float(result.get("prs_3h_chg")),
            "pressure_24h_change": to_float(result.get("prs_24h_chg")),
            "uv_level": to_float(result.get("uv_level")),
        }
        rows.append(row)
        obs_map[district] = row
    latest_time = max(latest_times) if latest_times else None
    return rows, obs_map, latest_time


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


def compute_analysis_context(latest_time, model_state):
    hour_decimal = latest_time.hour + latest_time.minute / 60.0
    if hour_decimal >= STOP_HOUR:
        window_status = "expired"
        mode = "late_day"
        note = "当前已接近或进入北京白天升温尾声，后续继续刷高判断应明显降权。"
    elif hour_decimal >= DEGRADE_HOUR:
        window_status = "degraded"
        mode = "late_day"
        note = "当前处于北京升温链路尾段，仍可参考，但更要警惕是否接近见顶。"
    elif hour_decimal >= 8.0:
        window_status = "optimal"
        mode = "daytime_heating"
        note = "当前处于北京白天升温链路的主要分析窗口。"
    else:
        window_status = "pre_window"
        mode = "early_day"
        note = "当前尚偏早，北京地面加热和混合层发展还没有完全展开。"
    return {
        "local_time": latest_time,
        "window_status": window_status,
        "analysis_mode": mode,
        "degrade_after_hour": DEGRADE_HOUR,
        "stop_after_hour": STOP_HOUR,
        "hours_to_model_peak": None if not model_state else model_state["time_to_model_peak"],
        "note": note,
        "anchor_station": ANCHOR_ID,
    }


def compute_city_state(anchor_row):
    temp_now = anchor_row["temp_c"]
    dew_now = anchor_row["dewpoint_c"]
    spread_now = None if temp_now is None or dew_now is None else temp_now - dew_now
    temp_1h_max = anchor_row["temp_1h_max"]
    recent_peak_gap = None if temp_now is None or temp_1h_max is None else temp_1h_max - temp_now
    return {
        "obs_time": anchor_row["obs_time"],
        "temp_now": temp_now,
        "dewpoint_now": dew_now,
        "spread_now": spread_now,
        "wind_dir_now": anchor_row["wind_dir"],
        "wind_speed_now": anchor_row["wind_spd"],
        "wind_gust_now": anchor_row["wind_gust"],
        "cloud_cover_now": anchor_row["cloud_cover"],
        "cloud_code_now": anchor_row["cloud_code"],
        "pressure_now": anchor_row["pressure_hpa"],
        "radiation_now": anchor_row["radiation"],
        "precip_1h_now": anchor_row["precip_1h"],
        "vis_now": anchor_row["vis_m"],
        "wx_now": anchor_row["weather"],
        "current_max_recent_1h": temp_1h_max,
        "current_vs_recent_1h_peak_gap": recent_peak_gap,
        "temp_24h_change": anchor_row["temp_24h_change"],
        "pressure_3h_change": anchor_row["pressure_3h_change"],
        "pressure_24h_change": anchor_row["pressure_24h_change"],
        "uv_level": anchor_row["uv_level"],
    }


def build_neighbor_snapshot(row, city_state):
    spread_now = None if row["temp_c"] is None or row["dewpoint_c"] is None else row["temp_c"] - row["dewpoint_c"]
    return {
        "station_id": row["district"],
        "name": row["district"],
        "zone": DISTRICT_META[row["district"]]["zone"],
        "temp_now": row["temp_c"],
        "dewpoint_now": row["dewpoint_c"],
        "spread_now": spread_now,
        "wind_dir_now": row["wind_dir"],
        "wind_spd_now": row["wind_spd"],
        "wind_gust_now": row["wind_gust"],
        "cloud_cover_now": row["cloud_cover"],
        "cloud_code_now": row["cloud_code"],
        "radiation_now": row["radiation"],
        "precip_1h_now": row["precip_1h"],
        "vis_now": row["vis_m"],
        "wx_now": row["weather"],
        "temp_delta_vs_city": None if row["temp_c"] is None or city_state["temp_now"] is None else row["temp_c"] - city_state["temp_now"],
        "dewpoint_delta_vs_city": None if row["dewpoint_c"] is None or city_state["dewpoint_now"] is None else row["dewpoint_c"] - city_state["dewpoint_now"],
        "spread_delta_vs_city": None if spread_now is None or city_state["spread_now"] is None else spread_now - city_state["spread_now"],
    }


def summarize_station_group(stations, city_state):
    if not stations:
        return {
            "station_ids": [],
            "station_count": 0,
            "temp_mean": None,
            "temp_delta_mean_vs_city": None,
            "dewpoint_mean": None,
            "dewpoint_delta_mean_vs_city": None,
            "spread_mean": None,
            "spread_delta_mean_vs_city": None,
            "wind_alignment_mean": None,
            "cloud_cover_mean": None,
            "cloud_cover_max": None,
            "radiation_mean": None,
            "precip_1h_mean": None,
            "vis_mean": None,
            "wx_codes_present": [],
        }
    temps = [item["temp_now"] for item in stations if item["temp_now"] is not None]
    dews = [item["dewpoint_now"] for item in stations if item["dewpoint_now"] is not None]
    spreads = [item["spread_now"] for item in stations if item["spread_now"] is not None]
    clouds = [item["cloud_cover_now"] for item in stations if item["cloud_cover_now"] is not None]
    radiation = [item["radiation_now"] for item in stations if item["radiation_now"] is not None]
    precip = [item["precip_1h_now"] for item in stations if item["precip_1h_now"] is not None]
    vis = [item["vis_now"] for item in stations if item["vis_now"] is not None]
    alignments = []
    for item in stations:
        diff = angular_diff(item["wind_dir_now"], city_state["wind_dir_now"])
        if diff is not None:
            alignments.append(diff)
    mean_temp = sum(temps) / len(temps) if temps else None
    mean_dew = sum(dews) / len(dews) if dews else None
    mean_spread = sum(spreads) / len(spreads) if spreads else None
    return {
        "station_ids": [item["station_id"] for item in stations],
        "station_count": len(stations),
        "temp_mean": mean_temp,
        "temp_delta_mean_vs_city": None if mean_temp is None or city_state["temp_now"] is None else mean_temp - city_state["temp_now"],
        "dewpoint_mean": mean_dew,
        "dewpoint_delta_mean_vs_city": None if mean_dew is None or city_state["dewpoint_now"] is None else mean_dew - city_state["dewpoint_now"],
        "spread_mean": mean_spread,
        "spread_delta_mean_vs_city": None if mean_spread is None or city_state["spread_now"] is None else mean_spread - city_state["spread_now"],
        "wind_alignment_mean": None if not alignments else sum(alignments) / len(alignments),
        "cloud_cover_mean": None if not clouds else sum(clouds) / len(clouds),
        "cloud_cover_max": None if not clouds else max(clouds),
        "radiation_mean": None if not radiation else sum(radiation) / len(radiation),
        "precip_1h_mean": None if not precip else sum(precip) / len(precip),
        "vis_mean": None if not vis else sum(vis) / len(vis),
        "wx_codes_present": sorted({item["wx_now"] for item in stations if item["wx_now"]}),
    }


def compute_neighbor_states(city_state, rows):
    snapshots = {row["district"]: build_neighbor_snapshot(row, city_state) for row in rows if row["district"] != "北京"}
    grouped = {}
    for zone_name, districts in DISTRICT_LAYOUT.items():
        zone_stations = [snapshots[district] for district in districts if district in snapshots]
        grouped[zone_name] = {
            "stations": zone_stations,
            "state": summarize_station_group(zone_stations, city_state),
        }
    plain_stations = grouped["east_plain"]["stations"] + grouped["south_plain"]["stations"]
    plain_state = summarize_station_group(plain_stations, city_state)
    return {
        "urbanCoreState": grouped["urban_core"]["state"],
        "eastPlainState": grouped["east_plain"]["state"],
        "southPlainState": grouped["south_plain"]["state"],
        "northOuterState": grouped["north_outer"]["state"],
        "mountainFrontState": grouped["mountain_front"]["state"],
        "plainCompositeState": plain_state,
        "urbanCoreStations": grouped["urban_core"]["stations"],
        "eastPlainStations": grouped["east_plain"]["stations"],
        "southPlainStations": grouped["south_plain"]["stations"],
        "northOuterStations": grouped["north_outer"]["stations"],
        "mountainFrontStations": grouped["mountain_front"]["stations"],
    }


def select_row_at_or_before(df, target_time):
    subset = df[df["time"] <= target_time]
    if subset.empty:
        return None
    return subset.iloc[-1]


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
        "model_temp_now": to_float(current_row["temperature_2m"]),
        "model_dewpoint_now": to_float(current_row["dew_point_2m"]),
        "model_wind_speed_now": to_float(current_row["wind_speed_10m"]),
        "model_wind_dir_now": to_float(current_row["wind_direction_10m"]),
        "model_cloud_now": to_float(current_row["cloud_cover"]),
        "model_radiation_now": to_float(current_row["radiation"]),
        "model_temp_plus1h": to_float(model_value_after(1, "temperature_2m")),
        "model_temp_plus2h": to_float(model_value_after(2, "temperature_2m")),
        "model_temp_trend_1h": safe_delta(current_row["temperature_2m"], model_value_after(1, "temperature_2m")),
        "model_temp_trend_2h": safe_delta(current_row["temperature_2m"], model_value_after(2, "temperature_2m")),
        "model_cloud_change_1h": safe_delta(current_row["cloud_cover"], model_value_after(1, "cloud_cover")),
        "model_radiation_change_1h": safe_delta(current_row["radiation"], model_value_after(1, "radiation")),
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
        "cloud_model_minus_obs": safe_diff(model_state["model_cloud_now"], city_state["cloud_cover_now"]),
    }


def assess_data_sufficiency(rows, model_df, analysis_context):
    active_count = len(rows)
    time_window_ok = analysis_context["window_status"] != "expired"
    model_ok = not model_df.empty
    hard_block_codes = []
    soft_block_codes = []

    if active_count < MIN_ACTIVE_DISTRICTS:
        hard_block_codes.append("not_enough_districts")
    if not time_window_ok:
        hard_block_codes.append("outside_valid_window")
    if not model_ok:
        soft_block_codes.append("model_missing")

    return {
        "district_count_ok": active_count >= MIN_ACTIVE_DISTRICTS,
        "time_window_ok": time_window_ok,
        "model_ok": model_ok,
        "active_district_count": active_count,
        "analysis_allowed": not hard_block_codes,
        "hard_block_codes": hard_block_codes,
        "soft_block_codes": soft_block_codes,
        "status_codes": hard_block_codes + soft_block_codes,
    }


def classify_signal_strength(score):
    if score >= 2:
        return "supportive"
    if score <= -2:
        return "disruptive"
    return "mixed"


def analyze_beijing_city_signals(facts, data_sufficiency):
    if not data_sufficiency["analysis_allowed"]:
        return {
            "cityType": "district_fusion_plain_mountain_edge",
            "diagnosticLabel": "北京区县融合实况数据不足",
            "chainBias": "insufficient_data",
            "supportiveSignals": [],
            "disruptiveSignals": [],
            "keyMetrics": {"status_codes": data_sufficiency["status_codes"]},
            "summary": "当前数据不足以支持北京区县级升温链判断。",
        }
    station = facts["stationState"]
    neighbors = facts["neighborStates"]
    model = facts["modelState"] or {}
    plain = neighbors["plainCompositeState"]
    mountain = neighbors["mountainFrontState"]
    score = 0
    supportive = []
    disruptive = []

    if station["spread_now"] is not None and station["spread_now"] >= 3:
        supportive.append("北京主城区当前温露差仍有一定空间，说明近地层未完全湿封。")
        score += 1
    if station["radiation_now"] is not None and station["radiation_now"] >= 180:
        supportive.append("当前短波辐射仍在，白天地面加热未完全熄火。")
        score += 1
    if plain["temp_delta_mean_vs_city"] is not None and plain["temp_delta_mean_vs_city"] >= 0.3:
        supportive.append("东南/南部平原区整体不比北京城区更冷，外围背景对继续抬温并不拖后腿。")
        score += 1
    if plain["spread_delta_mean_vs_city"] is not None and plain["spread_delta_mean_vs_city"] >= 0.5:
        supportive.append("东南/南部平原区整体更干，说明低层混合背景相对有利。")
        score += 1
    if model.get("remaining_model_warming") is not None and model["remaining_model_warming"] > 0.5:
        supportive.append("模式仍给出后续升温空间，日内峰值可能还未完全出现。")
        score += 1

    if station["cloud_cover_now"] is not None and station["cloud_cover_now"] >= 90:
        disruptive.append("北京主城区云量很高，辐射增温效率受到压制。")
        score -= 1
    if station["precip_1h_now"] is not None and station["precip_1h_now"] > 0:
        disruptive.append("北京主城区过去1小时出现降水，对继续刷高明显不利。")
        score -= 2
    if mountain["temp_delta_mean_vs_city"] is not None and mountain["temp_delta_mean_vs_city"] <= -1.0:
        disruptive.append("西北山前区整体更冷，说明山前冷湿背景对城区继续冲高不友好。")
        score -= 1
    if mountain["cloud_cover_mean"] is not None and mountain["cloud_cover_mean"] >= 95:
        disruptive.append("山前区云量偏高，地形侧抑制信号较重。")
        score -= 1
    if model.get("model_temp_trend_1h") is not None and model["model_temp_trend_1h"] < 0:
        disruptive.append("模式未来1小时转为降温，链路接近见顶的风险上升。")
        score -= 1

    return {
        "cityType": "district_fusion_plain_mountain_edge",
        "diagnosticLabel": "北京区县融合实况升温链诊断",
        "chainBias": classify_signal_strength(score),
        "supportiveSignals": supportive,
        "disruptiveSignals": disruptive,
        "keyMetrics": {
            "spread_now": station["spread_now"],
            "radiation_now": station["radiation_now"],
            "cloud_cover_now": station["cloud_cover_now"],
            "precip_1h_now": station["precip_1h_now"],
            "plain_temp_delta_mean_vs_city": plain["temp_delta_mean_vs_city"],
            "plain_spread_delta_mean_vs_city": plain["spread_delta_mean_vs_city"],
            "mountain_temp_delta_mean_vs_city": mountain["temp_delta_mean_vs_city"],
            "remaining_model_warming": model.get("remaining_model_warming"),
        },
        "summary": "这些中文字段属于程序基于区县级融合实况和模式约束做的规则化解释，不是原始观测站报文本身。",
    }


def build_fact_pack(city_state, neighbor_state, model_state):
    return {
        "stationState": city_state,
        "neighborStates": neighbor_state,
        "modelState": model_state,
        "modelObservationAlignment": compute_model_observation_alignment(city_state, model_state),
    }


def build_result():
    rows, obs_map, latest_time = fetch_beijing_snapshots()
    anchor_row = obs_map.get("北京")
    model_df = fetch_model_nowcast()
    if not rows or anchor_row is None or latest_time is None:
        return {"error": "Data source failure"}

    city_state = compute_city_state(anchor_row)
    neighbor_state = compute_neighbor_states(city_state, rows)
    model_state = compute_model_state(model_df, latest_time)
    analysis_context = compute_analysis_context(latest_time, model_state)
    data_sufficiency = assess_data_sufficiency(rows, model_df, analysis_context)
    facts = build_fact_pack(city_state, neighbor_state, model_state)

    return {
        "cityKey": CITY_KEY,
        "cityName": CITY_NAME,
        "stationId": ANCHOR_ID,
        "observationNetwork": "geovis_area_professional",
        "latestTime": latest_time.isoformat(),
        "analysisContext": analysis_context,
        "dataSufficiency": data_sufficiency,
        "facts": facts,
        "citySpecificAnalysis": analyze_beijing_city_signals(facts, data_sufficiency),
        "districtReadings": rows,
        "dataSourceDiagnostics": {
            "anchor_source": "geovis_area_professional",
            "neighbor_primary_source": "geovis_area_professional",
            "model_source": "open-meteo_forecast",
            "district_count": len(rows),
            "district_layout": DISTRICT_LAYOUT,
        },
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
    model = result["facts"]["modelState"] or {}
    city_specific = result["citySpecificAnalysis"]
    context = result["analysisContext"]
    suff = result["dataSufficiency"]

    print("=" * 76)
    print("Beijing Geovis v1：区县 30 要素升温事实包")
    print(f"观测时间：{result['latestTime']}")
    print(f"分析窗口：{context['window_status']} | {context['note']}")
    print(f"有效区县数：{suff['active_district_count']} | 是否允许分析：{suff['analysis_allowed']}")
    print("=" * 76)
    print(f"北京当前温度：{fmt_num(station['temp_now'], '.1f', 'C')}")
    print(f"当前露点：{fmt_num(station['dewpoint_now'], '.1f', 'C')}")
    print(f"当前温露差：{fmt_num(station['spread_now'], '.1f', 'C')}")
    print(f"当前云量：{fmt_num(station['cloud_cover_now'], '.0f', '%')}")
    print(f"当前辐射：{fmt_num(station['radiation_now'], '.1f', 'W/㎡')}")
    print(f"过去1小时降水：{fmt_num(station['precip_1h_now'], '.1f', 'mm')}")
    print(f"距近1小时最高温差：{fmt_num(station['current_vs_recent_1h_peak_gap'], '.1f', 'C')}")
    print("")
    plain = neighbors["plainCompositeState"]
    mountain = neighbors["mountainFrontState"]
    print(f"平原复合区：{', '.join(plain['station_ids']) if plain['station_ids'] else '无'}")
    print(f"平原区相对北京温差：{fmt_num(plain['temp_delta_mean_vs_city'], '+.1f', 'C')}")
    print(f"平原区相对北京温露差：{fmt_num(plain['spread_delta_mean_vs_city'], '+.1f', 'C')}")
    print(f"山前区：{', '.join(mountain['station_ids']) if mountain['station_ids'] else '无'}")
    print(f"山前区相对北京温差：{fmt_num(mountain['temp_delta_mean_vs_city'], '+.1f', 'C')}")
    print(f"山前区平均云量：{fmt_num(mountain['cloud_cover_mean'], '.0f', '%')}")
    print("")
    print(f"模式剩余升温空间：{fmt_num(model.get('remaining_model_warming'), '+.1f', 'C')}")
    print(f"模式1小时趋势：{fmt_num(model.get('model_temp_trend_1h'), '+.1f', 'C')}")
    print(f"北京特化诊断：{city_specific['chainBias']}")
    for line in city_specific["supportiveSignals"][:3]:
        print(f"  + {line}")
    for line in city_specific["disruptiveSignals"][:3]:
        print(f"  - {line}")


def main():
    parser = argparse.ArgumentParser(description="Beijing district-level 30-element warming-chain prototype.")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    run_analysis(as_json=args.json)


if __name__ == "__main__":
    main()
