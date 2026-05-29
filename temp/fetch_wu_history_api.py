#!/usr/bin/env python3
"""
直接调用Weather Underground API获取历史逐小时数据
"""
import requests
import json
from datetime import datetime


def fetch_wu_history():
    """获取Weather Underground历史数据"""
    
    # Weather Underground历史数据API（从页面分析得出）
    # 需要构造正确的请求
    
    base_url = "https://api.weather.com/v1/location/ZSPD:9:CN/observations/historical.json"
    
    params = {
        'apiKey': 'e1f10a1e78da46f5b10a1e78da96f525',
        'units': 'm',  # 公制单位
        'startDate': '20260529',
        'endDate': '20260529',
    }
    
    try:
        print(f"请求: {base_url}")
        print(f"参数: {params}")
        
        headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Origin': 'https://www.wunderground.com',
            'Referer': 'https://www.wunderground.com/',
        }
        
        resp = requests.get(base_url, params=params, headers=headers, timeout=30)
        
        print(f"\n状态码: {resp.status_code}")
        
        if resp.status_code == 200:
            data = resp.json()
            
            # 保存
            timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
            output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_history_{timestamp}.json"
            
            import os
            os.makedirs(os.path.dirname(output_file), exist_ok=True)
            
            with open(output_file, 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            
            print(f"✓ 数据已保存: {output_file}")
            print(f"  数据键: {list(data.keys())[:10]}")
            
            # 显示观测数据
            if 'observations' in data:
                obs = data['observations']
                print(f"\n  观测数据点数: {len(obs)}")
                if len(obs) > 0:
                    print(f"  第一条记录: {obs[0]}")
            
            return data
        else:
            print(f"✗ 请求失败: {resp.text[:300]}")
            return None
            
    except Exception as e:
        print(f"✗ 错误: {e}")
        import traceback
        traceback.print_exc()
        return None


def fetch_wu_alternative():
    """尝试其他WU API端点"""
    
    endpoints = [
        # 尝试不同的API版本
        "https://api.weather.com/v3/wx/observations/historical",
        "https://api.weather.com/v2/observations/historical",
    ]
    
    for endpoint in endpoints:
        try:
            print(f"\n{'='*60}")
            print(f"尝试: {endpoint}")
            print('='*60)
            
            params = {
                'apiKey': 'e1f10a1e78da46f5b10a1e78da96f525',
                'geocode': '31.15,121.803',
                'units': 'm',
                'language': 'en-US',
                'format': 'json',
                'date': '20260529',
            }
            
            headers = {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                'Origin': 'https://www.wunderground.com',
                'Referer': 'https://www.wunderground.com/',
            }
            
            resp = requests.get(endpoint, params=params, headers=headers, timeout=30)
            
            print(f"状态码: {resp.status_code}")
            
            if resp.status_code == 200:
                data = resp.json()
                print(f"✓ 成功!")
                print(f"  数据键: {list(data.keys())[:10]}")
                return data
            else:
                print(f"✗ {resp.text[:200]}")
                
        except Exception as e:
            print(f"✗ 错误: {e}")
    
    return None


if __name__ == "__main__":
    print("=" * 60)
    print("获取Weather Underground历史逐小时数据")
    print("=" * 60)
    
    # 方法1: 直接调用历史API
    print("\n【方法1】调用历史数据API...")
    history_data = fetch_wu_history()
    
    # 方法2: 尝试其他端点
    print("\n【方法2】尝试其他API端点...")
    alt_data = fetch_wu_alternative()
    
    print("\n" + "=" * 60)
    print("完成")
    print("=" * 60)
