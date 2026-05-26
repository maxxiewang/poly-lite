#!/usr/bin/env python3
"""
抓取 FACT (开普敦国际机场) 今日最高温度
从 Wunderground Daily History 页面提取温度数据
"""
import requests
from bs4 import BeautifulSoup
import json
from datetime import datetime


def fahrenheit_to_celsius(f):
    """华氏度转摄氏度"""
    return round((f - 32) * 5 / 9)


def fetch_fact_today_max_temp():
    """
    抓取 FACT (开普敦国际机场) 今日最高温度
    URL: https://www.wunderground.com/history/daily/za/matroosfontein/FACT
    
    Returns:
        dict: 包含今日温度数据
    """
    today = datetime.now().strftime("%Y-%m-%d")
    url = f"https://www.wunderground.com/history/daily/za/matroosfontein/FACT/date/{today}"
    
    headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
    }
    
    response = requests.get(url, headers=headers, timeout=30)
    response.raise_for_status()
    
    # 解析 JSON
    soup = BeautifulSoup(response.text, 'html.parser')
    script_tag = soup.find('script', {'id': 'app-root-state'})
    
    if not script_tag:
        return None
    
    json_data = json.loads(script_tag.string)
    
    # 提取今日温度数据
    for key, value in json_data.items():
        if isinstance(value, dict) and 'b' in value:
            data = value['b']
            
            # 优先使用 temperatureMaxSince7Am (今天7点后的最高温度)
            if 'temperatureMaxSince7Am' in data:
                temp_f = data['temperatureMaxSince7Am']
                temp_c = fahrenheit_to_celsius(temp_f)
                
                return {
                    'date': today,
                    'station': 'FACT',
                    'location': 'Cape Town International Airport',
                    'temp_current_c': fahrenheit_to_celsius(data['temperature']) if 'temperature' in data else None,
                    'temp_current_f': data.get('temperature'),
                    'temp_max_c': temp_c,
                    'temp_max_f': temp_f,
                    'temp_max_24h_c': fahrenheit_to_celsius(data['temperatureMax24Hour']) if 'temperatureMax24Hour' in data else None,
                    'temp_max_24h_f': data.get('temperatureMax24Hour'),
                    'temp_min_c': fahrenheit_to_celsius(data['temperatureMin24Hour']) if 'temperatureMin24Hour' in data else None,
                    'temp_min_f': data.get('temperatureMin24Hour'),
                    'observation_time': data.get('validTimeLocal'),
                    'source': 'temperatureMaxSince7Am (今日7点后)',
                }
    
    return None


if __name__ == "__main__":
    station = "FACT"
    
    print("=" * 50)
    print(f"🌡️  FACT 今日温度 ({station})")
    print("   开普敦国际机场 (Cape Town International Airport)")
    print("=" * 50)
    
    result = fetch_fact_today_max_temp()
    
    if result:
        print(f"\n📅 日期: {result['date']}")
        if result['temp_current_c']:
            print(f"🌡️  当前温度: {result['temp_current_c']}°C ({result['temp_current_f']}°F)")
        print(f"🔥 今日最高温度: {result['temp_max_c']}°C ({result['temp_max_f']}°F)")
        print(f"   数据来源: {result['source']}")
        if result['temp_max_24h_c']:
            print(f"📊 24小时最高: {result['temp_max_24h_c']}°C (含昨天)")
        if result['temp_min_c']:
            print(f"❄️  24小时最低: {result['temp_min_c']}°C ({result['temp_min_f']}°F)")
        print("=" * 50)
    else:
        print("❌ 未能获取今日最高温度")
