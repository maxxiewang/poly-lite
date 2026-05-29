#!/usr/bin/env python3
"""
直接调用Weather Underground API获取逐小时数据
"""
import requests
import json
from datetime import datetime


def fetch_wu_api():
    """尝试获取WU API数据"""
    
    # Weather Underground API端点（可能需要认证）
    base_url = "https://api.weather.com/v3/wx"
    api_key = "e1f10a1e78da46f5b10a1e78da96f525"
    
    endpoints = [
        # 逐小时预报
        f"{base_url}/forecast/hourly/5day?apiKey={api_key}&geocode=31.15,121.803&units=m&language=en-US&format=json",
        
        # 逐小时历史数据（需要日期参数）
        f"{base_url}/observations/historical?apiKey={api_key}&geocode=31.15,121.803&units=m&language=en-US&format=json&date=20260529",
        
        # 当前观测
        f"{base_url}/observations/current?apiKey={api_key}&geocode=31.15,121.803&units=m&language=en-US&format=json",
        
        # 使用ICAO代码
        f"{base_url}/observations/current?apiKey={api_key}&icaoCode=ZSPD&units=m&language=en-US&format=json",
    ]
    
    results = {}
    
    for url in endpoints:
        try:
            print(f"\n{'='*60}")
            print(f"请求: {url[:70]}...")
            print('='*60)
            
            headers = {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                'Origin': 'https://www.wunderground.com',
                'Referer': 'https://www.wunderground.com/',
            }
            
            resp = requests.get(url, headers=headers, timeout=30)
            
            print(f"状态码: {resp.status_code}")
            
            if resp.status_code == 200:
                data = resp.json()
                
                # 保存
                timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
                endpoint_name = url.split('/')[-1].split('?')[0]
                output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wu_{endpoint_name}_{timestamp}.json"
                
                import os
                os.makedirs(os.path.dirname(output_file), exist_ok=True)
                
                with open(output_file, 'w', encoding='utf-8') as f:
                    json.dump(data, f, ensure_ascii=False, indent=2)
                
                print(f"✓ 数据已保存: {output_file}")
                print(f"  数据键: {list(data.keys())[:10]}")
                
                # 显示温度数据
                if 'temperature' in data:
                    temps = data['temperature']
                    if isinstance(temps, list):
                        print(f"  温度数据点数: {len(temps)}")
                        print(f"  温度范围: {min(temps)}°C - {max(temps)}°C")
                
                results[endpoint_name] = data
                
            else:
                print(f"✗ 请求失败: {resp.text[:200]}")
                
        except Exception as e:
            print(f"✗ 错误: {e}")
    
    return results


def fetch_open_meteo():
    """使用Open-Meteo API获取免费的小时天气数据"""
    
    print("\n" + "="*60)
    print("尝试Open-Meteo API（免费开源）...")
    print("="*60)
    
    # Open-Meteo API - 免费，无需API Key
    # 上海浦东机场坐标: 31.1443, 121.8083
    url = "https://api.open-meteo.com/v1/forecast"
    
    params = {
        'latitude': 31.1443,
        'longitude': 121.8083,
        'hourly': ['temperature_2m', 'relative_humidity_2m', 'dew_point_2m', 
                   'precipitation', 'weather_code', 'surface_pressure',
                   'wind_speed_10m', 'wind_direction_10m'],
        'timezone': 'Asia/Shanghai',
        'forecast_days': 1,
    }
    
    try:
        resp = requests.get(url, params=params, timeout=30)
        resp.raise_for_status()
        data = resp.json()
        
        # 保存
        timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
        output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/openmeteo_hourly_{timestamp}.json"
        
        import os
        os.makedirs(os.path.dirname(output_file), exist_ok=True)
        
        with open(output_file, 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        
        print(f"✓ 数据已保存: {output_file}")
        
        # 显示数据
        if 'hourly' in data:
            hourly = data['hourly']
            print(f"\n逐小时数据:")
            print(f"  时间点数: {len(hourly.get('time', []))}")
            print(f"  温度范围: {min(hourly.get('temperature_2m', []))}°C - {max(hourly.get('temperature_2m', []))}°C")
            
            # 显示前10个小时的数据
            print(f"\n前10个小时数据:")
            print(f"{'时间':<20} {'温度(°C)':<10} {'湿度(%)':<10} {'露点(°C)':<10} {'风速(km/h)':<12}")
            print("-" * 70)
            
            times = hourly.get('time', [])
            temps = hourly.get('temperature_2m', [])
            humidity = hourly.get('relative_humidity_2m', [])
            dewpoint = hourly.get('dew_point_2m', [])
            wind_speed = hourly.get('wind_speed_10m', [])
            
            for i in range(min(10, len(times))):
                time_str = times[i][11:16] if len(times[i]) > 16 else times[i]  # 只显示HH:MM
                print(f"{time_str:<20} {temps[i]:<10} {humidity[i]:<10} {dewpoint[i]:<10} {wind_speed[i]:<12}")
        
        return data
        
    except Exception as e:
        print(f"✗ 错误: {e}")
        return None


if __name__ == "__main__":
    print("=" * 60)
    print("获取逐小时天气数据")
    print("=" * 60)
    
    # 方法1: Weather.com API（可能需要认证）
    print("\n【方法1】Weather.com API...")
    wu_data = fetch_wu_api()
    
    # 方法2: Open-Meteo API（免费）
    print("\n【方法2】Open-Meteo API（免费开源）...")
    openmeteo_data = fetch_open_meteo()
    
    print("\n" + "=" * 60)
    print("完成")
    print("=" * 60)
