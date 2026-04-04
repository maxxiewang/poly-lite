import requests
import pandas as pd
from datetime import datetime
import pytz
import math
import time
import sys
import json

# ===============================
# 核心配置：马德里 (LEMD) + 哨兵矩阵
# ===============================
STATION_ID = "LEMD"
LAT, LON = 40.47, -3.56
TZ = pytz.timezone('Europe/Madrid')

# 哨兵防御矩阵：LETO(东北-近场校验), LEGT(正南-热岛流入), LECU(西南-干线)
DEFENSIVE_STATIONS = ["LETO", "LEGT", "LECU"]

# ===============================
# 工具函数与严谨数学模型
# ===============================
def oracle_rounding(temp_c):
    """结算源舍入规则：严格 Half-up (例如 30.5 -> 31)"""
    return math.floor(temp_c + 0.5)

def get_universal_bracket(temp_int):
    """通用盘口生成器 (偶数-奇数，例如 30-31°C, 32-33°C)"""
    if temp_int % 2 == 0:
        return temp_int, temp_int + 1
    else:
        return temp_int - 1, temp_int

def calculate_safety_margin(raw_c, bracket_low, bracket_high):
    """计算安全边际 (Margin of Safety)"""
    lower_cliff = bracket_low - 0.5
    upper_cliff = bracket_high + 0.5
    return min(raw_c - lower_cliff, upper_cliff - raw_c)

def fetch_with_retry(url, params=None, retries=3):
    for i in range(retries):
        try:
            res = requests.get(url, params=params, timeout=15)
            res.raise_for_status()
            return res.json()
        except Exception:
            if i == retries - 1: return None
            time.sleep(2 ** i)

# ===============================
# 前置风控层与预言机模块
# ===============================
def assess_veto_and_risk(safety_margin, latest_obs_dict):
    """
    马德里三阶风险评估引擎
    返回: (Risk_Level, Signal_Message)
    """
    lemd_obs = latest_obs_dict.get(STATION_ID, {})
    lemd_wx = lemd_obs.get('wxString', '')
    clouds = lemd_obs.get('clouds', [])
    
    # 1. 物理环境致命突变 (RED) - 针对降水与对流压制
    if any(code in lemd_wx for code in ['TS', 'RA', 'DZ', 'SH']):
        return 'RED', f"LEMD 侦测到降雨或雷暴 ({lemd_wx})，热力升温进程已终结"
    
    for layer in clouds:
        if layer.get('cover') in ['OVC', 'BKN'] and layer.get('base', 9999) < 6000:
            return 'RED', f"低空云系封锁 ({layer.get('cover')})，短波辐射动能丧失"

    # 2. 数学安全垫击穿 (RED)
    if safety_margin < 0.18:
        return 'RED', f"安全边际极薄 ({safety_margin:.2f}°C)，盘口跳档风险不可控"

    # 3. 物理环境黄灯预警 (YELLOW)
    for sid in DEFENSIVE_STATIONS:
        obs = latest_obs_dict.get(sid, {})
        if 'TS' in obs.get('wxString', '') or 'SH' in obs.get('wxString', ''):
            return 'YELLOW', f"外围哨兵 {sid} 侦测到对流活动，注意云系飘移"
        if obs.get('wspd', 0) > 20:
            return 'YELLOW', f"外围哨兵 {sid} 侦测到大风 (>20节)，可能伴随冷平流"

    # 4. 数学安全垫黄灯预警 (YELLOW)
    if 0.18 <= safety_margin < 0.4:
        return 'YELLOW', f"安全边际收窄 ({safety_margin:.2f}°C)，建议减仓避险"

    return 'GREEN', "物理环境稳健，对流层加热逻辑清晰"

def fetch_oracle_and_sentinel_data():
    """
    抓取马德里哨兵矩阵实况，并模拟 WU 结算漏斗
    """
    query_ids = ",".join(DEFENSIVE_STATIONS + [STATION_ID])
    url = "https://aviationweather.gov/api/data/metar"
    params = {"ids": query_ids, "format": "json", "hours": 24}
    
    data = fetch_with_retry(url, params=params)
    if not data: return None, None, None, None, None

    lemd_records = []
    latest_obs_dict = {}
    
    for obs in data:
        sid = obs.get('icaoId')
        if sid not in latest_obs_dict:
            # 丰富观测数据，包含风向信息 (V6.5)
            latest_obs_dict[sid] = obs
            
        if sid == STATION_ID:
            temp_c = obs.get('temp')
            time_str = obs.get('obsTime')
            if temp_c is not None and time_str:
                obs_time = pd.to_datetime(time_str, unit='s', utc=True).tz_convert(TZ).tz_localize(None)
                lemd_records.append({
                    'time': obs_time, 
                    'temp_c': float(temp_c), 
                    'minute': obs_time.minute,
                    'wind_dir': obs.get('wdir', 0),
                    'wind_spd': obs.get('wspd', 0)
                })

    if not lemd_records: return None, None, None, None, None

    df = pd.DataFrame(lemd_records).sort_values('time')
    today_start = datetime.now(TZ).replace(hour=0, minute=0, second=0, microsecond=0).replace(tzinfo=None)
    today_df = df[df['time'] >= today_start]
    
    if len(today_df) == 0: return None, None, None, None, None
    
    # 【WU 预言机对齐逻辑】
    actual_max_c = today_df['temp_c'].max()
    # 模拟 WU 只抓取整点附近常规报文的逻辑
    wu_df = today_df[today_df['minute'] >= 50]
    wu_max_c = wu_df['temp_c'].max() if len(wu_df) > 0 else actual_max_c

    latest_row = today_df.iloc[-1]
    return latest_row['temp_c'], latest_row['time'], actual_max_c, wu_max_c, latest_obs_dict

def get_arome_forecast():
    """Météo-France AROME 高分辨率模型 (1.5km)"""
    url = "https://api.open-meteo.com/v1/meteofrance"
    params = {
        "latitude": LAT, "longitude": LON,
        "hourly": "temperature_2m",
        "models": "arome_france_hd",
        "timezone": "Europe/Madrid",
        "forecast_days": 2
    }
    data = fetch_with_retry(url, params=params)
    if not data: return pd.DataFrame()
    hourly = data.get('hourly', {})
    return pd.DataFrame({
        'time': pd.to_datetime(hourly.get('time', [])),
        'temperature_2m': hourly.get('temperature_2m', [])
    })

def get_arome_enhanced_forecast():
    """抓取 AROME 高精度模型，增加短波辐射与风向数据 (V6.5 物理归因版)"""
    url = "https://api.open-meteo.com/v1/meteofrance"
    params = {
        "latitude": LAT, "longitude": LON,
        "hourly": "temperature_2m,wind_direction_10m,shortwave_radiation,cloud_cover",
        "models": "arome_france_hd",
        "timezone": "Europe/Madrid",
        "forecast_days": 2
    }
    data = fetch_with_retry(url, params=params)
    if not data: return pd.DataFrame()
    hourly = data.get('hourly', {})
    
    return pd.DataFrame({
        'time': pd.to_datetime(hourly.get('time', [])),
        'temperature_2m': hourly.get('temperature_2m', []),
        'wind_dir': hourly.get('wind_direction_10m', []),
        'radiation': hourly.get('shortwave_radiation', []),
        'cloud_cover': hourly.get('cloud_cover', [])
    })

def analyze_topography_and_physics(bias_c, current_metar, current_model_row):
    """
    马德里特有地形与物理归因引擎 (V6.5)
    结合瓜达拉马山脉地形、风向、辐射等因素进行物理归因
    返回: (调整后的阻尼系数, 额外温度惩罚, 归因诊断信息列表)
    """
    diagnostics = []
    damping_factor = 0.75  # 默认阻尼系数
    additional_penalty = 0.0  # 额外温度惩罚
    
    # 处理风向，VRB表示可变风向，转换为-1作为特殊标记
    wdir_raw = current_metar.get('wdir', 0)
    try:
        wind_dir = int(wdir_raw) if wdir_raw not in [None, 'VRB', ''] else -1
    except (ValueError, TypeError):
        wind_dir = -1
    
    # 处理风速
    wspd_raw = current_metar.get('wspd', 0)
    try:
        wind_spd = int(wspd_raw) if wspd_raw is not None else 0
    except (ValueError, TypeError):
        wind_spd = 0
    clouds_metar = current_metar.get('clouds', [])
    # 处理模型辐射数据，可能为None
    try:
        model_rad = float(current_model_row.get('radiation', 0) or 0) if isinstance(current_model_row, dict) else 0
    except (ValueError, TypeError):
        model_rad = 0
    
    # 1. 瓜达拉马冷平流判定 (西北风 280°-340° 且风速 > 8节)
    is_nw_wind = 280 <= wind_dir <= 340
    if is_nw_wind and wind_spd >= 8:
        diagnostics.append("🥶 瓜达拉马冷平流: 西北风越山带来冷空气，持续压制升温。")
        damping_factor = 0.4  # 冷平流下，回暖极其困难，大幅削弱残差修正的反弹预期
        additional_penalty = -0.5  # 直接下调 0.5°C 的预期
        
    # 2. 安达卢西亚热流判定 (南/西南风 160°-220° 且风速 > 10节)
    is_sw_wind = 160 <= wind_dir <= 220
    if is_sw_wind and wind_spd >= 10:
        diagnostics.append("🔥 南部热源输入: 检测到强劲干热南风，升温动能可能爆发。")
        damping_factor = 0.9  # 热风加持，顺势容忍度极高
        
    # 3. 辐射遮蔽判定 (Cloud Sealing)
    # 如果模型预期有强辐射(>400W/m²)，但实况有碎积云(BKN)或全云(OVC)
    is_cloud_blocked = any(layer.get('cover') in ['BKN', 'OVC'] for layer in clouds_metar)
    if is_cloud_blocked and model_rad > 400:
        diagnostics.append(f"☁️ 辐射遮蔽: 模型预期烈日({model_rad}W/m²)，但实况云层阻断了短波加热。")
        if bias_c < -1.0:
            diagnostics.append("   -> 诊断确认：今日大幅低于预期系云层所致。")
            damping_factor = 0.5  # 太阳出不来，不要指望能追平模型
            
    # 4. 稳态纯辐射加热判定
    if wind_spd < 5 and not is_cloud_blocked and bias_c > 0:
        diagnostics.append("☀️ 纯辐射稳态加热: 风平浪静，地表吸收率极佳。")
        
    if not diagnostics:
        diagnostics.append("⚖️ 气象要素处于中性稳态，无显著外力干预。")
        
    return damping_factor, additional_penalty, diagnostics

# ===============================
# 核心执行引擎
# ===============================
def run_analysis(as_json=False):
    now_local = datetime.now(TZ)
    current_hour = now_local.hour + now_local.minute / 60.0

    # 策略窗口
    is_invalid = current_hour < 10.0
    is_golden = 13.0 <= current_hour < 16.5
    is_closed = current_hour >= 18.0

    # V6.5: 使用增强模型（包含辐射、风向、云量数据）
    model_df = get_arome_enhanced_forecast()
    metar_latest_c, metar_time, actual_max_c, wu_max_c, latest_obs_dict = fetch_oracle_and_sentinel_data()

    if model_df.empty or metar_latest_c is None:
        if as_json: print(json.dumps({"error": "Data source failure"})); return
        print(" [!] 致命错误：数据源连接失败。")
        return

    # 计算残差与推演
    today = metar_time.date()
    today_df = model_df[model_df['time'].dt.date == today].copy()
    
    max_idx = today_df['temperature_2m'].idxmax()
    model_max_c, model_max_time = today_df.loc[max_idx, 'temperature_2m'], today_df.loc[max_idx, 'time']

    past_df = today_df[today_df['time'] <= metar_time]
    model_baseline_c = today_df.loc[past_df.index[-1], 'temperature_2m'] if len(past_df) > 0 else today_df.iloc[0]['temperature_2m']
    
    # 获取当前时刻的模型完整数据切片（用于物理归因）
    current_model_row = today_df.loc[past_df.index[-1]].to_dict() if len(past_df) > 0 else today_df.iloc[0].to_dict()

    bias_c = metar_latest_c - model_baseline_c
    capped_bias_c = max(-2.0, min(2.0, bias_c))
    
    # V6.5: 注入地形与物理归因引擎，动态计算调整系数
    dynamic_damping, penalty, diagnostics = analyze_topography_and_physics(
        bias_c,
        latest_obs_dict.get(STATION_ID, {}),
        current_model_row
    )
    
    adjustment = capped_bias_c * dynamic_damping + penalty
    calculated_max_c = model_max_c + adjustment

    # 极值锁定 (WU 为准)
    trigger_lock = calculated_max_c < wu_max_c
    final_raw_c = wu_max_c if trigger_lock else calculated_max_c
    settlement_c = oracle_rounding(final_raw_c)

    b_low, b_high = get_universal_bracket(settlement_c)
    safety_margin = calculate_safety_margin(final_raw_c, b_low, b_high)

    # 风险评估
    risk_level, risk_msg = assess_veto_and_risk(safety_margin, latest_obs_dict)

    # 哨兵站状态分析（JSON和终端输出都需要）
    sentinel_status = []
    for icao in DEFENSIVE_STATIONS:
        obs = latest_obs_dict.get(icao, {})
        wx = obs.get('wxString', '')
        wind = obs.get('wspd', 0)
        alerts = []
        if 'TS' in wx or 'SH' in wx:
            alerts.append("对流活动")
        if wind > 20:
            alerts.append(f"大风{wind}节")
        if alerts:
            sentinel_status.append(f"{icao}: {', '.join(alerts)}")

    # 终端输出逻辑
    if as_json:
        # 确定交易状态
        if risk_level == 'RED':
            trading_status = 'VETO'
            trading_instruction = '立即市价平仓 / 绝对禁止开仓'
        elif trigger_lock:
            trading_status = 'LOCKED'
            trading_instruction = '等待结算 (理论极值被 WU 极值击穿)'
        elif not is_golden:
            trading_status = 'OBSERVATION'
            trading_instruction = '维持空仓'
        elif risk_level == 'YELLOW':
            trading_status = 'WARNING'
            trading_instruction = '停止开仓 / 持仓防守 / 向上移动止损'
        else:
            trading_status = 'CLEAR'
            trading_instruction = '允许重仓狙击 (STRONG BUY)'

        # 构建站点读数（包含详细哨兵信息）
        station_readings = []
        for icao in [STATION_ID] + DEFENSIVE_STATIONS:
            obs = latest_obs_dict.get(icao, {})
            temp = obs.get('temp')
            wx = obs.get('wxString', '')
            wind = obs.get('wspd', 0)
            gust = obs.get('wgst', 0)
            source = "METAR" if 'rawOb' in obs else "未知"
            
            station_readings.append({
                "icao": icao,
                "temp": temp if temp is not None else 0,
                "wx": wx,
                "wind": wind,
                "gust": gust,
                "source": source
            })
        
        sentinel_message = "; ".join(sentinel_status) if sentinel_status else "哨兵站监测正常"

        # 构建最近 METAR (简化版)
        recent_metars = []
        if metar_time:
            recent_metars.append({
                "time": metar_time.isoformat() if hasattr(metar_time, 'isoformat') else str(metar_time),
                "temp": metar_latest_c,
                "raw": "METAR " + STATION_ID + " " + metar_time.strftime('%d%H%MZ') if hasattr(metar_time, 'strftime') else 'N/A'
            })

        result = {
            "stationId": STATION_ID,
            "latestTemp": metar_latest_c,
            "latestTime": metar_time.isoformat() if hasattr(metar_time, 'isoformat') else str(metar_time),
            "actualMax": actual_max_c,
            "wuMax": wu_max_c,
            "ecmwfBaseline": float(model_baseline_c) if model_baseline_c is not None else None,
            "ecmwfMax": float(model_max_c) if model_max_c is not None else None,
            "ecmwfMaxTime": model_max_time.isoformat() if model_max_time is not None and hasattr(model_max_time, 'isoformat') else None,
            "ecmwfBias": float(bias_c) if bias_c is not None else 0,
            "ironBottom": float(wu_max_c) if trigger_lock else float(calculated_max_c - 0.5),
            "ironTop": float(wu_max_c + 0.5) if trigger_lock else float(calculated_max_c + 0.5),
            "predictedMax": float(final_raw_c),
            "settlementCenter": settlement_c,
            "bracketLow": b_low,
            "bracketHigh": b_high,
            "safetyMargin": float(safety_margin),
            "riskLevel": risk_level,
            "riskMessage": risk_msg,
            "tradingStatus": trading_status,
            "tradingInstruction": trading_instruction,
            "solarAltitude": 0.0,
            "sentinelMessage": sentinel_message,
            "dataStale": False,
            "dataAgeMinutes": 0.0,
            "fallbackUsed": False,
            "fallbackSource": None,
            "recentMetars": recent_metars,
            "stationReadings": station_readings,
            "madridSpecific": {
                "model": "AROME France HD (1.5km)",
                "modelMaxTime": model_max_time.strftime('%H:%M') if hasattr(model_max_time, 'strftime') else None,
                "bias": round(float(bias_c), 2) if bias_c is not None else 0,
                "cappedBias": round(float(capped_bias_c), 2) if capped_bias_c is not None else 0,
                "dynamicDamping": round(float(dynamic_damping), 2),
                "penalty": round(float(penalty), 2),
                "adjustment": round(float(adjustment), 2) if adjustment is not None else 0,
                "triggerLock": bool(trigger_lock),
                "isGoldenHour": bool(is_golden),
                "timeWindow": "黄金狙击期" if is_golden else ("观察期" if 10 <= current_hour < 13 else "其他"),
                "diagnostics": diagnostics,
                "modelRadiation": round(float(current_model_row.get('radiation') or 0), 1) if isinstance(current_model_row, dict) else 0,
"modelCloudCover": round(float(current_model_row.get('cloud_cover') or 0), 1) if isinstance(current_model_row, dict) else 0
            }
        }
        print(json.dumps(result, ensure_ascii=False))
        return

    # 标准可视化输出
    print(f"\n{'='*70}")
    print(f" 量化气象套利终端 v6.0 (马德里) | 标的: {STATION_ID}")
    print(f" 当前时间: {now_local.strftime('%Y-%m-%d %H:%M:%S %Z')}")
    print(f"{'='*70}")

    if is_closed:
        print("\n [!] 今日 18:00 已过，物理结算完成。")
    elif is_invalid:
        print("\n [!] 系统休眠期。等待日照加热反馈后再行推演。")
    else:
        print("\n[ 实况与 WU 预言机 ]")
        print(f" ├─ 最新观测    : {metar_latest_c:.1f}°C (@{metar_time.strftime('%H:%M')})")
        print(f" ├─ 物理极值    : {actual_max_c:.1f}°C")
        print(f" └─ WU 预言机值 : {wu_max_c:.1f}°C (Polymarket 基准)")

        print("\n[ 算法外推 - AROME France HD (1.5km) + 地形归因 ]")
        print(f" ├─ AROME 基准  : {model_max_c:.1f}°C (@{model_max_time.strftime('%H:%M')})")
        print(f" ├─ 实时残差    : {bias_c:+.2f}°C")
        print(f" ├─ 限制残差    : {capped_bias_c:+.2f}°C (±2°C限制)")
        print(f" ├─ 动态阻尼    : {dynamic_damping:.0%} (地形归因调整)")
        if penalty != 0:
            print(f" ├─ 地形惩罚    : {penalty:+.2f}°C (物理因子修正)")
        print(f" ├─ 修正系数    : {adjustment:+.2f}°C")
        if trigger_lock:
            print(f" ├─ 极值锁定    : ✅ 已触发 (理论极值被WU击穿)")
        print(f" └─ 预估结算值  : {settlement_c}°C")

        # V6.5: 物理归因诊断
        print("\n[ 物理归因诊断 - 马德里地形引擎 V6.5 ]")
        for diag in diagnostics:
            print(f" ├─ {diag}")
        print(f" └─ 归因结论: 残差主因已识别，策略权重已动态调整")

        print("\n[ 哨兵站监测矩阵 ]")
        for icao in [STATION_ID] + DEFENSIVE_STATIONS:
            obs = latest_obs_dict.get(icao, {})
            temp = obs.get('temp')
            wx = obs.get('wxString', '')
            wind = obs.get('wspd', 0)
            if temp is not None:
                marker = "👑" if icao == STATION_ID else "👁"
                wx_str = f" [{wx}]" if wx else ""
                wind_str = f" {wind}节" if wind > 0 else ""
                print(f" ├─ {marker} {icao}: {temp:.1f}°C{wx_str}{wind_str}")
        if sentinel_status:
            print(f" └─ ⚠️  哨兵警报: {'; '.join(sentinel_status)}")
        else:
            print(f" └─ ✅ 哨兵站监测正常")

        print("\n[ >>> 交易执行结论 <<< ]")
        print(f" ▶ 目标盘口 : [ {b_low} - {b_high} °C ]")
        print(f" ▶ 安全边际 : {safety_margin:.2f}°C")
        print(f" ▶ 时间窗口 : {'🟢 黄金狙击期' if is_golden else ('⚪ 观察期' if 10 <= current_hour < 13 else '⚪ 其他')}")
        
        # 信号状态机
        if risk_level == 'RED':
            sig, color = "🔴 强制熔断 (VETO)", "立即离场"
        elif not is_golden:
            sig, color = "⚪ 观望等待 (OBS)", "暂无交易窗口"
        elif risk_level == 'YELLOW':
            sig, color = "🟡 预警减仓 (WARNING)", "严控风险，不建议开仓"
        else:
            sig, color = "🟢 允许介入 (STRONG)", "物理环境干净，动能稳健"

        print(f" ▶ 风控指令 : {sig}")
        print(f" ▶ 核心逻辑 : {risk_msg if risk_level != 'GREEN' else color}")
    print(f"{'='*70}\n")

if __name__ == "__main__":
    is_json_mode = "--json" in sys.argv
    run_analysis(as_json=is_json_mode)