#!/usr/bin/env python3
"""
抓取香港天文台(HKO)区域气温数据
"""
import requests
import json
import re
from datetime import datetime


def fetch_hko_temperature():
    """从HKO获取气温数据"""
    
    # 尝试获取自动气象站数据
    # HKO通常有JSON API接口
    
    urls_to_try = [
        # 自动气象站实时数据
        "https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=tc",
        # 区域天气数据
        "https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=flw&lang=tc",
    ]
    
    results = {}
    
    for url in urls_to_try:
        try:
            print(f"尝试获取: {url}")
            headers = {
                'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
            }
            resp = requests.get(url, headers=headers, timeout=30)
            resp.raise_for_status()
            data = resp.json()
            
            # 保存原始响应
            timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
            output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/hko_{timestamp}.json"
            
            import os
            os.makedirs(os.path.dirname(output_file), exist_ok=True)
            
            with open(output_file, 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            print(f"数据已保存到: {output_file}")
            
            results[url] = data
            
            # 解析气温数据
            if 'temperature' in data:
                print("\n气温数据:")
                temp_data = data['temperature']
                if isinstance(temp_data, dict) and 'data' in temp_data:
                    for station in temp_data['data']:
                        place = station.get('place', 'Unknown')
                        value = station.get('value', 'N/A')
                        unit = temp_data.get('unit', '°C')
                        print(f"  {place}: {value}{unit}")
                else:
                    print(f"  {temp_data}")
            
            # 解析自动气象站数据
            if 'rainfall' in data:
                print("\n降雨数据:")
                rain_data = data['rainfall']
                if isinstance(rain_data, dict) and 'data' in rain_data:
                    for station in rain_data['data']:
                        place = station.get('place', 'Unknown')
                        value = station.get('max', station.get('value', 'N/A'))
                        unit = rain_data.get('unit', 'mm')
                        print(f"  {place}: {value}{unit}")
            
            # 解析湿度数据
            if 'humidity' in data:
                print("\n湿度数据:")
                humidity_data = data['humidity']
                if isinstance(humidity_data, dict) and 'data' in humidity_data:
                    for station in humidity_data['data']:
                        place = station.get('place', 'Unknown')
                        value = station.get('value', 'N/A')
                        unit = humidity_data.get('unit', '%')
                        print(f"  {place}: {value}{unit}")
                        
        except Exception as e:
            print(f"请求失败: {e}")
            continue
    
    return results


def fetch_hko_regional_weather():
    """获取HKO区域天气数据（从网页抓取）"""
    
    url = "https://www.hko.gov.hk/tc/wxinfo/awsgis/regional_portal.html"
    
    try:
        print(f"\n尝试获取网页: {url}")
        headers = {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        }
        resp = requests.get(url, headers=headers, timeout=30)
        resp.raise_for_status()
        
        html = resp.text
        
        # 保存HTML
        timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
        output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/hko_regional_{timestamp}.html"
        
        import os
        os.makedirs(os.path.dirname(output_file), exist_ok=True)
        
        with open(output_file, 'w', encoding='utf-8') as f:
            f.write(html)
        print(f"网页已保存到: {output_file}")
        
        # 尝试从HTML中提取数据
        # 通常数据会以JavaScript变量的形式存在
        
        # 查找温度数据
        temp_patterns = [
            r'var\s+temperature\s*=\s*(\{[^;]+\});',
            r'"temperature":\s*(\{[^}]+\})',
            r'temp[^"]*":\s*([\d.]+)',
        ]
        
        for pattern in temp_patterns:
            matches = re.findall(pattern, html, re.IGNORECASE)
            if matches:
                print(f"\n找到温度数据匹配: {matches[:3]}")  # 只显示前3个
        
        # 查找JSON数据
        json_patterns = [
            r'var\s+\w+Data\s*=\s*(\{[\s\S]*?\});',
            r'var\s+\w+\s*=\s*(\[[\s\S]*?\]);',
        ]
        
        for pattern in json_patterns:
            matches = re.findall(pattern, html)
            if matches:
                print(f"\n找到JSON数据变量")
                for i, match in enumerate(matches[:2]):  # 只显示前2个
                    try:
                        # 尝试解析JSON
                        data = json.loads(match)
                        print(f"  变量 {i+1}: 类型={type(data).__name__}, 键={list(data.keys())[:5] if isinstance(data, dict) else 'N/A'}")
                    except:
                        print(f"  变量 {i+1}: 无法解析JSON，长度={len(match)}")
        
        return html
        
    except Exception as e:
        print(f"请求失败: {e}")
        return None


def fetch_hko_api_data():
    """尝试获取HKO API数据"""
    
    # HKO开放数据API
    api_endpoints = [
        # 当前天气报告
        ("https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=tc", "实时天气"),
        # 9天天气预报
        ("https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=fnd&lang=tc", "9天预报"),
        # 本地天气预报
        ("https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=flw&lang=tc", "本地预报"),
    ]
    
    all_data = {}
    
    for url, name in api_endpoints:
        try:
            print(f"\n获取 {name}...")
            headers = {
                'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
            }
            resp = requests.get(url, headers=headers, timeout=30)
            resp.raise_for_status()
            data = resp.json()
            all_data[name] = data
            
            # 保存
            timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
            output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/hko_{name}_{timestamp}.json"
            
            import os
            os.makedirs(os.path.dirname(output_file), exist_ok=True)
            
            with open(output_file, 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            
            print(f"  已保存: {output_file}")
            
            # 显示关键数据
            if 'temperature' in data:
                print(f"  气温数据: {len(data['temperature'].get('data', []))} 个站点")
            if 'humidity' in data:
                print(f"  湿度数据: {len(data['humidity'].get('data', []))} 个站点")
            if 'rainfall' in data:
                print(f"  降雨数据: {len(data['rainfall'].get('data', []))} 个站点")
                
        except Exception as e:
            print(f"  失败: {e}")
    
    return all_data


if __name__ == "__main__":
    print("=" * 60)
    print("香港天文台(HKO)气温数据抓取")
    print(f"运行时间: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    print("=" * 60)
    
    # 方法1: 使用开放数据API
    print("\n【方法1】使用HKO开放数据API...")
    api_data = fetch_hko_api_data()
    
    # 方法2: 尝试从网页抓取
    print("\n【方法2】从区域天气门户网页抓取...")
    html_data = fetch_hko_regional_weather()
    
    print("\n" + "=" * 60)
    print("抓取完成")
    print("=" * 60)
