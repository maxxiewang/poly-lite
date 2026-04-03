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
            latest_obs_dict[sid] = obs
            
        if sid == STATION_ID:
            temp_c = obs.get('temp')
            time_str = obs.get('obsTime')
            if temp_c is not None and time_str:
                obs_time = pd.to_datetime(time_str, unit='s', utc=True).tz_convert(TZ).tz_localize(None)
                lemd_records.append({'time': obs_time, 'temp_c': float(temp_c), 'minute': obs_time.minute})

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

    model_df = get_arome_forecast()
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

    bias_c = metar_latest_c - model_baseline_c
    capped_bias_c = max(-2.0, min(2.0, bias_c))
    adjustment = capped_bias_c * 0.75 
    calculated_max_c = model_max_c + adjustment

    # 极值锁定 (WU 为准)
    trigger_lock = calculated_max_c < wu_max_c
    final_raw_c = wu_max_c if trigger_lock else calculated_max_c
    settlement_c = oracle_rounding(final_raw_c)

    b_low, b_high = get_universal_bracket(settlement_c)
    safety_margin = calculate_safety_margin(final_raw_c, b_low, b_high)

    # 风险评估
    risk_level, risk_msg = assess_veto_and_risk(safety_margin, latest_obs_dict)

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

        # 构建站点读数
        station_readings = []
        for icao in [STATION_ID] + DEFENSIVE_STATIONS:
            obs = latest_obs_dict.get(icao, {})
            temp = obs.get('temp')
            source = "METAR" if 'rawOb' in obs else "未知"
            station_readings.append({
                "icao": icao,
                "temp": temp if temp is not None else 0,
                "source": source
            })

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
            "sentinelMessage": "哨兵站监测正常" if risk_level == 'GREEN' else risk_msg,
            "dataStale": False,
            "dataAgeMinutes": 0.0,
            "fallbackUsed": False,
            "fallbackSource": None,
            "recentMetars": recent_metars,
            "stationReadings": station_readings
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

        print("\n[ 算法外推 ]")
        print(f" ├─ AROME 基准  : {model_max_c:.1f}°C (@{model_max_time.strftime('%H:%M')})")
        print(f" ├─ 实时残差    : {bias_c:+.2f}°C")
        print(f" └─ 预估结算值  : {settlement_c}°C")

        print("\n[ >>> 交易执行结论 <<< ]")
        print(f" ▶ 目标盘口 : [ {b_low} - {b_high} °C ]")
        print(f" ▶ 安全边际 : {safety_margin:.2f}°C")
        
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