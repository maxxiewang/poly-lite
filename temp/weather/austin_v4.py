import requests
import pandas as pd
from datetime import datetime
import pytz
import math
import time

# ===============================
# 核心配置：奥斯汀 (KAUS) + 哨兵矩阵
# ===============================
STATION_ID = "KAUS"
LAT, LON = 30.19, -97.67
TZ = pytz.timezone('America/Chicago')

# 哨兵防御矩阵：KGTU(正北冷锋), KRYW(西北干线), KHYI(正南海风)
DEFENSIVE_STATIONS = ["KGTU", "KRYW", "KHYI"]

# ===============================
# 工具函数与严谨数学模型
# ===============================
def c_to_f(c):
    return (c * 9/5) + 32

def noaa_rounding(temp_f):
    """标准的 Half-up 舍入，完美对齐 WU 前端页面的整数展示逻辑"""
    return math.floor(temp_f + 0.5)

def get_universal_bracket(temp_int):
    """Polymarket 通用盘口生成 (偶数-奇数)"""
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
        except Exception:
            if i == retries - 1: return None
            time.sleep(2 ** i)

# ===============================
# 前置风控层与预言机模块
# ===============================
def assess_veto_and_risk(safety_margin, latest_obs_dict):
    """
    三阶风险评估引擎 (绿灯/黄灯/红灯)
    返回: (Risk_Level, Signal_Message)
    """
    kaus_obs = latest_obs_dict.get(STATION_ID, {})
    kaus_wx = kaus_obs.get('wxString', '')
    clouds = kaus_obs.get('clouds', [])
    
    # 1. 物理环境致命突变 (RED)
    if 'TS' in kaus_wx:
        return 'RED', "机场遭受雷暴直击，物理加热盘口崩溃"
    
    for layer in clouds:
        if layer.get('cover') == 'OVC':
            return 'RED', "天空完全被阴云封锁 (OVC)，短波辐射动能归零"

    # 2. 数学安全垫击穿 (RED)
    if safety_margin < 0.3:
        return 'RED', f"安全边际极薄 ({safety_margin:.2f}°F)，盘口跳档风险不可控"

    # 3. 物理环境黄灯预警 (YELLOW)
    for sid in DEFENSIVE_STATIONS:
        obs = latest_obs_dict.get(sid, {})
        if 'TS' in obs.get('wxString', '') or 'VCTS' in obs.get('wxString', ''):
            return 'YELLOW', f"外围哨兵 {sid} 侦测到雷暴活动，阵风锋可能正在逼近"
        if obs.get('wgst', 0) > 25:
            return 'YELLOW', f"外围哨兵 {sid} 侦测到异常破坏性阵风 (>25节)"
            
    is_cloudy = any(layer.get('cover') == 'BKN' for layer in clouds)
    if is_cloudy:
        return 'YELLOW', "本地侦测到较多云层遮挡 (BKN)，升温效率衰减中"

    # 4. 数学安全垫黄灯预警 (YELLOW)
    if 0.3 <= safety_margin < 0.7:
        return 'YELLOW', f"安全边际收窄 ({safety_margin:.2f}°F)，容错率降低，建议减仓"

    return 'GREEN', "物理环境干净，安全边际充足，动能稳健"

def fetch_oracle_and_sentinel_data():
    """
    并发抓取哨兵矩阵实况与本地高精度历史，模拟 WU 结算漏斗
    """
    query_ids = ",".join(DEFENSIVE_STATIONS + [STATION_ID])
    url = "https://aviationweather.gov/api/data/metar"
    params = {"ids": query_ids, "format": "json", "hours": 24}
    
    data = fetch_with_retry(url, params=params)
    if not data: return None, None, None, None

    # 分离本地数据与哨兵数据
    kaus_records = []
    latest_obs_dict = {}
    
    for obs in data:
        sid = obs.get('icaoId')
        # 保存每个站点的最新一条记录用于即时风控
        if sid not in latest_obs_dict:
            latest_obs_dict[sid] = obs
            
        if sid == STATION_ID:
            temp_c = obs.get('temp')
            time_str = obs.get('obsTime')
            if temp_c is not None and time_str:
                # 修复时间戳解析，完美对齐 UNIX 时间
                obs_time = pd.to_datetime(time_str, unit='s', utc=True).tz_convert(TZ).tz_localize(None)
                kaus_records.append({'time': obs_time, 'temp_c': float(temp_c), 'minute': obs_time.minute})

    if not kaus_records: return None, None, None, None

    df = pd.DataFrame(kaus_records).sort_values('time')
    today_start = datetime.now(TZ).replace(hour=0, minute=0, second=0, microsecond=0).replace(tzinfo=None)
    today_df = df[df['time'] >= today_start]
    
    if len(today_df) == 0: return None, None, None, None
    
    # 【预言机对齐核心逻辑】
    # 官方极值：包含所有突发的高频观测
    actual_today_max_c = today_df['temp_c'].max()
    
    # Wunderground 极值模拟：只取每小时 50-59 分发布的“常规报文”，过滤掉瞬间飙升的 SPECI 报文
    wu_df = today_df[today_df['minute'] >= 50]
    wu_today_max_c = wu_df['temp_c'].max() if len(wu_df) > 0 else actual_today_max_c

    latest_row = today_df.iloc[-1]
    return latest_row['temp_c'], latest_row['time'], actual_today_max_c, wu_today_max_c, latest_obs_dict

def get_hrrr_forecast():
    url = "https://api.open-meteo.com/v1/forecast"
    params = {
        "latitude": LAT, "longitude": LON,
        "hourly": "temperature_2m",
        "models": "ncep_hrrr_conus",
        "timezone": "America/Chicago",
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
# 核心引擎与决策输出
# ===============================
def run_analysis():
    now_local = datetime.now(TZ)
    current_hour = now_local.hour + now_local.minute / 60.0

    is_invalid = current_hour < 10.0
    is_golden = 13.0 <= current_hour < 16.5
    is_closed = current_hour >= 18.0

    print(f"\n{'='*70}")
    print(f" 量化气象套利终端 v5.6 (阶梯风控+WU对齐) | 标的: {STATION_ID}")
    print(f" 当地时间: {now_local.strftime('%Y-%m-%d %H:%M:%S %Z')}")
    print(f"{'='*70}")

    if is_closed:
        print("\n [!] 物理结算已完成，终端进入静默状态。")
        return

    hrrr_df = get_hrrr_forecast()
    metar_latest_c, metar_time, actual_max_c, wu_max_c, latest_obs_dict = fetch_oracle_and_sentinel_data()

    if hrrr_df.empty or metar_latest_c is None:
        print("\n [!] 致命错误：核心数据源断裂。")
        return

    # 1. 物理极值 vs 预言机(Oracle)极值对比
    actual_max_f = c_to_f(actual_max_c)
    wu_max_f = c_to_f(wu_max_c)
    
    print("\n[ 物理实况与 Oracle 结算基准 ]")
    print(f" ├─ 最新观测实况    : {c_to_f(metar_latest_c):.1f}°F (@{metar_time.strftime('%H:%M')})")
    print(f" ├─ 官方物理极值    : {actual_max_f:.1f}°F (雷达/航空级)")
    print(f" └─ WU 预言机极值   : {wu_max_f:.1f}°F (Polymarket 结算级)")
    
    if actual_max_f > wu_max_f:
        print(f"    [!] 发现数据差: WU 漏抓了极端峰值。后续计算将以 WU 的 {wu_max_f:.1f}°F 为防守底线。")

    if is_invalid:
        print("\n [!] 当前处于冷启动阶段，隐藏算力推演，请耐心等待日出加热。")
        return

    # 2. 残差提取与阻尼外推
    today = metar_time.date()
    today_df = hrrr_df[hrrr_df['time'].dt.date == today].copy()
    
    max_idx = today_df['temperature_2m'].idxmax()
    hrrr_max_c, hrrr_max_time = today_df.loc[max_idx, 'temperature_2m'], today_df.loc[max_idx, 'time']

    past_df = today_df[today_df['time'] <= metar_time]
    hrrr_baseline_c = today_df.loc[past_df.index[-1], 'temperature_2m'] if len(past_df) > 0 else today_df.iloc[0]['temperature_2m']

    bias_f = c_to_f(metar_latest_c) - c_to_f(hrrr_baseline_c)
    capped_bias_f = max(-3.5, min(3.5, bias_f))
    adjustment = capped_bias_f * 0.75 
    calculated_max_f = c_to_f(hrrr_max_c) + adjustment

    # 3. 极值锁定兜底 (采用预言机极值作为最后一道防线)
    trigger_lock = calculated_max_f < wu_max_f
    final_raw_f = wu_max_f if trigger_lock else calculated_max_f
    settlement_f = noaa_rounding(final_raw_f)

    b_low, b_high = get_universal_bracket(settlement_f)
    safety_margin = calculate_safety_margin(final_raw_f, b_low, b_high)

    # 4. 执行多维风险评估
    risk_level, risk_msg = assess_veto_and_risk(safety_margin, latest_obs_dict)

    print("\n[ 算法推算结果 ]")
    print(f" ├─ HRRR 同期基准   : {c_to_f(hrrr_baseline_c):.1f}°F")
    print(f" ├─ 实时模型残差    : {bias_f:+.2f}°F")
    print(f" ├─ 阻尼外推浮点值  : {calculated_max_f:.2f}°F")
    print(f" └─ 预估最终结算值  : {settlement_f}°F")

    print(f"\n[ >>> 阶梯风控与交易执行 <<< ]")
    print(f" ▶ 目标盘口 : [ {b_low} - {b_high} °F ]")
    print(f" ▶ 安全边际 : {safety_margin:.2f}°F")
    
    # 状态机逻辑输出
    if risk_level == 'RED':
        print(f" ▶ 风控等级 : 🔴 熔断 (VETO)")
        print(f" ▶ 机器指令 : 立即市价平仓 / 绝对禁止开仓")
        print(f" ▶ 触发原因 : {risk_msg}")
    elif trigger_lock:
        print(f" ▶ 风控等级 : ⚪ 锁定 (LOCKED)")
        print(f" ▶ 机器指令 : 等待结算 (理论极值被 WU 极值击穿)")
        print(f" ▶ 触发原因 : 物理事实已凌驾于数学推演之上")
    elif not is_golden:
        print(f" ▶ 风控等级 : ⚪ 观望 (OBSERVATION)")
        print(f" ▶ 机器指令 : 维持空仓")
        print(f" ▶ 触发原因 : 未进入 13:00 - 16:30 黄金对流稳定期")
    elif risk_level == 'YELLOW':
        print(f" ▶ 风控等级 : 🟡 预警 (WARNING)")
        print(f" ▶ 机器指令 : 停止开仓 / 持仓防守 / 向上移动止损")
        print(f" ▶ 触发原因 : {risk_msg}")
    elif risk_level == 'GREEN':
        print(f" ▶ 风控等级 : 🟢 安全 (CLEAR)")
        print(f" ▶ 机器指令 : 允许重仓狙击 (STRONG BUY)")
        print(f" ▶ 触发原因 : {risk_msg}")
        
    print(f"{'='*70}\n")

if __name__ == "__main__":
    run_analysis()