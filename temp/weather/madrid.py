import requests
import pandas as pd
from datetime import datetime
import pytz
import math
import time

# ===============================
# 核心配置：马德里巴拉哈斯机场 (LEMD)
# ===============================
STATION_ID = "LEMD"
LAT, LON = 40.47, -3.56
TZ = pytz.timezone('Europe/Madrid')

# ===============================
# 工具函数与严谨数学模型 (摄氏度原生)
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
    margin_down = raw_c - lower_cliff
    margin_up = upper_cliff - raw_c
    return min(margin_down, margin_up)

def fetch_with_retry(url, params=None, retries=3):
    """容错网络请求"""
    for i in range(retries):
        try:
            res = requests.get(url, params=params, timeout=15)
            res.raise_for_status()
            return res.json()
        except Exception as e:
            if i == retries - 1:
                return None
            time.sleep(2 ** i)

# ===============================
# 数据流摄入 (国际源)
# ===============================
def get_metar_today():
    """获取 AWC 全球航空气象实况"""
    url = "https://aviationweather.gov/api/data/metar"
    params = {
        "ids": STATION_ID,
        "format": "json",
        "hours": 24 
    }
    
    data = fetch_with_retry(url, params=params)
    if not data: return None, None, None

    records = []
    for item in data:
        temp_c = item.get('temp')
        time_str = item.get('obsTime')
        if temp_c is not None and time_str:
            obs_time = pd.to_datetime(time_str, unit='s', utc=True).tz_convert(TZ).tz_localize(None)
            records.append({'time': obs_time, 'temp_c': float(temp_c)})
            
    if not records: return None, None, None

    df = pd.DataFrame(records).sort_values('time')
    today_start = datetime.now(TZ).replace(hour=0, minute=0, second=0, microsecond=0).replace(tzinfo=None)
    today_df = df[df['time'] >= today_start]
    
    if len(today_df) == 0: return None, None, None
        
    return today_df.iloc[-1]['temp_c'], today_df.iloc[-1]['time'], today_df['temp_c'].max()

def get_europe_highres_forecast():
    """获取 Météo-France AROME 高分辨率模型 (原生摄氏度, 1.5km分辨率)"""
    url = "https://api.open-meteo.com/v1/meteofrance"
    params = {
        "latitude": LAT, "longitude": LON,
        "hourly": "temperature_2m",
        "models": "arome_france_hd",  # AROME France HD 1.5km 分辨率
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
# 核心引擎与决策输出 (V5.3 策略调度版)
# ===============================
def run_analysis():
    now_local = datetime.now(TZ)
    now_utc = datetime.now(pytz.UTC)
    current_hour = now_local.hour + now_local.minute / 60.0

    # 1. 定义时间窗状态
    is_invalid = current_hour < 10.0
    is_observation = 10.0 <= current_hour < 13.0
    is_golden = 13.0 <= current_hour < 16.5
    is_late_peak = 16.5 <= current_hour < 18.0
    is_closed = current_hour >= 18.0

    print(f"\n{'='*65}")
    print(f" 量化气象套利终端 v5.3 | 标的: {STATION_ID} (马德里)")
    print(f" 底层模型: Météo-France AROME HD (1.5km) | 单位体系: 摄氏度 (°C)")
    print(f" 当地时间: {now_local.strftime('%Y-%m-%d %H:%M:%S %Z')}")

    # 状态栏高亮显示
    if is_invalid:
        print(" 当前状态: 🌑 系统休眠期 (夜间/清晨残差无效，禁止交易)")
    elif is_observation:
        print(" 当前状态: 🔍 规律观察期 (地表加热开始，数据积累中)")
    elif is_golden:
        print(" 当前状态: ⚡ 黄金狙击期 (对流层热力学稳健，残差置信度极高)")
    elif is_late_peak:
        print(" 当前状态: ⏳ 峰值维持期 (极值可能已出现，防范回落)")
    else:
        print(" 当前状态: 🌙 交易休止期 (今日气温决战结束)")
    print(f"{'='*65}")

    if is_closed:
        print("\n [!] 今日 18:00 截止时间已过，物理结算已完成。脚本停止运行。")
        return

    # 获取数据
    model_df = get_europe_highres_forecast()
    metar_latest_c, metar_time, metar_today_max_c = get_metar_today()

    if model_df.empty or metar_latest_c is None:
        print("\n [!] 致命错误：数据源获取失败。")
        return

    # 2. 基础物理状态打印 (所有活跃时段均可见)
    print("\n[ 物理实况观测 ]")
    print(f" ├─ 最新实测温度: {metar_latest_c:.1f}°C (@{metar_time.strftime('%H:%M')})")
    print(f" └─ 今日累计极值: {metar_today_max_c:.1f}°C")

    # 3. 核心计算 (仅在 10:00 之后进行预测)
    if is_invalid:
        print("\n [!] 警告：当前处于冷启动阶段。夜间冷却残差对下午极值无参考价值，隐藏推算结论。")
        return

    # 逻辑解算
    today = metar_time.date()
    today_df = model_df[model_df['time'].dt.date == today].copy()

    max_idx = today_df['temperature_2m'].idxmax()
    model_max_c = today_df.loc[max_idx, 'temperature_2m']
    model_max_time = today_df.loc[max_idx, 'time']

    past_df = today_df[today_df['time'] <= metar_time]
    past_idx = past_df.index[-1] if len(past_df) > 0 else today_df.index[0]
    model_baseline_c = today_df.loc[past_idx, 'temperature_2m']

    bias_c = metar_latest_c - model_baseline_c
    capped_bias_c = max(-2.0, min(2.0, bias_c))
    adjustment_c = capped_bias_c * 0.75
    calculated_max_c = model_max_c + adjustment_c

    # 极值锁定兜底
    trigger_lock = calculated_max_c < metar_today_max_c
    final_raw_c = metar_today_max_c if trigger_lock else calculated_max_c
    settlement_c = oracle_rounding(final_raw_c)

    b_low, b_high = get_universal_bracket(settlement_c)
    safety_margin = calculate_safety_margin(final_raw_c, b_low, b_high)

    # 4. 输出预测结果
    print("\n[ 算法外推预测 ]")
    print(f" ├─ 实时模型偏差: {bias_c:+.2f}°C")
    print(f" ├─ AROME 预设峰值: {model_max_c:.1f}°C (@{model_max_time.strftime('%H:%M')})")
    print(f" ├─ 修正后理论极值: {final_raw_c:.2f}°C")
    print(f" └─ 预估结算温度: {settlement_c}°C")

    # 5. 交易结论显示
    print(f"\n[ >>> 最终交易结论 <<< ]")
    print(f" ▶ 目标盘口 : [ {b_low} - {b_high} °C ]")
    print(f" ▶ 安全边际 : {safety_margin:.2f}°C")

    if is_observation:
        print(" ▶ 信号判定 : 🔍 观望 (Observation Only)")
        print(" ▶ 逻辑支撑 : 处于规律观察期，残差可能受清晨微气候干扰，暂不建议下单。")
    else:
        # 黄金期与尾盘期的信号判断
        if trigger_lock:
            signal = "🛑 极值锁定 (已发生)"
            reason = "当前推算值已被今日实测极值击穿，底线已锁死"
        elif safety_margin < 0.15:
            signal = "⚠️ 强制观望 (NO TRADE)"
            reason = "距离跳档边界极近 (<0.15°C)，微小模型误差即可导致跳档"
        elif safety_margin < 0.40:
            signal = "⚖️ 谨慎介入 (WEAK SIGNAL)"
            reason = "具备一定安全垫，但需防范尾盘非线性剧烈波动"
        else:
            signal = "✅ 允许介入 (STRONG SIGNAL)"
            reason = "安全垫充足，处于数学区间核心腹地"

        print(f" ▶ 信号判定 : {signal}")
        print(f" ▶ 逻辑支撑 : {reason}")

    print(f"{'='*65}\n")

if __name__ == "__main__":
    run_analysis()