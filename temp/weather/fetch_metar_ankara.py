#!/usr/bin/env python3
"""
获取安卡拉机场 METAR 和 TAF 报文
- METAR: 获取当前时间往前6个节点的数据
- TAF: 获取原始预报数据
"""

import requests
import json
from datetime import datetime, timedelta
import os

# 安卡拉机场 ICAO 代码
AIRPORT_ICAO = "LTAC"  # 安卡拉埃森博阿国际机场 (Ankara Esenboga International Airport)

# NOAA 航空天气服务 API
NOAA_METAR_URL = "https://aviationweather.gov/api/data/metar"
NOAA_TAF_URL = "https://aviationweather.gov/api/data/taf"


def fetch_metar_noaa(icao, hours=6):
    """
    从 NOAA 获取 METAR 报文
    
    Args:
        icao: 机场 ICAO 代码
        hours: 获取过去多少小时的数据（默认6小时，约6个节点）
    """
    params = {
        "ids": icao,
        "format": "json",
        "hours": hours
    }
    
    headers = {
        "User-Agent": "Mozilla/5.0 (compatible; METAR-Fetcher/1.0)"
    }
    
    try:
        response = requests.get(NOAA_METAR_URL, params=params, headers=headers, timeout=30)
        response.raise_for_status()
        data = response.json()
        return data
    except requests.exceptions.RequestException as e:
        print(f"NOAA METAR 请求失败: {e}")
        return None


def fetch_metar_raw(icao, hours=6):
    """获取原始 METAR 文本格式"""
    params = {
        "ids": icao,
        "format": "raw",
        "hours": hours
    }
    
    headers = {
        "User-Agent": "Mozilla/5.0 (compatible; METAR-Fetcher/1.0)"
    }
    
    try:
        response = requests.get(NOAA_METAR_URL, params=params, headers=headers, timeout=30)
        response.raise_for_status()
        return response.text
    except requests.exceptions.RequestException as e:
        print(f"NOAA 原始 METAR 请求失败: {e}")
        return None


def fetch_taf_noaa(icao):
    """从 NOAA 获取 TAF 预报 (JSON格式)"""
    params = {
        "ids": icao,
        "format": "json"
    }
    
    headers = {
        "User-Agent": "Mozilla/5.0 (compatible; METAR-Fetcher/1.0)"
    }
    
    try:
        response = requests.get(NOAA_TAF_URL, params=params, headers=headers, timeout=30)
        response.raise_for_status()
        data = response.json()
        return data
    except requests.exceptions.RequestException as e:
        print(f"NOAA TAF 请求失败: {e}")
        return None


def fetch_taf_raw(icao):
    """获取原始 TAF 文本格式"""
    params = {
        "ids": icao,
        "format": "raw"
    }
    
    headers = {
        "User-Agent": "Mozilla/5.0 (compatible; METAR-Fetcher/1.0)"
    }
    
    try:
        response = requests.get(NOAA_TAF_URL, params=params, headers=headers, timeout=30)
        response.raise_for_status()
        return response.text
    except requests.exceptions.RequestException as e:
        print(f"NOAA 原始 TAF 请求失败: {e}")
        return None


def save_json(data, data_type="metar"):
    """
    保存数据到 JSON 文件，文件名使用当前时间
    
    Args:
        data: 要保存的数据
        data_type: 数据类型 (metar/taf)
    """
    timestamp = datetime.now().strftime("%Y-%m-%dT%H-%M-%S")
    filename = f"{AIRPORT_ICAO.lower()}-{data_type}-{timestamp}.json"
    filepath = os.path.join("api_responses", filename)
    
    os.makedirs("api_responses", exist_ok=True)
    
    with open(filepath, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    
    print(f"JSON 数据已保存到: {filepath}")
    return filepath


def save_raw(data, data_type="metar"):
    """
    保存原始文本数据到文件
    
    Args:
        data: 要保存的原始文本
        data_type: 数据类型 (metar/taf)
    """
    timestamp = datetime.now().strftime("%Y-%m-%dT%H-%M-%S")
    filename = f"{AIRPORT_ICAO.lower()}-{data_type}-raw-{timestamp}.txt"
    filepath = os.path.join("api_responses", filename)
    
    os.makedirs("api_responses", exist_ok=True)
    
    with open(filepath, 'w', encoding='utf-8') as f:
        f.write(data)
    
    print(f"原始数据已保存到: {filepath}")
    return filepath


def parse_metar_list(metar_data):
    """解析并打印 METAR 数据列表"""
    if not metar_data or len(metar_data) == 0:
        print("无 METAR 数据")
        return
    
    print(f"\n{'='*70}")
    print(f"机场: {AIRPORT_ICAO} (安卡拉埃森博阿国际机场)")
    print(f"获取节点数: {len(metar_data)}")
    print(f"{'='*70}")
    
    for i, metar in enumerate(metar_data, 1):
        print(f"\n【节点 {i}】")
        print(f"  观测时间: {metar.get('obsTime', 'N/A')}")
        print(f"  原始报文: {metar.get('rawOb', 'N/A')}")
        print(f"  温度: {metar.get('temp', 'N/A')}°C")
        print(f"  露点: {metar.get('dewp', 'N/A')}°C")
        print(f"  气压: {metar.get('altim', 'N/A')} hPa")
        print(f"  风速: {metar.get('wspd', 'N/A')} kt")
        print(f"  风向: {metar.get('wdir', 'N/A')}°")
        print(f"  能见度: {metar.get('visib', 'N/A')} SM")
        print(f"  飞行类别: {metar.get('flightCategory', 'N/A')}")


def parse_taf(taf_data):
    """解析 TAF 数据"""
    if not taf_data or len(taf_data) == 0:
        print("\n无 TAF 数据")
        return
    
    taf = taf_data[0]
    
    print(f"\n{'='*70}")
    print(f"【TAF 预报】")
    print(f"机场: {taf.get('icaoId', 'N/A')}")
    print(f"发布时间: {taf.get('issueTime', 'N/A')}")
    print(f"有效时间: {taf.get('validTimeFrom', 'N/A')} - {taf.get('validTimeTo', 'N/A')}")
    print(f"{'='*70}")
    
    # 打印原始 TAF
    print(f"\n原始 TAF 报文:")
    print(taf.get('rawTAF', 'N/A'))
    
    # 打印预报时段
    forecast_groups = taf.get('fcsts', [])
    if forecast_groups:
        print(f"\n预报时段详情:")
        for i, fcst in enumerate(forecast_groups, 1):
            print(f"\n  时段 {i}:")
            print(f"    时间: {fcst.get('timeFrom', 'N/A')} - {fcst.get('timeTo', 'N/A')}")
            print(f"    风向: {fcst.get('wdir', 'N/A')}°")
            print(f"    风速: {fcst.get('wspd', 'N/A')} kt")
            print(f"    能见度: {fcst.get('visib', 'N/A')} SM")
            
            # 云况
            clouds = fcst.get('clouds', [])
            if clouds:
                print(f"    云况:")
                for cloud in clouds:
                    cover = cloud.get('cover', 'N/A')
                    base = cloud.get('base', 'N/A')
                    print(f"      - {cover} @ {base} ft" if base != 'N/A' else f"      - {cover}")


def main():
    """主函数"""
    print(f"正在获取 {AIRPORT_ICAO} (安卡拉埃森博阿国际机场) 的气象数据...")
    print(f"当前时间: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    
    # ========== 获取 METAR 数据 (6个节点) ==========
    print(f"\n{'='*70}")
    print("【METAR 数据 - 最近6个节点】")
    print(f"{'='*70}")
    
    # 获取 METAR JSON 数据 (6小时，约6个节点)
    metar_data = fetch_metar_noaa(AIRPORT_ICAO, hours=6)
    if metar_data:
        save_json(metar_data, "metar")
        parse_metar_list(metar_data)
    
    # 获取原始 METAR 文本
    print(f"\n{'='*70}")
    print("【原始 METAR 文本】")
    print(f"{'='*70}")
    raw_metar = fetch_metar_raw(AIRPORT_ICAO, hours=6)
    if raw_metar:
        print(raw_metar)
        save_raw(raw_metar, "metar")
    
    # ========== 获取 TAF 数据 ==========
    print(f"\n{'='*70}")
    print("【TAF 预报数据】")
    print(f"{'='*70}")
    
    # 获取 TAF JSON 数据
    taf_data = fetch_taf_noaa(AIRPORT_ICAO)
    if taf_data:
        save_json(taf_data, "taf")
        parse_taf(taf_data)
    
    # 获取原始 TAF 文本
    print(f"\n{'='*70}")
    print("【原始 TAF 文本】")
    print(f"{'='*70}")
    raw_taf = fetch_taf_raw(AIRPORT_ICAO)
    if raw_taf:
        print(raw_taf)
        save_raw(raw_taf, "taf")
    
    print(f"\n{'='*70}")
    print("数据获取完成!")
    print(f"{'='*70}")


if __name__ == "__main__":
    main()
