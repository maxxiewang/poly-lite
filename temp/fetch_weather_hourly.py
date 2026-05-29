#!/usr/bin/env python3
"""
获取Weather.com逐小时天气数据
"""
import requests
import json
from datetime import datetime


def fetch_hourly_data():
    """获取逐小时天气数据"""
    
    # The Weather Company API - 逐小时预报
    # 注意：这个API可能有限制，需要正确的API Key
    
    urls_to_try = [
        # 逐小时预报 (5天)
        "https://api.weather.com/v3/wx/forecast/hourly/5day?apiKey=e1f10a1e78da46f5b10a1e78da96f525&geocode=31.15,121.803&units=m&language=zh-CN&format=json",
        
        # 逐小时历史数据 (需要不同的endpoint)
        "https://api.weather.com/v3/wx/observations/historical?apiKey=e1f10a1e78da46f5b10a1e78da96f525&geocode=31.15,121.803&units=m&language=zh-CN&format=json",
        
        # 当前观测
        "https://api.weather.com/v3/wx/observations/current?apiKey=e1f10a1e78da46f5b10a1e78da96f525&geocode=31.15,121.803&units=m&language=zh-CN&format=json",
    ]
    
    results = {}
    
    for url in urls_to_try:
        try:
            print(f"\n尝试获取: {url[:80]}...")
            headers = {
                'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
            }
            resp = requests.get(url, headers=headers, timeout=30)
            
            print(f"  状态码: {resp.status_code}")
            
            if resp.status_code == 200:
                data = resp.json()
                
                # 保存数据
                timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
                endpoint = url.split('/')[-1].split('?')[0]
                output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/weather_{endpoint}_{timestamp}.json"
                
                import os
                os.makedirs(os.path.dirname(output_file), exist_ok=True)
                
                with open(output_file, 'w', encoding='utf-8') as f:
                    json.dump(data, f, ensure_ascii=False, indent=2)
                
                print(f"  数据已保存: {output_file}")
                
                # 显示数据结构
                print(f"  数据键: {list(data.keys())[:10]}")
                
                # 如果是逐小时数据，显示样本
                if 'temperature' in data or 'temperatures' in data:
                    temps = data.get('temperature', data.get('temperatures', []))
                    if isinstance(temps, list) and len(temps) > 0:
                        print(f"  温度数据点数: {len(temps)}")
                        print(f"  前5个温度: {temps[:5]}")
                
                results[endpoint] = data
                
            else:
                print(f"  请求失败: {resp.text[:200]}")
                
        except Exception as e:
            print(f"  错误: {e}")
    
    return results


def fetch_wunderground_hourly():
    """尝试从Weather Underground获取逐小时数据"""
    
    # Weather Underground历史数据页面
    url = "https://www.wunderground.com/history/daily/cn/shanghai/ZSPD"
    
    try:
        print("\n" + "=" * 60)
        print("尝试获取Weather Underground逐小时数据...")
        print("=" * 60)
        
        headers = {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        }
        
        resp = requests.get(url, headers=headers, timeout=30)
        resp.raise_for_status()
        html = resp.text
        
        # 查找逐小时数据
        # 通常在JavaScript变量中
        import re
        
        # 查找包含小时数据的JSON
        patterns = [
            r'var\s+hourlyData\s*=\s*(\[.*?\]);',
            r'"hourly":\s*(\[.*?\])',
            r'observations.*?(\[.*?\])',
        ]
        
        for pattern in patterns:
            matches = re.findall(pattern, html, re.DOTALL)
            if matches:
                print(f"\n找到匹配: {pattern[:30]}...")
                for match in matches[:2]:
                    print(f"  数据长度: {len(match)}")
                    try:
                        data = json.loads(match)
                        print(f"  成功解析，类型: {type(data)}")
                        if isinstance(data, list) and len(data) > 0:
                            print(f"  数据点数: {len(data)}")
                            print(f"  第一条记录: {data[0]}")
                    except:
                        pass
        
        return html
        
    except Exception as e:
        print(f"错误: {e}")
        return None


if __name__ == "__main__":
    print("=" * 60)
    print("获取逐小时天气数据")
    print("=" * 60)
    
    # 方法1: 直接调用Weather.com API
    print("\n【方法1】调用Weather.com API...")
    api_data = fetch_hourly_data()
    
    # 方法2: 从WU页面提取
    print("\n【方法2】从Weather Underground页面提取...")
    html_data = fetch_wunderground_hourly()
    
    print("\n" + "=" * 60)
    print("完成")
    print("=" * 60)
