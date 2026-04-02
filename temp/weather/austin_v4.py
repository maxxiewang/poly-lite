import requests
import pandas as pd
from datetime import datetime
import pytz
import math
import time

# ===============================
# 核心配置：模块化与通用化
# ===============================
STATION_ID = "KAUS"
LAT, LON = 30.19, -97.67
TZ = pytz.timezone('America/Chicago')

# 打印时区信息
now_local = datetime.now(TZ)
now_utc = datetime.now(pytz.UTC)
print(f"[时区信息] 本地时间 ({TZ}): {now_local.strftime('%Y-%m-%d %H:%M:%S')}")
print(f"[时区信息] UTC时间: {now_utc.strftime('%Y-%m-%d %H:%M:%S')}")
print(f"[时区信息] UTC偏移: {now_local.strftime('%z')} ({now_local.strftime('%Z')})")
print()

# ===============================
# 工具函数与严谨数学模型
# ===============================
def c_to_f(c):
    """摄氏度转华氏度 (精确浮点)"""
    return (c * 9/5) + 32

def noaa_rounding(temp_f):
    """NWS官方结算舍入规则：严格 Half-up"""
    return math.floor(temp_f + 0.5)

def get_universal_bracket(temp_int):
    """
    通用盘口生成器：抛弃硬编码，自适应任何极端温度
    Polymarket 的标准档位通常为 "偶数-奇数" 结构 (如 90-91, 92-93)
    """
    if temp_int % 2 == 0:
        return temp_int, temp_int + 1
    else:
        return temp_int - 1, temp_int

def calculate_safety_margin(raw_f, bracket_low, bracket_high):
    """
    计算安全边际 (Margin of Safety)
    返回距离触发上下跳档的最小温度差
    """
    lower_cliff = bracket_low - 0.5
    upper_cliff = bracket_high + 0.5
    margin_down = raw_f - lower_cliff
    margin_up = upper_cliff - raw_f
    return min(margin_down, margin_up)

def fetch_with_retry(url, params=None, headers=None, retries=3):
    """容错网络请求"""
    for i in range(retries):
        try:
            res = requests.get(url, params=params, headers=headers, timeout=15)
            res.raise_for_status()
            return res.json()
        except Exception as e:
            if i == retries - 1:
                return None
            time.sleep(2 ** i)

# ===============================
# 数据流摄入 (保持 V4 的高健壮性)
# ===============================
def get_metar_today():
    url = f"https://api.weather.gov/stations/{STATION_ID}/observations"
    params = {"limit": 150} 
    headers = {'User-Agent': 'WeatherQuant/5.0'}
    
    data = fetch_with_retry(url, params=params, headers=headers)
    if not data: return None, None, None

    records = []
    for item in data.get('features', []):
        temp = item['properties']['temperature']['value']
        time_str = item['properties']['timestamp']
        if temp is not None and time_str:
            obs_time = pd.to_datetime(time_str).tz_convert(TZ).tz_localize(None)
            records.append({'time': obs_time, 'temp_c': temp})
            
    if not records: return None, None, None

    df = pd.DataFrame(records).sort_values('time')
    today_start = datetime.now(TZ).replace(hour=0, minute=0, second=0, microsecond=0).replace(tzinfo=None)
    today_df = df[df['time'] >= today_start]
    
    if len(today_df) == 0: return None, None, None
        
    return today_df.iloc[-1]['temp_c'], today_df.iloc[-1]['time'], today_df['temp_c'].max()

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
    print(f"\n{'='*65}")
    print(f" 量化气象套利终端 v5.0 | 标的: {STATION_ID}")
    print(f" 运行时间: {datetime.now(TZ).strftime('%Y-%m-%d %H:%M:%S %Z')}")
    print(f"{'='*65}")

    hrrr_df = get_hrrr_forecast()
    metar_latest_c, metar_time, metar_today_max_c = get_metar_today()

    if hrrr_df.empty or metar_latest_c is None:
        print("\n [!] 致命错误：数据源断裂，停止输出信号。")
        return

    # 1. 基础数据解算
    actual_today_max_f = c_to_f(metar_today_max_c)
    today = metar_time.date()
    today_df = hrrr_df[hrrr_df['time'].dt.date == today].copy()
    
    max_idx = today_df['temperature_2m'].idxmax()
    hrrr_max_c = today_df.loc[max_idx, 'temperature_2m']
    hrrr_max_time = today_df.loc[max_idx, 'time']

    past_df = today_df[today_df['time'] <= metar_time]
    past_idx = past_df.index[-1] if len(past_df) > 0 else today_df.index[0]
    hrrr_baseline_c = hrrr_df.loc[past_idx, 'temperature_2m']

    # 2. 残差提取与阻尼外推
    bias_f = c_to_f(metar_latest_c) - c_to_f(hrrr_baseline_c)
    capped_bias_f = max(-3.5, min(3.5, bias_f))
    adjustment = capped_bias_f * 0.75 
    calculated_max_f = c_to_f(hrrr_max_c) + adjustment

    # 3. 极值锁定兜底
    trigger_lock = calculated_max_f < actual_today_max_f
    final_raw_f = actual_today_max_f if trigger_lock else calculated_max_f
    settlement_f = noaa_rounding(final_raw_f)

    # 4. 通用盘口映射与边界测算
    b_low, b_high = get_universal_bracket(settlement_f)
    safety_margin = calculate_safety_margin(final_raw_f, b_low, b_high)

    # 5. 交易信号生成矩阵
    if trigger_lock:
        signal = "🛑 极值锁定 (已发生)"
        reason = "当前推算值已被今日实测极值击穿，底线已锁死"
        conviction = "极高 (100%)"
    elif safety_margin < 0.3:
        signal = "⚠️ 强制观望 (NO TRADE)"
        reason = "距离跳档边界极近，微小模型误差即可导致本金归零"
        conviction = "低"
    elif safety_margin < 0.7:
        signal = "⚖️ 谨慎介入 (WEAK SIGNAL)"
        reason = "具备一定安全垫，但需防范尾盘非线性剧烈波动"
        conviction = "中"
    else:
        signal = "✅ 允许介入 (STRONG SIGNAL)"
        reason = "安全垫非常充足，处于数学区间核心腹地"
        conviction = "高"

    # ===============================
    # 终端界面渲染
    # ===============================
    print("\n[ 物理模型状态 ]")
    print(f" ├─ METAR 当前观测  : {c_to_f(metar_latest_c):.1f}°F (@{metar_time.strftime('%H:%M')})")
    print(f" ├─ HRRR 同期基准   : {c_to_f(hrrr_baseline_c):.1f}°F")
    print(f" ├─ 实时模型残差    : {bias_f:+.2f}°F")
    print(f" └─ HRRR 原始预设峰值: {c_to_f(hrrr_max_c):.1f}°F (@{hrrr_max_time.strftime('%H:%M')})")

    print("\n[ 算法推算结果 ]")
    print(f" ├─ 今日已发极值    : {actual_today_max_f:.1f}°F (绝对防守底线)")
    print(f" ├─ 阻尼外推浮点值  : {calculated_max_f:.2f}°F")
    print(f" ├─ 最终锁定浮点值  : {final_raw_f:.2f}°F")
    print(f" └─ NOAA 官方结算值 : {settlement_f}°F")

    print(f"\n[ >>> 最终交易结论 <<< ]")
    print(f" ▶ 目标盘口 : [ {b_low} - {b_high} °F ]")
    print(f" ▶ 距下边界 : {final_raw_f - (b_low - 0.5):.2f}°F (跌破 {b_low - 0.5}°F 将跳档至 {b_low-2}-{b_low-1})")
    print(f" ▶ 距上边界 : {(b_high + 0.5) - final_raw_f:.2f}°F (突破 {b_high + 0.5}°F 将跳档至 {b_high+1}-{b_high+2})")
    print(f" ▶ 安全边际 : {safety_margin:.2f}°F")
    print(f" ▶ 信号判定 : {signal}")
    print(f" ▶ 逻辑支撑 : {reason}")
    print(f"{'='*65}\n")

if __name__ == "__main__":
    run_analysis()