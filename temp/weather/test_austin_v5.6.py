#!/usr/bin/env python3
"""
Austin V5.6 全功能测试脚本
- 所有接口正常调用
- 时间窗和风控用打印提醒，不提前熔断
- 验证数据对齐和逻辑正确性
"""
import requests
import pandas as pd
from datetime import datetime, timedelta
import pytz
import math
import time

# ===============================
# 核心配置
# ===============================
STATION_ID = "KAUS"
LAT, LON = 30.19, -97.67
TZ = pytz.timezone('America/Chicago')
DEFENSIVE_STATIONS = ["KGTU", "KRYW", "KHYI"]

# ===============================
# 工具函数
# ===============================
def c_to_f(c):
    return (c * 9/5) + 32

def noaa_rounding(temp_f):
    return math.floor(temp_f + 0.5)

def get_universal_bracket(temp_int):
    if temp_int % 2 == 0:
        return temp_int, temp_int + 1
    else:
        return temp_int - 1, temp_int

def calculate_safety_margin(raw_f, bracket_low, bracket_high):
    lower_cliff = bracket_low - 0.5
    upper_cliff = bracket_high + 0.5
    return min(raw_f - lower_cliff, upper_cliff - raw_f)

def fetch_with_retry(url, params=None, headers=None, retries=3):
    for i in range(retries):
        try:
            res = requests.get(url, params=params, headers=headers, timeout=10)
            res.raise_for_status()
            return res.json()
        except Exception as e:
            print(f"    [请求重试 {i+1}/{retries}] {e}")
            if i == retries - 1:
                return None
            time.sleep(2 ** i)

# ===============================
# 风控评估引擎
# ===============================
def assess_veto_and_risk(safety_margin, latest_obs_dict):
    """三阶风险评估引擎"""
    kaus_obs = latest_obs_dict.get(STATION_ID, {})
    kaus_wx = kaus_obs.get('wxString', '')
    clouds = kaus_obs.get('clouds', [])
    
    # RED 级别
    if 'TS' in kaus_wx:
        return 'RED', "机场遭受雷暴直击，物理加热盘口崩溃"
    
    for layer in clouds:
        if layer.get('cover') == 'OVC':
            return 'RED', "天空完全被阴云封锁 (OVC)，短波辐射动能归零"

    if safety_margin < 0.3:
        return 'RED', f"安全边际极薄 ({safety_margin:.2f}°F)，盘口跳档风险不可控"

    # YELLOW 级别
    for sid in DEFENSIVE_STATIONS:
        obs = latest_obs_dict.get(sid, {})
        if 'TS' in obs.get('wxString', '') or 'VCTS' in obs.get('wxString', ''):
            return 'YELLOW', f"外围哨兵 {sid} 侦测到雷暴活动，阵风锋可能正在逼近"
        if obs.get('wgst', 0) > 25:
            return 'YELLOW', f"外围哨兵 {sid} 侦测到异常破坏性阵风 (>25节)"
            
    is_cloudy = any(layer.get('cover') == 'BKN' for layer in clouds)
    if is_cloudy:
        return 'YELLOW', "本地侦测到较多云层遮挡 (BKN)，升温效率衰减中"

    if 0.3 <= safety_margin < 0.7:
        return 'YELLOW', f"安全边际收窄 ({safety_margin:.2f}°F)，容错率降低，建议减仓"

    return 'GREEN', "物理环境干净，安全边际充足，动能稳健"

# ===============================
# 数据获取
# ===============================
def fetch_oracle_and_sentinel_data():
    """获取哨兵矩阵和WU预言机数据"""
    query_ids = ",".join(DEFENSIVE_STATIONS + [STATION_ID])
    url = "https://aviationweather.gov/api/data/metar"
    params = {"ids": query_ids, "format": "json", "hours": 24}
    
    print(f"\n[数据获取] 请求 METAR 数据: {url}")
    print(f"    站点: {query_ids}")
    
    data = fetch_with_retry(url, params=params)
    if not data:
        print("    [错误] METAR 数据获取失败")
        return None, None, None, None, None

    print(f"    [成功] 获取 {len(data)} 条观测记录")

    kaus_records = []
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
                kaus_records.append({
                    'time': obs_time, 
                    'temp_c': float(temp_c), 
                    'minute': obs_time.minute
                })

    if not kaus_records:
        print("    [错误] KAUS 记录为空")
        return None, None, None, None, None

    df = pd.DataFrame(kaus_records).sort_values('time')
    today_start = datetime.now(TZ).replace(hour=0, minute=0, second=0, microsecond=0).replace(tzinfo=None)
    today_df = df[df['time'] >= today_start]
    
    if len(today_df) == 0:
        print("    [错误] 今日无数据")
        return None, None, None, None, None
    
    actual_today_max_c = today_df['temp_c'].max()
    wu_df = today_df[today_df['minute'] >= 50]
    wu_today_max_c = wu_df['temp_c'].max() if len(wu_df) > 0 else actual_today_max_c

    latest_row = today_df.iloc[-1]
    
    print(f"    [数据] 最新观测: {latest_row['temp_c']:.1f}°C @ {latest_row['time'].strftime('%H:%M')}")
    print(f"    [数据] 物理极值: {actual_today_max_c:.1f}°C")
    print(f"    [数据] WU 极值: {wu_today_max_c:.1f}°C")
    
    return latest_row['temp_c'], latest_row['time'], actual_today_max_c, wu_today_max_c, latest_obs_dict

def get_hrrr_forecast():
    """获取 HRRR 预报数据"""
    url = "https://api.open-meteo.com/v1/forecast"
    params = {
        "latitude": LAT, "longitude": LON,
        "hourly": "temperature_2m",
        "models": "ncep_hrrr_conus",
        "timezone": "America/Chicago",
        "forecast_days": 2
    }
    
    print(f"\n[数据获取] 请求 HRRR 预报: {url}")
    
    data = fetch_with_retry(url, params=params)
    if not data:
        print("    [错误] HRRR 数据获取失败")
        return pd.DataFrame()
    
    hourly = data.get('hourly', {})
    df = pd.DataFrame({
        'time': pd.to_datetime(hourly.get('time', [])),
        'temperature_2m': hourly.get('temperature_2m', [])
    })
    
    print(f"    [成功] 获取 {len(df)} 个预报时点")
    if len(df) > 0:
        print(f"    [数据] 温度范围: {df['temperature_2m'].min():.1f}°C ~ {df['temperature_2m'].max():.1f}°C")
    
    return df

# ===============================
# 核心分析引擎
# ===============================
def run_analysis():
    now_local = datetime.now(TZ)
    current_hour = now_local.hour + now_local.minute / 60.0

    # 时间窗判断
    is_invalid = current_hour < 10.0
    is_observation = 10.0 <= current_hour < 13.0
    is_golden = 13.0 <= current_hour < 16.5
    is_late_peak = 16.5 <= current_hour < 18.0
    is_closed = current_hour >= 18.0

    print(f"\n{'='*70}")
    print(f" 量化气象套利终端 v5.6 测试模式 | 标的: {STATION_ID}")
    print(f" 当地时间: {now_local.strftime('%Y-%m-%d %H:%M:%S %Z')}")
    print(f"{'='*70}")

    # 时间窗状态打印（不熔断）
    print("\n[时间窗状态]")
    if is_invalid:
        print(" 🌑 系统休眠期 (00:00-10:00) - 夜间残差无效，建议观望")
    elif is_observation:
        print(" 🔍 规律观察期 (10:00-13:00) - 数据积累中，谨慎操作")
    elif is_golden:
        print(" ⚡ 黄金狙击期 (13:00-16:30) - 对流稳定，置信度高")
    elif is_late_peak:
        print(" ⏳ 峰值维持期 (16:30-18:00) - 极值可能已过，防范回落")
    else:
        print(" 🌙 交易休止期 (18:00+) - 今日结算完成")

    # 获取数据
    hrrr_df = get_hrrr_forecast()
    metar_latest_c, metar_time, actual_max_c, wu_max_c, latest_obs_dict = fetch_oracle_and_sentinel_data()

    if hrrr_df.empty or metar_latest_c is None:
        print("\n [错误] 核心数据源断裂，无法继续分析。")
        return

    # 单位转换
    actual_max_f = c_to_f(actual_max_c)
    wu_max_f = c_to_f(wu_max_c)
    
    print("\n[物理实况与 Oracle 结算基准]")
    print(f" ├─ 最新观测实况    : {c_to_f(metar_latest_c):.1f}°F (@{metar_time.strftime('%H:%M')})")
    print(f" ├─ 官方物理极值    : {actual_max_f:.1f}°F (雷达/航空级)")
    print(f" └─ WU 预言机极值   : {wu_max_f:.1f}°F (Polymarket 结算级)")
    
    if actual_max_f > wu_max_f:
        print(f"    [!] WU 漏抓峰值: 物理极值高于 WU 极值 {actual_max_f - wu_max_f:.1f}°F")

    # 残差计算
    today = metar_time.date()
    today_df = hrrr_df[hrrr_df['time'].dt.date == today].copy()
    
    if len(today_df) == 0:
        print("\n [错误] HRRR 无今日数据")
        return
    
    max_idx = today_df['temperature_2m'].idxmax()
    hrrr_max_c = today_df.loc[max_idx, 'temperature_2m']
    hrrr_max_time = today_df.loc[max_idx, 'time']

    past_df = today_df[today_df['time'] <= metar_time]
    if len(past_df) == 0:
        hrrr_baseline_c = today_df.iloc[0]['temperature_2m']
    else:
        hrrr_baseline_c = today_df.loc[past_df.index[-1], 'temperature_2m']

    bias_f = c_to_f(metar_latest_c) - c_to_f(hrrr_baseline_c)
    capped_bias_f = max(-3.5, min(3.5, bias_f))
    adjustment = capped_bias_f * 0.75 
    calculated_max_f = c_to_f(hrrr_max_c) + adjustment

    # 极值锁定
    trigger_lock = calculated_max_f < wu_max_f
    final_raw_f = wu_max_f if trigger_lock else calculated_max_f
    settlement_f = noaa_rounding(final_raw_f)

    b_low, b_high = get_universal_bracket(settlement_f)
    safety_margin = calculate_safety_margin(final_raw_f, b_low, b_high)

    # 风控评估
    risk_level, risk_msg = assess_veto_and_risk(safety_margin, latest_obs_dict)

    print("\n[算法推算结果]")
    print(f" ├─ HRRR 同期基准   : {c_to_f(hrrr_baseline_c):.1f}°F")
    print(f" ├─ HRRR 预设峰值   : {c_to_f(hrrr_max_c):.1f}°F (@{hrrr_max_time.strftime('%H:%M')})")
    print(f" ├─ 实时模型残差    : {bias_f:+.2f}°F")
    print(f" ├─ 阻尼修正值      : {adjustment:+.2f}°F")
    print(f" ├─ 理论推算极值    : {calculated_max_f:.2f}°F")
    print(f" ├─ 极值锁定状态    : {'已触发' if trigger_lock else '未触发'}")
    print(f" └─ 预估结算值      : {settlement_f}°F")

    print(f"\n[盘口与边界分析]")
    print(f" ▶ 目标盘口 : [ {b_low} - {b_high} °F ]")
    print(f" ▶ 安全边际 : {safety_margin:.2f}°F")
    print(f" ▶ 距下边界 : {final_raw_f - (b_low - 0.5):.2f}°F")
    print(f" ▶ 距上边界 : {(b_high + 0.5) - final_raw_f:.2f}°F")

    # 风控状态打印（不熔断）
    print(f"\n[风控评估结果]")
    print(f" ▶ 风险等级 : {risk_level}")
    print(f" ▶ 评估详情 : {risk_msg}")
    
    if risk_level == 'RED':
        print(" ▶ 建议操作 : 🔴 熔断 - 立即平仓/禁止开仓")
    elif risk_level == 'YELLOW':
        print(" ▶ 建议操作 : 🟡 预警 - 停止开仓/持仓防守")
    else:
        print(" ▶ 建议操作 : 🟢 安全 - 允许重仓狙击")

    # 综合交易建议
    print(f"\n[综合交易建议]")
    if is_invalid:
        print(" ⏸️  当前处于休眠期，建议等待 10:00 后再评估")
    elif trigger_lock:
        print(" 🔒 极值已锁定，理论值被实测击穿，等待结算")
    elif risk_level == 'RED':
        print(" 🚫 风控熔断，绝对禁止交易")
    elif not is_golden and not is_late_peak:
        print(" 👁️  未进入黄金期，建议观望")
    elif risk_level == 'YELLOW':
        print(" ⚠️  存在风险因素，谨慎操作")
    else:
        print(" ✅ 环境安全，可考虑介入")

    # 哨兵站状态
    print(f"\n[哨兵站状态]")
    for sid in DEFENSIVE_STATIONS:
        obs = latest_obs_dict.get(sid, {})
        temp = obs.get('temp')
        wx = obs.get('wxString', 'N/A')
        gust = obs.get('wgst', 0)
        print(f" {sid}: {temp}°C | 天气: {wx} | 阵风: {gust}节")
        
    print(f"{'='*70}\n")

if __name__ == "__main__":
    run_analysis()
