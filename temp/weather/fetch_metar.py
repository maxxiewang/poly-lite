#!/usr/bin/env python3
"""
获取机场 METAR 报文
支持多个数据源: NOAA (美国国家气象局) 和 CheckWX
"""

import requests
import json
from datetime import datetime
import os

# 机场 ICAO 代码
AIRPORT_ICAO = "ZUUU"  # 成都双流机场

# NOAA 航空天气服务 API (免费)
NOAA_URL = f"https://aviationweather.gov/api/data/metar"

# CheckWX API (需要 API Key，可选)
CHECKWX_URL = "https://api.checkwx.com/metar"


def fetch_metar_noaa(icao):
    """从 NOAA 获取 METAR 报文"""
    params = {
        "ids": icao,
        "format": "json"
    }
    
    headers = {
        "User-Agent": "Mozilla/5.0 (compatible; METAR-Fetcher/1.0)"
    }
    
    try:
        response = requests.get(NOAA_URL, params=params, headers=headers, timeout=30)
        response.raise_for_status()
        data = response.json()
        return data
    except requests.exceptions.RequestException as e:
        print(f"NOAA 请求失败: {e}")
        return None


def fetch_metar_text(icao):
    """获取原始 METAR 文本格式"""
    params = {
        "ids": icao,
        "format": "raw"
    }
    
    headers = {
        "User-Agent": "Mozilla/5.0 (compatible; METAR-Fetcher/1.0)"
    }
    
    try:
        response = requests.get(NOAA_URL, params=params, headers=headers, timeout=30)
        response.raise_for_status()
        return response.text
    except requests.exceptions.RequestException as e:
        print(f"NOAA 文本请求失败: {e}")
        return None


def fetch_taf_noaa(icao):
    """从 NOAA 获取 TAF 预报"""
    url = "https://aviationweather.gov/api/data/taf"
    params = {
        "ids": icao,
        "format": "json"
    }
    
    headers = {
        "User-Agent": "Mozilla/5.0 (compatible; METAR-Fetcher/1.0)"
    }
    
    try:
        response = requests.get(url, params=params, headers=headers, timeout=30)
        response.raise_for_status()
        data = response.json()
        return data
    except requests.exceptions.RequestException as e:
        print(f"TAF 请求失败: {e}")
        return None


def save_response(data, data_type="metar"):
    """保存原始响应到 api_responses 文件夹"""
    timestamp = datetime.now().strftime("%Y-%m-%dT%H-%M-%S")
    filename = f"{AIRPORT_ICAO.lower()}-{data_type}-{timestamp}.json"
    filepath = os.path.join("api_responses", filename)
    
    os.makedirs("api_responses", exist_ok=True)
    
    with open(filepath, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    
    print(f"原始响应已保存到: {filepath}")
    return filepath


def parse_metar(metar_data):
    """解析 METAR 数据并打印可读格式"""
    if not metar_data or len(metar_data) == 0:
        print("无 METAR 数据")
        return
    
    # 获取最新的 METAR
    latest = metar_data[0]
    
    print("\n" + "="*70)
    print(f"机场: {latest.get('icaoId', 'N/A')} ({latest.get('name', 'N/A')})")
    print(f"观测时间: {latest.get('obsTime', 'N/A')}")
    print(f"原始 METAR: {latest.get('rawOb', 'N/A')}")
    print("="*70)
    
    print("\n【解码信息】")
    print(f"  报告类型: {latest.get('reportType', 'N/A')}")
    print(f"  温度: {latest.get('temp', 'N/A')}°C")
    print(f"  露点: {latest.get('dewp', 'N/A')}°C")
    print(f"  气压: {latest.get('altim', 'N/A')} hPa")
    print(f"  风速: {latest.get('wspd', 'N/A')} kt")
    print(f"  风向: {latest.get('wdir', 'N/A')}°")
    print(f"  阵风: {latest.get('wgst', 'N/A')} kt" if latest.get('wgst') else "  阵风: 无")
    print(f"  能见度: {latest.get('visib', 'N/A')} SM")
    
    # 云况
    clouds = latest.get('clouds', [])
    if clouds:
        print(f"\n  云况:")
        for cloud in clouds:
            cover = cloud.get('cover', 'N/A')
            base = cloud.get('base', 'N/A')
            print(f"    - {cover} @ {base} ft" if base != 'N/A' else f"    - {cover}")
    
    # 天气现象
    wx = latest.get('wxString', '')
    if wx:
        print(f"\n  天气现象: {wx}")
    
    # 飞行类别
    flight_cat = latest.get('flightCategory', 'N/A')
    cat_color = {
        'VFR': '\033[92m',  # 绿色
        'MVFR': '\033[93m', # 黄色
        'IFR': '\033[91m',  # 红色
        'LIFR': '\033[95m'  # 紫色
    }
    reset = '\033[0m'
    color = cat_color.get(flight_cat, '')
    print(f"\n  飞行类别: {color}{flight_cat}{reset}")
    
    print("\n" + "="*70)


def parse_taf(taf_data):
    """解析 TAF 数据"""
    if not taf_data or len(taf_data) == 0:
        print("无 TAF 数据")
        return
    
    taf = taf_data[0]
    
    print("\n" + "="*70)
    print(f"【TAF 预报】")
    print(f"机场: {taf.get('icaoId', 'N/A')}")
    print(f"发布时间: {taf.get('issueTime', 'N/A')}")
    print(f"有效时间: {taf.get('validTimeFrom', 'N/A')} - {taf.get('validTimeTo', 'N/A')}")
    print(f"原始 TAF: {taf.get('rawTAF', 'N/A')}")
    print("="*70)


def main():
    """主函数"""
    print(f"正在获取 {AIRPORT_ICAO} 的 METAR 报文...\n")
    
    # 获取 METAR JSON 数据
    metar_data = fetch_metar_noaa(AIRPORT_ICAO)
    if metar_data:
        save_response(metar_data, "metar")
        parse_metar(metar_data)
    
    # 获取原始 METAR 文本
    print("\n【原始 METAR 文本】")
    raw_metar = fetch_metar_text(AIRPORT_ICAO)
    if raw_metar:
        print(raw_metar)
    
    # 获取 TAF 预报
    print("\n")
    taf_data = fetch_taf_noaa(AIRPORT_ICAO)
    if taf_data:
        save_response(taf_data, "taf")
        parse_taf(taf_data)


if __name__ == "__main__":
    main()
