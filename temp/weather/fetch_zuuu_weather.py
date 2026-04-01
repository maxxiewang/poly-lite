#!/usr/bin/env python3
"""
获取成都双流机场 (ZUUU) 的 Open-Meteo 天气报文
坐标: 30.5785°N, 103.9471°E
"""

import requests
import json
from datetime import datetime
import os

# ZUUU 机场坐标
LATITUDE = 30.5785
LONGITUDE = 103.9471

# Open-Meteo API 端点
URL = "https://api.open-meteo.com/v1/forecast"

# 请求参数 - 获取当前天气和预报
params = {
    "latitude": LATITUDE,
    "longitude": LONGITUDE,
    "current": ["temperature_2m", "relative_humidity_2m", "apparent_temperature", 
                "precipitation", "weather_code", "wind_speed_10m", "wind_direction_10m",
                "wind_gusts_10m", "pressure_msl", "cloud_cover"],
    "hourly": ["temperature_2m", "relative_humidity_2m", "precipitation_probability", 
               "weather_code", "visibility", "wind_speed_10m", "wind_direction_10m",
               "pressure_msl"],
    "daily": ["weather_code", "temperature_2m_max", "temperature_2m_min", 
              "precipitation_sum", "wind_speed_10m_max"],
    "timezone": "Asia/Shanghai",
    "forecast_days": 3
}

def fetch_weather():
    """获取天气数据"""
    try:
        response = requests.get(URL, params=params, timeout=30)
        response.raise_for_status()
        data = response.json()
        return data
    except requests.exceptions.RequestException as e:
        print(f"请求失败: {e}")
        return None

def save_response(data):
    """保存原始响应到 api_responses 文件夹"""
    timestamp = datetime.now().strftime("%Y-%m-%dT%H-%M-%S")
    filename = f"zuuu-weather-{timestamp}.json"
    filepath = os.path.join("api_responses", filename)
    
    os.makedirs("api_responses", exist_ok=True)
    
    with open(filepath, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    
    print(f"原始响应已保存到: {filepath}")
    return filepath

def print_weather_report(data):
    """打印天气报文"""
    if not data:
        print("无法获取天气数据")
        return
    
    current = data.get('current', {})
    
    print("\n" + "="*60)
    print(f"成都双流机场 (ZUUU) 天气报文")
    print(f"坐标: {LATITUDE}°N, {LONGITUDE}°E")
    print(f"时间: {current.get('time', 'N/A')}")
    print("="*60)
    
    # 当前天气
    print("\n【当前天气】")
    print(f"  温度: {current.get('temperature_2m', 'N/A')}°C")
    print(f"  体感温度: {current.get('apparent_temperature', 'N/A')}°C")
    print(f"  相对湿度: {current.get('relative_humidity_2m', 'N/A')}%")
    print(f"  气压: {current.get('pressure_msl', 'N/A')} hPa")
    print(f"  云量: {current.get('cloud_cover', 'N/A')}%")
    print(f"  降水量: {current.get('precipitation', 'N/A')} mm")
    
    # 风况
    print("\n【风况】")
    print(f"  风速: {current.get('wind_speed_10m', 'N/A')} km/h")
    print(f"  风向: {current.get('wind_direction_10m', 'N/A')}°")
    print(f"  阵风: {current.get('wind_gusts_10m', 'N/A')} km/h")
    
    # 天气代码
    weather_code = current.get('weather_code', 'N/A')
    weather_desc = get_weather_description(weather_code)
    print(f"\n  天气状况: {weather_desc} (代码: {weather_code})")
    
    # 未来预报
    daily = data.get('daily', {})
    if daily:
        print("\n【未来3天预报】")
        for i, date in enumerate(daily.get('time', [])[:3]):
            max_temp = daily.get('temperature_2m_max', [])[i] if i < len(daily.get('temperature_2m_max', [])) else 'N/A'
            min_temp = daily.get('temperature_2m_min', [])[i] if i < len(daily.get('temperature_2m_min', [])) else 'N/A'
            code = daily.get('weather_code', [])[i] if i < len(daily.get('weather_code', [])) else 'N/A'
            desc = get_weather_description(code)
            print(f"  {date}: {min_temp}°C ~ {max_temp}°C, {desc}")
    
    print("\n" + "="*60)

def get_weather_description(code):
    """根据天气代码获取描述"""
    weather_codes = {
        0: "晴朗",
        1: "主要晴朗", 2: "部分多云", 3: "阴天",
        45: "雾", 48: "雾凇",
        51: "毛毛雨(轻)", 53: "毛毛雨(中)", 55: "毛毛雨(密)",
        56: "冻雨(轻)", 57: "冻雨(密)",
        61: "雨(轻)", 63: "雨(中)", 65: "雨(大)",
        66: "冻雨(轻)", 67: "冻雨(重)",
        71: "雪(轻)", 73: "雪(中)", 75: "雪(重)", 77: "雪粒",
        80: "阵雨(轻)", 81: "阵雨(中)", 82: "阵雨(强)",
        85: "阵雪(轻)", 86: "阵雪(强)",
        95: "雷雨(轻/中)", 96: "雷雨伴冰雹(轻)", 99: "雷雨伴冰雹(重)"
    }
    return weather_codes.get(code, f"未知({code})")

if __name__ == "__main__":
    print("正在获取 ZUUU 天气数据...")
    weather_data = fetch_weather()
    
    if weather_data:
        # 保存原始响应
        saved_path = save_response(weather_data)
        # 打印天气报文
        print_weather_report(weather_data)
    else:
        print("获取天气数据失败")
