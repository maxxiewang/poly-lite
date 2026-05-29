#!/usr/bin/env python3
"""
使用提取的token调用Weather Underground历史数据API
"""
import requests
import json
from datetime import datetime


def fetch_with_token():
    """使用JWT token获取历史数据"""
    
    # 从页面提取的token (需要完整解码)
    jwt_token = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJod"  # 不完整，需要完整token
    
    # 从页面提取的API Keys
    api_keys = {
        'WU_LEGACY_API_KEY': 'd8585d80376a429e',
        'DSX_API_KEY': '7bb1c920-7027-4289-9c96-ae5e263980bc',
        'UPS_API_KEY': '3254cfcb-90e3-4af5-819f-d79ea7e2382f',
        'SUN_API_KEY': 'e1f10a1e78da46f5b10a1e78da96f525',
        'WX_API_KEY': '5c241d89f91274015a577e3e17d43370',
    }
    
    # 尝试不同的API端点和key
    endpoints = [
        # PWS历史数据API
        {
            'url': 'https://api.weather.com/v2/pws/history/all',
            'params': {
                'stationId': 'ZSPD',
                'format': 'json',
                'date': '20260529',
                'units': 'm',
            },
            'keys': ['SUN_API_KEY', 'SUN_PWS_HISTORY_API_KEY'],
        },
        # 观测历史数据
        {
            'url': 'https://api.weather.com/v1/location/ZSPD:9:CN/observations/historical.json',
            'params': {
                'units': 'm',
                'startDate': '20260529',
                'endDate': '20260529',
            },
            'keys': ['SUN_API_KEY', 'WU_LEGACY_API_KEY'],
        },
        # DSX API
        {
            'url': 'https://dsx.weather.com/wxd/v2/PastObsAvg',
            'params': {
                'geocode': '31.15,121.803',
                'date': '20260529',
                'units': 'm',
            },
            'keys': ['DSX_API_KEY'],
        },
    ]
    
    for endpoint in endpoints:
        url = endpoint['url']
        base_params = endpoint['params']
        
        for key_name in endpoint['keys']:
            api_key = api_keys.get(key_name)
            if not api_key:
                continue
            
            try:
                print(f"\n{'='*60}")
                print(f"尝试: {url[:50]}...")
                print(f"使用Key: {key_name}")
                print('='*60)
                
                params = base_params.copy()
                params['apiKey'] = api_key
                
                headers = {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                    'Origin': 'https://www.wunderground.com',
                    'Referer': 'https://www.wunderground.com/',
                }
                
                resp = requests.get(url, params=params, headers=headers, timeout=30)
                
                print(f"状态码: {resp.status_code}")
                
                if resp.status_code == 200:
                    data = resp.json()
                    
                    # 保存
                    timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
                    endpoint_name = url.split('/')[-1].split('?')[0][:20]
                    output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wu_token_{endpoint_name}_{timestamp}.json"
                    
                    import os
                    os.makedirs(os.path.dirname(output_file), exist_ok=True)
                    
                    with open(output_file, 'w', encoding='utf-8') as f:
                        json.dump(data, f, ensure_ascii=False, indent=2)
                    
                    print(f"✓ 成功! 数据已保存: {output_file}")
                    print(f"  数据键: {list(data.keys())[:10]}")
                    
                    # 显示观测数据
                    if 'observations' in data:
                        obs = data['observations']
                        print(f"\n  观测数据点数: {len(obs)}")
                        if len(obs) > 0:
                            print(f"  第一条记录: {obs[0]}")
                    
                    return data
                else:
                    print(f"✗ {resp.text[:200]}")
                    
            except Exception as e:
                print(f"✗ 错误: {e}")
    
    return None


def fetch_pws_history():
    """尝试PWS历史数据API"""
    
    print("\n" + "="*60)
    print("尝试PWS历史数据API")
    print("="*60)
    
    # PWS API endpoint
    url = "https://api.weather.com/v2/pws/history/all"
    
    params = {
        'stationId': 'ZSPD',  # 上海浦东
        'format': 'json',
        'units': 'm',
        'date': '20260529',
        'apiKey': 'e1f10a1e78da46f5b10a1e78da96f525',
    }
    
    try:
        headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Origin': 'https://www.wunderground.com',
            'Referer': 'https://www.wunderground.com/',
        }
        
        resp = requests.get(url, params=params, headers=headers, timeout=30)
        
        print(f"状态码: {resp.status_code}")
        
        if resp.status_code == 200:
            data = resp.json()
            
            timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
            output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wu_pws_history_{timestamp}.json"
            
            import os
            os.makedirs(os.path.dirname(output_file), exist_ok=True)
            
            with open(output_file, 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            
            print(f"✓ 成功! 数据已保存: {output_file}")
            
            if 'observations' in data:
                obs = data['observations']
                print(f"\n  观测数据点数: {len(obs)}")
                if len(obs) > 0:
                    print(f"  样本: {obs[0]}")
            
            return data
        else:
            print(f"✗ {resp.text[:300]}")
            
    except Exception as e:
        print(f"✗ 错误: {e}")
    
    return None


if __name__ == "__main__":
    print("=" * 60)
    print("使用提取的Token获取WU历史数据")
    print("=" * 60)
    
    # 方法1: 尝试多个API端点
    print("\n【方法1】尝试多个API端点...")
    data1 = fetch_with_token()
    
    # 方法2: 专门尝试PWS API
    print("\n【方法2】尝试PWS历史数据API...")
    data2 = fetch_pws_history()
    
    print("\n" + "=" * 60)
    print("完成")
    print("=" * 60)
