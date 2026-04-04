import requests
import pandas as pd
from datetime import datetime
import pytz
import math
import time

# ===============================
# 核心配置：成都双流 (ZUUU) + 盆地哨兵矩阵
# ===============================
STATION_ID = "ZUUU"
LAT, LON = 30.58, 103.95
TZ = pytz.timezone('Asia/Shanghai')

# 哨兵防御矩阵：ZUMX(西北高原), ZUCK(东南重庆), ZUTF(东部门户/备用)
DEFENSIVE_STATIONS = ["ZUMX", "ZUCK", "ZUTF"]

# ===============================
# 工具函数
# ===============================
def get_universal_bracket(temp_int):
    """Polymarket 通用盘口生成 (偶数-奇数)"""
    if temp_int % 2 == 0:
        return temp_int, temp_int + 1
    else:
        return temp_int - 1, temp_int

def calculate_safety_margin(raw_c, bracket_low, bracket_high):
    lower_cliff = bracket_low - 0.5
    upper_cliff = bracket_high + 0.5
    return min(raw_c - lower_cliff, upper_cliff - raw_c)

def fetch_with_retry(url, params=None, headers=None, retries=3):
    for i in range(retries):
        try:
            res = requests.get(url, params=params, headers=headers, timeout=10)
            res.raise_for_status()
            return res.json()
        except Exception:
            if i == retries - 1:
                return None
            time.sleep(2 ** i)

# ===============================
# Open-Meteo ECMWF 预报模块 (替代和风天气)
# ===============================
def get_openmeteo_forecast():
    """
    获取 Open-Meteo 预报作为模型基准
    使用默认模型(IFS)，全球覆盖包括中国
    """
    url = "https://api.open-meteo.com/v1/forecast"
    params = {
        "latitude": LAT,
        "longitude": LON,
        "hourly": "temperature_2m,cloud_cover,relative_humidity_2m",
        "timezone": "Asia/Shanghai",
        "forecast_days": 2
    }
    data = fetch_with_retry(url, params=params)
    if not data:
        return pd.DataFrame()

    hourly = data.get('hourly', {})
    df = pd.DataFrame({
        'time': pd.to_datetime(hourly.get('time', [])),
        'temperature_2m': pd.to_numeric(hourly.get('temperature_2m', []), errors='coerce'),
        'cloud_cover': pd.to_numeric(hourly.get('cloud_cover', []), errors='coerce'),
        'relative_humidity': pd.to_numeric(hourly.get('relative_humidity_2m', []), errors='coerce')
    })
    return df

# ===============================
# 天文计算：太阳高度角
# ===============================
def calculate_solar_position(lat, lon, dt):
    """简化版太阳高度角计算"""
    day_of_year = dt.timetuple().tm_yday
    hour = dt.hour + dt.minute / 60.0
    declination = 23.45 * math.sin(math.radians((360 / 365) * (day_of_year - 81)))
    solar_time = hour + (lon - 120) / 15
    hour_angle = 15 * (solar_time - 12)
    lat_rad = math.radians(lat)
    decl_rad = math.radians(declination)
    hour_rad = math.radians(hour_angle)
    sin_altitude = (math.sin(lat_rad) * math.sin(decl_rad) +
                    math.cos(lat_rad) * math.cos(decl_rad) * math.cos(hour_rad))
    altitude = math.degrees(math.asin(max(-1, min(1, sin_altitude))))
    return altitude

# ===============================
# 铁底/铁顶计算 (保留成都本土化参数)
# ===============================
def calculate_iron_bounds(df, wu_max, altitude, sentinel_msg=""):
    """
    动态铁底铁顶逻辑：引入太阳高度角权重
    成都盆地由于湿度大、云雾多，衰减系数更保守
    """
    if len(df) == 0:
        return wu_max, wu_max + 5.0

    iron_bottom = wu_max
    latest_temp = df.iloc[-1]['temp_c']
    current_hour = df.iloc[-1]['time'].hour + df.iloc[-1]['time'].minute / 60.0

    INSTANT_MAX_RATE = 2.5
    PEAK_HEATING_END = 15.5
    SENSOR_NOISE_BUFFER = 0.5

    heat_weight = max(0.0, math.sin(math.radians(altitude)))

    if current_hour < PEAK_HEATING_END:
        remaining_hours = PEAK_HEATING_END - current_hour
        effective_limit_rate = INSTANT_MAX_RATE * heat_weight * 0.85
        effective_limit_rate = min(effective_limit_rate, 2.0)
        extreme_potential = effective_limit_rate * remaining_hours
        iron_top = latest_temp + extreme_potential + SENSOR_NOISE_BUFFER
    else:
        iron_top = max(iron_bottom, latest_temp + SENSOR_NOISE_BUFFER)

    if "冷空气" in sentinel_msg or "降温" in sentinel_msg or "warning" in str(sentinel_msg).lower():
        iron_top -= 1.0

    iron_top = max(iron_top, iron_bottom)
    return iron_bottom, iron_top

# ===============================
# 哨兵站联动分析
# ===============================
def analyze_sentinel_stations(latest_obs_dict):
    """分析三哨兵站温度梯度，判断气流方向"""
    zuuu = latest_obs_dict.get('ZUUU', {}).get('temp', 0)
    zumx = latest_obs_dict.get('ZUMX', {}).get('temp', 0)
    zuck = latest_obs_dict.get('ZUCK', {}).get('temp', 0)
    zutf = latest_obs_dict.get('ZUTF', {}).get('temp', 0)

    if not all([zuuu, zumx, zuck, zutf]):
        return None, "哨兵站数据不全"

    north_south_grad = zumx - zuck
    east_west_grad = zutf - zuuu

    if north_south_grad > 3:
        return "warning", f"西北暖东南冷，可能有冷空气侵入 (梯度:{north_south_grad:.1f}°C)"
    elif east_west_grad > 2:
        return "warning", f"东部偏暖，西部可能有降温风险"
    elif zuuu > max(zumx, zuck, zutf):
        return "good", "ZUUU温度最高，盆地中心聚热"
    else:
        return "neutral", "温度分布均匀，无明显气流信号"

# ===============================
# 三阶风控引擎 (Austin v4 架构)
# ===============================
def assess_veto_and_risk(safety_margin, latest_obs_dict, ecmwf_bias, data_stale=False):
    """
    三阶风险评估引擎 (GREEN/YELLOW/RED)
    参考 Austin v4 的风控逻辑
    """
    zuuu_obs = latest_obs_dict.get(STATION_ID, {})
    wx = zuuu_obs.get('wxString', '')
    clouds = zuuu_obs.get('clouds', [])

    # 1. 物理环境致命突变 (RED)
    if 'TS' in wx:
        return 'RED', "雷暴触发，升温中断"

    if any(layer.get('cover') == 'OVC' for layer in clouds) or 'FG' in wx:
        return 'RED', "天空完全被阴云封锁 (OVC)，短波辐射动能归零"

    # 2. 数据时效性 (RED)
    if data_stale:
        return 'RED', "METAR数据超过45分钟未更新，模型失效"

    # 3. 模型残差异常 (RED) - ECMWF 偏差过大
    if abs(ecmwf_bias) > 3.0:
        return 'RED', f"ECMWF模型残差过大 ({ecmwf_bias:+.1f}°C)，数值预报不可信"

    # 4. 数学安全垫击穿 (RED)
    if safety_margin < 0.15:
        return 'RED', f"安全边际极薄 ({safety_margin:.2f}°C)，盘口跳档风险不可控"

    # 5. 黄灯预警 (YELLOW)
    for sid in DEFENSIVE_STATIONS:
        obs = latest_obs_dict.get(sid, {})
        if 'TS' in obs.get('wxString', '') or 'VCTS' in obs.get('wxString', ''):
            return 'YELLOW', f"外围哨兵 {sid} 侦测到雷暴活动"

    is_cloudy = any(layer.get('cover') == 'BKN' for layer in clouds)
    if is_cloudy:
        return 'YELLOW', "本地侦测到较多云层遮挡 (BKN)，升温效率衰减中"

    if 0.15 <= safety_margin < 0.35:
        return 'YELLOW', f"安全边际收窄 ({safety_margin:.2f}°C)，容错率降低，建议减仓"

    if abs(ecmwf_bias) > 1.5:
        return 'YELLOW', f"ECMWF模型存在偏差 ({ecmwf_bias:+.1f}°C)，谨慎参考"

    return 'GREEN', "物理环境干净，安全边际充足，动能稳健"

# ===============================
# 数据抓取 (METAR + ZUTF备用 + ECMWF模型)
# ===============================
def fetch_metar_data():
    """
    抓取 METAR 数据（主站 + 哨兵站）
    延长容忍期到45分钟，优先使用 ZUTF 作为METAR备用
    """
    query_ids = ",".join(DEFENSIVE_STATIONS + [STATION_ID])
    url = "https://aviationweather.gov/api/data/metar"
    params = {"ids": query_ids, "format": "json", "hours": 24}

    metar_data = fetch_with_retry(url, params=params)

    records = []
    latest_obs_dict = {}
    metar_history = []
    zuuu_metar_latest_time = None

    # 处理 METAR 数据
    if metar_data:
        for obs in metar_data:
            sid = obs.get('icaoId')
            if sid not in latest_obs_dict:
                latest_obs_dict[sid] = obs

            if sid == STATION_ID:
                temp_c = obs.get('temp')
                time_str = obs.get('obsTime')
                raw_ob = obs.get('rawOb', '')
                if temp_c is not None and time_str:
                    obs_time = pd.to_datetime(time_str, unit='s', utc=True).tz_convert(TZ).tz_localize(None)
                    records.append({
                        'time': obs_time,
                        'temp_c': float(temp_c),
                        'minute': obs_time.minute,
                        'source': 'METAR'
                    })
                    metar_history.append({
                        'time': obs_time,
                        'raw': raw_ob,
                        'temp': float(temp_c)
                    })
                    zuuu_metar_latest_time = obs_time

    # 检查是否需要 ZUTF 备用数据
    needs_zutf_fallback = False
    if not records:
        needs_zutf_fallback = True
    else:
        now = datetime.now(TZ).replace(tzinfo=None)
        time_since_last_metar = (now - zuuu_metar_latest_time).total_seconds() / 60 if zuuu_metar_latest_time else 999
        # 延长容忍期到45分钟
        if time_since_last_metar > 45:
            needs_zutf_fallback = True

    # 使用 ZUTF 作为备用 (同属成都平原，距离50km)
    zutf_used = False
    if needs_zutf_fallback and 'ZUTF' in latest_obs_dict:
        zutf_obs = latest_obs_dict['ZUTF']
        zutf_temp = zutf_obs.get('temp')
        zutf_time_str = zutf_obs.get('obsTime')
        if zutf_temp is not None and zutf_time_str:
            zutf_time = pd.to_datetime(zutf_time_str, unit='s', utc=True).tz_convert(TZ).tz_localize(None)
            # 检查 ZUTF 是否比当前记录更新
            if not records or zutf_time > records[-1]['time']:
                records.append({
                    'time': zutf_time,
                    'temp_c': float(zutf_temp),
                    'minute': zutf_time.minute,
                    'source': 'ZUTF备用'
                })
                zutf_used = True

    if not records:
        return None, None, None

    df = pd.DataFrame(records).sort_values('time')
    today_start = datetime.now(TZ).replace(hour=0, minute=0, second=0, microsecond=0).replace(tzinfo=None)
    today_df = df[df['time'] >= today_start]

    if len(today_df) == 0:
        return None, None, None

    # WU 结算模拟（45-59分）
    wu_df = today_df[today_df['minute'] >= 45]
    wu_max = wu_df['temp_c'].max() if len(wu_df) > 0 else today_df['temp_c'].max()

    latest = today_df.iloc[-1]

    # 数据时效检查：45分钟标记为陈旧
    data_age_minutes = (datetime.now(TZ).replace(tzinfo=None) - latest['time']).total_seconds() / 60
    data_stale = data_age_minutes > 45

    recent_metars = sorted(metar_history, key=lambda x: x['time'], reverse=True)[:4]

    return today_df, latest_obs_dict, {
        'latest_temp': latest['temp_c'],
        'latest_time': latest['time'],
        'actual_max': today_df['temp_c'].max(),
        'wu_max': wu_max,
        'data_stale': data_stale,
        'data_age_minutes': data_age_minutes,
        'zutf_fallback_used': zutf_used,
        'recent_metars': recent_metars
    }

# ===============================
# 主执行引擎 (Austin v4 架构 + 成都本土化)
# ===============================
def run_analysis(output_json=False):
    now_local = datetime.now(TZ)
    current_hour = now_local.hour + now_local.minute / 60.0

    # 时间窗口判断
    is_invalid = current_hour < 10.0
    is_golden = 13.0 <= current_hour < 16.5
    is_closed = current_hour >= 18.0

    if not output_json:
        print(f"\n{'='*70}")
    print(f" 成都气象套利终端 V3 (ZUUU) | ECMWF模型+铁底铁顶+阶梯风控")
    print(f" 北京时间: {now_local.strftime('%Y-%m-%d %H:%M:%S')}")
    print(f"{'='*70}")

    if is_closed:
        print("\n [!] 物理结算已完成，终端进入静默状态。")
        return

    # 1. 获取 ECMWF 预报
    ecmwf_df = get_openmeteo_forecast()

    # 2. 获取 METAR 实况
    trend_df, latest_obs_dict, summary = fetch_metar_data()

    if trend_df is None:
        print("\n [!] 致命错误：无法获取 METAR 数据")
        return

    metar_latest_c = summary['latest_temp']
    metar_time = summary['latest_time']

    # 3. ECMWF 残差计算
    ecmwf_bias = 0
    ecmwf_baseline_c = None
    ecmwf_max_c = None
    ecmwf_max_time = None
    if not ecmwf_df.empty:
        today = metar_time.date()
        today_ecmwf = ecmwf_df[ecmwf_df['time'].dt.date == today]
        if not today_ecmwf.empty:
            # 找到最接近当前时间的 ECMWF 预报值
            closest_idx = (today_ecmwf['time'] - metar_time).abs().idxmin()
            ecmwf_baseline_c = today_ecmwf.loc[closest_idx, 'temperature_2m']
            if ecmwf_baseline_c is not None:
                ecmwf_bias = metar_latest_c - ecmwf_baseline_c

            # 获取 ECMWF 今日最高温预测
            ecmwf_max_c = today_ecmwf['temperature_2m'].max()
            max_idx = today_ecmwf['temperature_2m'].idxmax()
            ecmwf_max_time = today_ecmwf.loc[max_idx, 'time'] if max_idx in today_ecmwf.index else None

    # 4. 铁底/铁顶计算
    altitude = calculate_solar_position(LAT, LON, metar_time)
    sentinel_status, sentinel_msg = analyze_sentinel_stations(latest_obs_dict)
    iron_bottom, iron_top = calculate_iron_bounds(trend_df, summary['wu_max'], altitude, sentinel_msg)

    # 5. 预测最高温 (ECMWF + 残差修正)
    if not ecmwf_df.empty and ecmwf_max_c is not None and not pd.isna(ecmwf_max_c):
        adjustment = ecmwf_bias * 0.75  # 阻尼系数
        predicted_max_c = ecmwf_max_c + adjustment
        # 极值锁定兜底
        if predicted_max_c < summary['wu_max']:
            predicted_max_c = summary['wu_max']
            trigger_lock = True
        else:
            trigger_lock = False
    else:
        predicted_max_c = summary['wu_max']
        trigger_lock = True

    # 6. 盘口计算
    settlement_center = math.floor(predicted_max_c + 0.5)
    b_low, b_high = get_universal_bracket(settlement_center)
    safety_margin = calculate_safety_margin(predicted_max_c, b_low, b_high)

    # 7. 风控评估
    risk_level, risk_msg = assess_veto_and_risk(safety_margin, latest_obs_dict, ecmwf_bias, summary['data_stale'])

    # ===============================
    # 输出面板
    # ===============================
    print(f"\n[ 原始数据溯源 ]")
    recent_metars = summary.get('recent_metars', [])
    if recent_metars:
        print(f" ├─ 最近{len(recent_metars)}次METAR报文:")
        for i, metar in enumerate(recent_metars):
            time_str = metar['time'].strftime('%H:%M')
            temp_str = f"{metar['temp']:.1f}°C"
            raw = metar['raw'] or 'N/A'
            prefix = " │  " if i < len(recent_metars) - 1 else " └─ "
            print(f" {prefix}[{time_str} {temp_str}] {raw}")

    # 数据源状态
    for icao in [STATION_ID] + DEFENSIVE_STATIONS:
        obs = latest_obs_dict.get(icao, {})
        temp = obs.get('temp', 'N/A')
        source = "METAR" if 'rawOb' in obs else "未知"
        if isinstance(temp, (int, float)):
            print(f" ├─ {icao}: {temp:.1f}°C ({source})")

    if summary.get('zutf_fallback_used'):
        print(f" ⚠─ ZUTF备用已激活: METAR超过45分钟未更新")

    print(f"\n[ 物理实况与 ECMWF 基准 ]")
    print(f" ├─ 最新观测实况    : {metar_latest_c:.1f}°C (@{metar_time.strftime('%H:%M')})")
    print(f" ├─ 官方物理极值    : {summary['actual_max']:.1f}°C (METAR级)")
    print(f" ├─ WU 预言机极值   : {summary['wu_max']:.1f}°C (Polymarket结算级)")
    if not ecmwf_df.empty and 'ecmwf_baseline_c' in locals():
        print(f" ├─ ECMWF同期基准   : {ecmwf_baseline_c:.1f}°C")
        print(f" └─ 实时模型残差    : {ecmwf_bias:+.2f}°C")

    print(f"\n[ 趋势与环境分析 ]")
    print(f" ├─ 太阳高度角      : {altitude:.1f}°")
    print(f" ├─ 哨兵站状态      : {sentinel_msg}")
    if not ecmwf_df.empty and ecmwf_max_c is not None and not pd.isna(ecmwf_max_c):
        time_str = ecmwf_max_time.strftime('%H:%M') if ecmwf_max_time is not None else 'N/A'
        print(f" ├─ ECMWF预测峰值   : {ecmwf_max_c:.1f}°C (@{time_str})")

    print(f"\n[ 物理边界与开仓指引 ]")
    print(f" ├─ 铁底 (Iron Bottom) : {iron_bottom:.1f}°C  (已成事实，跌破概率0%)")
    print(f" ├─ 趋势中枢 (Expected): {predicted_max_c:.1f}°C  (ECMWF+残差修正)")
    print(f" └─ 铁顶 (Iron Top)    : {iron_top:.1f}°C  (物理极限，突破概率极低)")

    print(f"\n[ 算法推算结果 ]")
    if not ecmwf_df.empty:
        damped_predicted = predicted_max_c if not trigger_lock else summary['wu_max']
        print(f" ├─ 阻尼外推浮点值  : {damped_predicted:.2f}°C")
    print(f" └─ 预估最终结算值  : {settlement_center}°C")

    print(f"\n[ >>> 阶梯风控与交易执行 <<< ]")
    print(f" ▶ 目标盘口 : [ {b_low} - {b_high} °C ]")
    print(f" ▶ 安全边际 : {safety_margin:.2f}°C")

    # 状态机输出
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

    print(f"\n[ >>> Polymarket 盘口决策树 <<< ]")
    print(f" ▶ 绝对安全区 (买入 YES): 盘口区间上限 < {iron_bottom:.1f}°C 的所有合约")
    print(f" ▶ 绝对安全区 (买入 NO ): 盘口区间下限 > {iron_top:.1f}°C 的所有合约")

    if (iron_top - iron_bottom) <= 1.0:
        print(f" ▶ 决战区间锁定       : {iron_bottom:.1f}°C - {iron_top:.1f}°C (波动率已收敛，可重仓)")
    else:
        print(f" ▶ 观望/博弈区间      : {iron_bottom:.1f}°C - {iron_top:.1f}°C (空间宽泛，不建议在中间开仓)")

    print(f"{'='*70}\n")

    # 输出 JSON 格式（用于 API 调用）
    if output_json:
        json_output = get_json_output(
            summary, latest_obs_dict, metar_latest_c, metar_time, ecmwf_df,
            ecmwf_baseline_c, ecmwf_max_c, ecmwf_max_time, ecmwf_bias,
            iron_bottom, iron_top, predicted_max_c, trigger_lock,
            settlement_center, b_low, b_high, safety_margin,
            risk_level, risk_msg, altitude, sentinel_msg, is_golden
        )
        print(json_output)


def get_json_output(summary, latest_obs_dict, metar_latest_c, metar_time, ecmwf_df,
                    ecmwf_baseline_c, ecmwf_max_c, ecmwf_max_time, ecmwf_bias,
                    iron_bottom, iron_top, predicted_max_c, trigger_lock,
                    settlement_center, b_low, b_high, safety_margin,
                    risk_level, risk_msg, altitude, sentinel_msg, is_golden):
    """生成 JSON 格式的输出"""
    import json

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

    # 构建最近 METAR
    recent_metars = []
    for metar in summary.get('recent_metars', []):
        recent_metars.append({
            "time": metar['time'].isoformat() if hasattr(metar['time'], 'isoformat') else str(metar['time']),
            "temp": metar['temp'],
            "raw": metar['raw'] or 'N/A'
        })

    result = {
        "stationId": STATION_ID,
        "latestTemp": summary.get('fallback_temp', metar_latest_c),
        "latestTime": summary.get('fallback_time', metar_time).isoformat() if hasattr(summary.get('fallback_time', metar_time), 'isoformat') else str(summary.get('fallback_time', metar_time)),
        "actualMax": summary['actual_max'],
        "wuMax": summary['wu_max'],
        "ecmwfBaseline": float(ecmwf_baseline_c) if ecmwf_baseline_c is not None and not pd.isna(ecmwf_baseline_c) else None,
        "ecmwfMax": float(ecmwf_max_c) if ecmwf_max_c is not None and not pd.isna(ecmwf_max_c) else None,
        "ecmwfMaxTime": ecmwf_max_time.isoformat() if ecmwf_max_time is not None and hasattr(ecmwf_max_time, 'isoformat') else None,
        "ecmwfBias": float(ecmwf_bias) if ecmwf_bias is not None else 0,
        "ironBottom": float(iron_bottom),
        "ironTop": float(iron_top),
        "predictedMax": float(predicted_max_c),
        "settlementCenter": settlement_center,
        "bracketLow": b_low,
        "bracketHigh": b_high,
        "safetyMargin": float(safety_margin),
        "riskLevel": risk_level,
        "riskMessage": risk_msg,
        "tradingStatus": trading_status,
        "tradingInstruction": trading_instruction,
        "solarAltitude": float(altitude),
        "sentinelMessage": sentinel_msg,
        "dataStale": summary['data_stale'],
        "dataAgeMinutes": float(summary['data_age_minutes']),
        "fallbackUsed": summary.get('zutf_fallback_used', False),
        "fallbackSource": "ZUTF" if summary.get('zutf_fallback_used') else None,
        "recentMetars": recent_metars,
        "stationReadings": station_readings
    }

    return json.dumps(result, ensure_ascii=False)


if __name__ == "__main__":
    import sys
    output_json = '--json' in sys.argv
    run_analysis(output_json=output_json)
