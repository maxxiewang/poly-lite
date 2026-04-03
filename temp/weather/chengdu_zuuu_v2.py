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

# 哨兵防御矩阵
DEFENSIVE_STATIONS = ["ZUMX", "ZUCK", "ZUTF"]

# 和风天气 API 配置
QWEATHER_API_KEY = "2ba1c3de9af849ce962aa4f8f73cda07"
QWEATHER_BASE_URL = "https://devapi.qweather.com/v7/weather/now"

# ICAO 到和风 LocationID 映射
HEFENG_LOCATION_MAP = {
    'ZUMX': '101271906',  # 四川阿坝茂县
    'ZUCK': '101040100',  # 重庆主城
    'ZUTF': '101270111',  # 成都简阳（天府机场所在地）
    'ZUUU': '101270101'   # 成都（双流机场）
}

# ===============================
# 工具函数
# ===============================
def get_universal_bracket(temp_int):
    """Polymarket 通用盘口生成"""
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

def calculate_iron_bounds(df, wu_max, altitude, sentinel_msg=""):
    """
    【V2 核心】动态铁底铁顶逻辑：引入太阳高度角权重，防止早盘铁顶过宽
    成都盆地由于湿度大、云雾多，升温惯性与华北不同，衰减系数更保守
    """
    if len(df) == 0:
        return wu_max, wu_max + 5.0  # 缺省安全垫

    # 铁底：已经发生的事实，不可能再低
    iron_bottom = wu_max

    # 当前状态
    latest_temp = df.iloc[-1]['temp_c']
    current_hour = df.iloc[-1]['time'].hour + df.iloc[-1]['time'].minute / 60.0

    # 铁顶物理参数配置 (成都盆地)
    INSTANT_MAX_RATE = 2.5      # 瞬间极限斜率: 2.5°C/小时
    PEAK_HEATING_END = 15.5     # 物理升温极限停止时间 (15:30)
    SENSOR_NOISE_BUFFER = 0.5   # 传感器跳点容错缓冲

    # 太阳加热权重：sin(高度角)，90度直射为1，0度落山为0
    heat_weight = max(0.0, math.sin(math.radians(altitude)))

    if current_hour < PEAK_HEATING_END:
        remaining_hours = PEAK_HEATING_END - current_hour

        # 盆地衰减算法：INSTANT_MAX_RATE * 能量权重 * 0.85(盆地云阻尼)
        # 即使正午，长期均值升温极限也被压在约 2.0°C/h
        effective_limit_rate = INSTANT_MAX_RATE * heat_weight * 0.85
        effective_limit_rate = min(effective_limit_rate, 2.0)

        extreme_potential = effective_limit_rate * remaining_hours
        iron_top = latest_temp + extreme_potential + SENSOR_NOISE_BUFFER
    else:
        # 已过高峰，铁顶迅速收敛至实况+微小跳点
        iron_top = max(iron_bottom, latest_temp + SENSOR_NOISE_BUFFER)

    # 哨兵站冷空气/降温风险修正：铁顶再下调 1.0°C
    if "冷空气" in sentinel_msg or "降温" in sentinel_msg or "warning" in str(sentinel_msg).lower():
        iron_top -= 1.0

    # 确保铁顶永远大于等于铁底
    iron_top = max(iron_top, iron_bottom)

    return iron_bottom, iron_top

# ===============================
# 天文计算：太阳高度角
# ===============================
def calculate_solar_position(lat, lon, dt):
    """
    简化版太阳高度角计算
    返回太阳高度角（度）和方位角
    """
    day_of_year = dt.timetuple().tm_yday
    hour = dt.hour + dt.minute / 60.0

    # 太阳赤纬角（简化公式）
    declination = 23.45 * math.sin(math.radians((360 / 365) * (day_of_year - 81)))

    # 时角
    solar_time = hour + (lon - 120) / 15  # 转换为地方太阳时（成都经度约104°）
    hour_angle = 15 * (solar_time - 12)

    # 太阳高度角
    lat_rad = math.radians(lat)
    decl_rad = math.radians(declination)
    hour_rad = math.radians(hour_angle)

    sin_altitude = (math.sin(lat_rad) * math.sin(decl_rad) +
                    math.cos(lat_rad) * math.cos(decl_rad) * math.cos(hour_rad))
    altitude = math.degrees(math.asin(max(-1, min(1, sin_altitude))))

    return altitude

def get_remaining_warming_potential(altitude, current_hour):
    """
    基于太阳高度角计算剩余升温潜力
    成都地区经验：太阳高度角 > 30° 时升温最有效
    """
    if altitude < 0:
        return 0, "太阳已落山，无升温潜力"

    # 成都经验：最大升温通常发生在 14:00-15:00
    peak_hour = 14.5

    if current_hour < peak_hour:
        # 还在升温期
        time_to_peak = peak_hour - current_hour
        potential_factor = min(1.0, time_to_peak / 4)  # 最多还有4小时升温窗口
        return potential_factor, f"距峰值{time_to_peak:.1f}h，升温潜力{potential_factor:.0%}"
    else:
        # 已过峰值，开始降温
        return 0.2, "已过升温峰值，进入降温阶段"

# ===============================
# 日内趋势外推模型
# ===============================
def analyze_intraday_trend(df, latest_obs_dict):
    """
    基于今日已观测的温度序列，拟合升温趋势
    引入云量阻尼和物理速率上限（成都盆地极限约1.5°C/h）
    返回：预测最高温、升温速率、置信度
    """
    if len(df) < 3:
        return None, 0, 0, "数据点不足"

    # 计算升温速率（最近3个点的平均）
    recent = df.tail(3)
    time_diffs = []
    temp_diffs = []

    for i in range(1, len(recent)):
        t1 = recent.iloc[i-1]['time']
        t2 = recent.iloc[i]['time']
        time_diff = (t2 - t1).total_seconds() / 3600  # 小时
        temp_diff = recent.iloc[i]['temp_c'] - recent.iloc[i-1]['temp_c']

        if time_diff > 0:
            time_diffs.append(time_diff)
            temp_diffs.append(temp_diff)

    if not time_diffs:
        return None, 0, 0, "无法计算趋势"

    avg_rate = sum(temp_diffs) / sum(time_diffs)  # °C/小时

    # 云量阻尼：优先使用和风天气的精细化云量（0-100%）， fallback 到 METAR 云量
    zuuu_obs = latest_obs_dict.get(STATION_ID, {})
    cloud_damp = 1.0

    # 尝试获取和风天气的云量百分比（更精细）
    cloud_pct = zuuu_obs.get('cloud_pct')
    if cloud_pct is not None:
        # 和风天气：0-100% 连续云量，阻尼公式：cloud_damp = 1.0 - (cloud / 100) * 0.7
        cloud_damp = 1.0 - (cloud_pct / 100) * 0.7
    else:
        # Fallback 到 METAR 离散云量
        clouds = zuuu_obs.get('clouds', [])
        for layer in clouds:
            cover = layer.get('cover', '')
            if cover == 'OVC':  # 阴天
                cloud_damp = 0.3
                break
            elif cover == 'BKN':  # 多云
                cloud_damp = min(cloud_damp, 0.6)
            elif cover in ['FEW', 'SCT']:  # 少云
                cloud_damp = min(cloud_damp, 0.9)

    # 应用云量阻尼和物理上限（成都盆地极限约1.5°C/h）
    capped_rate = min(avg_rate * cloud_damp, 1.5)

    # 当前状态
    latest_temp = df.iloc[-1]['temp_c']
    current_hour = df.iloc[-1]['time'].hour + df.iloc[-1]['time'].minute / 60

    # 计算太阳位置
    altitude = calculate_solar_position(LAT, LON, df.iloc[-1]['time'])
    potential, status = get_remaining_warming_potential(altitude, current_hour)

    # 预测最高温 = 当前温度 + 剩余升温潜力
    if capped_rate > 0 and potential > 0:
        # 还在升温
        predicted_max = latest_temp + capped_rate * potential * 4
    else:
        # 已降温或太阳落山
        predicted_max = df['temp_c'].max()

    # 置信度：基于数据点数量和趋势稳定性
    confidence = min(1.0, len(df) / 10) * (0.5 + 0.5 * potential) * cloud_damp

    return predicted_max, capped_rate, confidence, status

# ===============================
# 哨兵站联动分析
# ===============================
def analyze_sentinel_stations(latest_obs_dict):
    """
    分析三哨兵站温度梯度，判断气流方向
    """
    zuuu = latest_obs_dict.get('ZUUU', {}).get('temp', 0)
    zumx = latest_obs_dict.get('ZUMX', {}).get('temp', 0)
    zuck = latest_obs_dict.get('ZUCK', {}).get('temp', 0)
    zutf = latest_obs_dict.get('ZUTF', {}).get('temp', 0)

    if not all([zuuu, zumx, zuck, zutf]):
        return None, "哨兵站数据不全"

    # 温度梯度分析
    north_south_grad = zumx - zuck  # 正 = 北暖南冷（冷空气从南来）
    east_west_grad = zutf - zuuu    # 正 = 东暖西冷

    # 判断逻辑
    if north_south_grad > 3:
        return "warning", f"西北暖东南冷，可能有冷空气侵入 (梯度:{north_south_grad:.1f}°C)"
    elif east_west_grad > 2:
        return "warning", f"东部偏暖，西部可能有降温风险"
    elif zuuu > max(zumx, zuck, zutf):
        return "good", "ZUUU温度最高，盆地中心聚热"
    else:
        return "neutral", "温度分布均匀，无明显气流信号"

# ===============================
# 风险评估引擎
# ===============================
def assess_veto_and_risk(safety_margin, latest_obs_dict, trend_confidence, data_stale=False):
    """
    风险评估（纯实况数据驱动）
    """
    zuuu_obs = latest_obs_dict.get(STATION_ID, {})
    wx = zuuu_obs.get('wxString', '')
    clouds = zuuu_obs.get('clouds', [])
    humidity = zuuu_obs.get('relh', 0)
    dew = zuuu_obs.get('dewp', 0)
    wind_speed = zuuu_obs.get('wspd', 0)
    wind_dir = zuuu_obs.get('wdir', 0)

    # 0. 数据时效性检查 (RED)
    if data_stale:
        return 'RED', "METAR数据超过30分钟未更新，模型失效"

    # 1. 物理环境致命突变 (RED)
    # 检查 METAR 天气现象
    if 'TS' in wx:
        return 'RED', "雷暴触发，升温中断"

    if any(layer.get('cover') == 'OVC' for layer in clouds) or 'FG' in wx:
        return 'RED', "阴天/大雾封锁，太阳辐射极弱"

    # 检查和风天气的天气现象（备用）
    hefeng_wx = zuuu_obs.get('wxString', '')
    if any(keyword in hefeng_wx for keyword in ['雷', '雾', '雪']):
        return 'RED', f"和风天气报告：{hefeng_wx}，升温受阻"

    # 2. 数据可信度 (RED)
    if trend_confidence < 0.3:
        return 'RED', f"趋势置信度过低 ({trend_confidence:.0%})，模型不可靠"

    # 3. 数学安全垫击穿 (RED)
    if safety_margin < 0.15:
        return 'RED', f"安全边际极薄 ({safety_margin:.2f}°C)"

    # 4. 黄灯预警 (YELLOW)
    if humidity > 85:
        return 'YELLOW', f"湿度过高 ({humidity}%)"

    if dew > 22:
        return 'YELLOW', f"露点过高 ({dew}°C)，蒸发冷却压制"

    if 60 < wind_dir < 140 and wind_speed > 3:
        return 'YELLOW', f"东风冷空气 ({wind_dir}°/{wind_speed}m/s)"

    is_cloudy = any(layer.get('cover') in ['BKN', 'FEW'] for layer in clouds)
    if is_cloudy:
        return 'YELLOW', "云量较多，随机遮挡风险"

    if safety_margin < 0.35:
        return 'YELLOW', f"安全边际收窄 ({safety_margin:.2f}°C)"

    return 'GREEN', "气流稳定，升温动力符合预期"

# ===============================
# 和风天气备用预言机
# ===============================
def fetch_hefeng_sentinels():
    """
    和风天气哨兵备用获取模块
    当 METAR 数据不全时，作为 Fallback Oracle 补充数据
    """
    sentinel_data = {}

    for icao, loc_id in HEFENG_LOCATION_MAP.items():
        params = {
            'location': loc_id,
            'key': QWEATHER_API_KEY
        }
        res = fetch_with_retry(QWEATHER_BASE_URL, params=params)

        if res and res.get('code') == '200':
            now_data = res.get('now', {})
            # 将和风数据格式化为与 METAR 兼容的字典
            sentinel_data[icao] = {
                'temp': float(now_data.get('temp', 0)),
                'dewp': float(now_data.get('dew', 0)),
                'relh': float(now_data.get('humidity', 0)),
                'wspd': float(now_data.get('windSpeed', 0)) / 3.6,  # km/h 转 m/s
                'wdir': float(now_data.get('windDir360', 0)),
                'cloud_pct': float(now_data.get('cloud', 0)),  # 0-100 云量百分比
                'wxString': now_data.get('text', ''),  # 天气现象文本
                'obsTime': now_data.get('obsTime', '')
            }

    return sentinel_data

def merge_obs_data(metar_dict, hefeng_dict):
    """
    合并 METAR 和和风天气数据，和风作为补充
    """
    merged = metar_dict.copy()

    for icao, data in hefeng_dict.items():
        if icao not in merged or not merged[icao].get('temp'):
            # METAR 缺失，使用和风数据
            merged[icao] = data
        elif icao == STATION_ID:
            # 主站：优先 METAR，但补充云量等精细数据
            if 'cloud_pct' in data:
                merged[icao]['cloud_pct'] = data['cloud_pct']

    return merged

# ===============================
# 数据抓取
# ===============================
def fetch_metar_data():
    """
    抓取 METAR 数据（主站 + 哨兵站）
    同时尝试获取和风天气作为备用
    """
    query_ids = ",".join(DEFENSIVE_STATIONS + [STATION_ID])
    url = "https://aviationweather.gov/api/data/metar"
    params = {"ids": query_ids, "format": "json", "hours": 24}

    # 并行获取 METAR 和和风数据
    metar_data = fetch_with_retry(url, params=params)
    hefeng_data = fetch_hefeng_sentinels()

    records = []
    latest_obs_dict = {}
    metar_history = []  # 收集最近四次METAR报文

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
                        'minute': obs_time.minute
                    })
                    # 收集报文历史
                    metar_history.append({
                        'time': obs_time,
                        'raw': raw_ob,
                        'temp': float(temp_c)
                    })

    # 合并和风数据作为补充
    if hefeng_data:
        latest_obs_dict = merge_obs_data(latest_obs_dict, hefeng_data)

        if STATION_ID in hefeng_data:
            hefeng_main = hefeng_data[STATION_ID]
            # 修正：和风数据已带时区，使用 tz_convert 而非 tz_localize
            hf_time = pd.to_datetime(hefeng_main['obsTime']).tz_convert(TZ).tz_localize(None)

            # 判断是否需要把和风数据作为最新观测点加入 records
            needs_append = False
            if not records:
                needs_append = True
            else:
                # 量化级容灾优化：缩短备用数据介入的等待期
                # 国内 METAR 通常 xx:00 和 xx:30 发布。允许 15 分钟的 API 延迟。
                # 如果超过 15 分钟还没拿到新报文，立即让和风天气无缝接管趋势线！
                # 修正：获取 AviationWeather 列表中的最新数据
                latest_metar_time = records[0]['time']
                time_diff_minutes = (hf_time - latest_metar_time).total_seconds() / 60

                if time_diff_minutes > 15:
                    needs_append = True

            if needs_append:
                records.append({
                    'time': hf_time,
                    'temp_c': hefeng_main['temp'],
                    'minute': hf_time.minute
                })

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

    # 数据时效检查：如果最新数据超过30分钟，标记为陈旧
    data_age_minutes = (datetime.now(TZ).replace(tzinfo=None) - latest['time']).total_seconds() / 60
    data_stale = data_age_minutes > 30

    # 获取最近四次METAR报文（按时间倒序）
    recent_metars = sorted(metar_history, key=lambda x: x['time'], reverse=True)[:4]

    return today_df, latest_obs_dict, {
        'latest_temp': latest['temp_c'],
        'latest_time': latest['time'],
        'actual_max': today_df['temp_c'].max(),
        'wu_max': wu_max,
        'data_stale': data_stale,
        'data_age_minutes': data_age_minutes,
        'hefeng_available': bool(hefeng_data),
        'recent_metars': recent_metars
    }

# ===============================
# 主执行引擎
# ===============================
def run_analysis(output_json=False):
    now_local = datetime.now(TZ)

    # 1. 获取数据
    trend_df, latest_obs_dict, summary = fetch_metar_data()

    # 显示头部信息
    print(f"\n{'='*70}")
    print(f" 成都气象套利终端 V2 (ZUUU) | 核心：物理边界计算 (铁底/铁顶)")
    print(f" 北京时间: {now_local.strftime('%Y-%m-%d %H:%M:%S')}")
    hefeng_status = "✓" if summary and summary.get('hefeng_available') else "✗"
    print(f" 和风天气备用节点: {hefeng_status}")
    print(f"{'='*70}")

    if trend_df is None:
        print("\n [!] 错误：无法获取 METAR 数据")
        return

    # 2. 日内趋势分析（传入观测数据用于云量阻尼）
    predicted_max, trend_rate, confidence, solar_status = analyze_intraday_trend(trend_df, latest_obs_dict)

    # 3. 哨兵站分析
    sentinel_status, sentinel_msg = analyze_sentinel_stations(latest_obs_dict)

    # 4. 计算铁底与铁顶 (V2 核心改造：传入太阳高度角和哨兵消息)
    altitude = calculate_solar_position(LAT, LON, trend_df.iloc[-1]['time'])
    iron_bottom, iron_top = calculate_iron_bounds(trend_df, summary['wu_max'], altitude, sentinel_msg)

    # 5. 原有趋势预测（作为参考中枢，不再作为唯一决策依据）
    if summary['data_stale']:
        final_predicted = summary['wu_max']
        confidence = confidence * 0.5
        stale_warning = f" [数据陈旧 {summary['data_age_minutes']:.0f}分钟，启用保守模式]"
    elif predicted_max is not None:
        temp_delta = predicted_max - summary['latest_temp']
        damped_predicted = summary['latest_temp'] + (temp_delta * 0.9)
        final_predicted = max(summary['wu_max'], damped_predicted)
        stale_warning = ""
    else:
        final_predicted = summary['wu_max']
        stale_warning = ""

    settlement_center = math.floor(final_predicted + 0.5)
    b_low, b_high = get_universal_bracket(settlement_center)
    safety_margin = calculate_safety_margin(final_predicted, b_low, b_high)
    risk_level, risk_msg = assess_veto_and_risk(safety_margin, latest_obs_dict, confidence, summary['data_stale'])

    # 6. 全新输出面板：服务于开仓决策
    print(f"\n[ 原始数据溯源 ]")

    # 打印最近四次METAR报文
    recent_metars = summary.get('recent_metars', [])
    if recent_metars:
        print(f" ├─ 最近{len(recent_metars)}次METAR报文:")
        for i, metar in enumerate(recent_metars):
            time_str = metar['time'].strftime('%H:%M')
            temp_str = f"{metar['temp']:.1f}°C"
            raw = metar['raw'] or 'N/A'
            prefix = " │  " if i < len(recent_metars) - 1 else " └─ "
            print(f" {prefix}[{time_str} {temp_str}] {raw}")
    else:
        print(f" ├─ METAR报文: 无数据")

    # 显示各数据源状态
    zuuu_obs = latest_obs_dict.get(STATION_ID, {})
    for icao in [STATION_ID] + DEFENSIVE_STATIONS:
        obs = latest_obs_dict.get(icao, {})
        temp = obs.get('temp', 'N/A')
        source = "METAR" if 'rawOb' in obs else "和风" if 'wxString' in obs else "未知"
        if isinstance(temp, (int, float)):
            print(f" ├─ {icao}: {temp:.1f}°C ({source})")
        else:
            print(f" ├─ {icao}: {temp} ({source})")

    # 显示详细气象要素
    if zuuu_obs:
        wx = zuuu_obs.get('wxString', '')
        clouds = zuuu_obs.get('clouds', [])
        relh = zuuu_obs.get('relh', 'N/A')
        wspd = zuuu_obs.get('wspd', 'N/A')
        wdir = zuuu_obs.get('wdir', 'N/A')
        cloud_pct = zuuu_obs.get('cloud_pct', None)

        print(f" └─ 详细要素: 天气={wx or '无'}, 湿度={relh}%, 风速={wspd}m/s, 风向={wdir}°", end='')
        if cloud_pct is not None:
            print(f", 云量={cloud_pct:.0f}%")
        elif clouds:
            cloud_str = ','.join([c.get('cover', '') for c in clouds])
            print(f", 云量={cloud_str}")
        else:
            print()

    print(f"\n[ 观测实况 ]")
    print(f" ├─ 最新报文气温    : {summary['latest_temp']:.1f}°C (@{summary['latest_time'].strftime('%H:%M')})")
    print(f" ├─ 今日已达最高温  : {summary['actual_max']:.1f}°C")
    print(f" ├─ WU 历史表最高值 : {summary['wu_max']:.1f}°C")
    if summary['data_stale']:
        print(f" ⚠─ 数据时效警告   : {summary['data_age_minutes']:.0f}分钟未更新")

    print(f"\n[ 趋势分析 ]")
    print(f" ├─ 升温速率        : {trend_rate:+.2f}°C/h")
    print(f" ├─ 趋势置信度      : {confidence:.0%}")
    print(f" ├─ 太阳状态        : {solar_status}")
    print(f" ├─ 太阳高度角      : {altitude:.1f}°")
    print(f" └─ 哨兵站状态      : {sentinel_msg}")

    print(f"\n[ 物理边界与开仓指引 ]")
    print(f" ├─ 铁底 (Iron Bottom) : {iron_bottom:.1f}°C  (已成事实，跌破概率0%)")
    print(f" ├─ 趋势中枢 (Expected): {final_predicted:.1f}°C  (参考预期)")
    print(f" └─ 铁顶 (Iron Top)    : {iron_top:.1f}°C  (物理极限，突破概率极低)")

    print(f"\n[ >>> Polymarket 盘口决策树 <<< ]")

    print(f" ▶ 绝对安全区 (买入 YES): 盘口区间上限 < {iron_bottom:.1f}°C 的所有合约")
    print(f" ▶ 绝对安全区 (买入 NO ): 盘口区间下限 > {iron_top:.1f}°C 的所有合约")

    if (iron_top - iron_bottom) <= 1.0:
        print(f" ▶ 决战区间锁定       : {iron_bottom:.1f}°C - {iron_top:.1f}°C (波动率已收敛，可重仓)")
    else:
        print(f" ▶ 观望/博弈区间      : {iron_bottom:.1f}°C - {iron_top:.1f}°C (空间宽泛，不建议在中间开仓)")

    print(f"\n[ 传统盘口参考 ]")
    print(f" ▶ 目标盘口 : [ {b_low} - {b_high} °C ]")
    print(f" ▶ 安全边际 : {safety_margin:.2f}°C")

    status_icon = {'RED': '🔴 熔断', 'YELLOW': '🟡 预警', 'GREEN': '🟢 安全'}[risk_level]
    print(f"\n ▶ 综合风险状态 : {status_icon}")
    print(f" ▶ 核心提示     : {risk_msg}{stale_warning}")
    print(f"{'='*70}\n")

    # 输出 JSON 格式（用于 API 调用）
    if output_json:
        json_output = get_json_output(
            summary, latest_obs_dict, iron_bottom, iron_top, final_predicted,
            settlement_center, b_low, b_high, safety_margin, risk_level, risk_msg,
            altitude, sentinel_msg, stale_warning
        )
        print(json_output)


def get_json_output(summary, latest_obs_dict, iron_bottom, iron_top, final_predicted,
                    settlement_center, b_low, b_high, safety_margin, risk_level, risk_msg,
                    altitude, sentinel_msg, stale_warning):
    """生成 JSON 格式的输出"""
    import json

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

    # 确定交易状态
    if risk_level == 'RED':
        trading_status = 'VETO'
        trading_instruction = '立即市价平仓 / 绝对禁止开仓'
    elif summary['data_stale']:
        trading_status = 'WARNING'
        trading_instruction = '停止开仓 / 持仓防守 / 向上移动止损'
    elif risk_level == 'YELLOW':
        trading_status = 'WARNING'
        trading_instruction = '停止开仓 / 持仓防守 / 向上移动止损'
    else:
        trading_status = 'CLEAR'
        trading_instruction = '允许重仓狙击 (STRONG BUY)'

    result = {
        "stationId": STATION_ID,
        "latestTemp": summary['latest_temp'],
        "latestTime": summary['latest_time'].isoformat() if hasattr(summary['latest_time'], 'isoformat') else str(summary['latest_time']),
        "actualMax": summary['actual_max'],
        "wuMax": summary['wu_max'],
        "ecmwfBaseline": None,
        "ecmwfMax": None,
        "ecmwfMaxTime": None,
        "ecmwfBias": 0,
        "ironBottom": float(iron_bottom),
        "ironTop": float(iron_top),
        "predictedMax": float(final_predicted),
        "settlementCenter": settlement_center,
        "bracketLow": b_low,
        "bracketHigh": b_high,
        "safetyMargin": float(safety_margin),
        "riskLevel": risk_level,
        "riskMessage": risk_msg + stale_warning,
        "tradingStatus": trading_status,
        "tradingInstruction": trading_instruction,
        "solarAltitude": float(altitude),
        "sentinelMessage": sentinel_msg,
        "dataStale": summary['data_stale'],
        "dataAgeMinutes": float(summary['data_age_minutes']),
        "fallbackUsed": False,
        "fallbackSource": None,
        "recentMetars": recent_metars,
        "stationReadings": station_readings
    }

    return json.dumps(result, ensure_ascii=False)


if __name__ == "__main__":
    import sys
    output_json = '--json' in sys.argv
    run_analysis(output_json=output_json)
