#!/usr/bin/env python3
"""
使用Session和Cookie获取Weather Underground数据
"""
import requests
import json
import re
from datetime import datetime


def fetch_with_session():
    """使用session保持cookie获取数据"""
    
    session = requests.Session()
    
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'Accept-Encoding': 'gzip, deflate, br',
        'Connection': 'keep-alive',
        'Upgrade-Insecure-Requests': '1',
    }
    
    # 第一步：访问主页获取cookie
    print("=" * 60)
    print("步骤1: 访问Weather Underground主页")
    print("=" * 60)
    
    home_url = "https://www.wunderground.com"
    resp = session.get(home_url, headers=headers, timeout=30)
    print(f"状态码: {resp.status_code}")
    print(f"Cookies: {session.cookies.get_dict()}")
    
    # 第二步：访问目标页面
    print("\n" + "=" * 60)
    print("步骤2: 访问上海浦东历史数据页面")
    print("=" * 60)
    
    target_url = "https://www.wunderground.com/history/daily/cn/shanghai/ZSPD"
    resp = session.get(target_url, headers=headers, timeout=30)
    print(f"状态码: {resp.status_code}")
    print(f"页面大小: {len(resp.text)} bytes")
    
    # 保存页面
    timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
    html_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_session_{timestamp}.html"
    
    import os
    os.makedirs(os.path.dirname(html_file), exist_ok=True)
    
    with open(html_file, 'w', encoding='utf-8') as f:
        f.write(resp.text)
    
    print(f"页面已保存: {html_file}")
    
    # 第三步：尝试找到动态加载的API端点
    print("\n" + "=" * 60)
    print("步骤3: 查找API端点")
    print("=" * 60)
    
    # 查找所有API URL
    api_patterns = [
        r'https://api\.weather\.com/[^\s"\'<>]+',
        r'https://dsx\.weather\.com/[^\s"\'<>]+',
        r'https://api-ak\.wunderground\.com/[^\s"\'<>]+',
    ]
    
    found_apis = set()
    for pattern in api_patterns:
        matches = re.findall(pattern, resp.text)
        found_apis.update(matches)
    
    if found_apis:
        print(f"\n找到 {len(found_apis)} 个API端点:")
        for api in list(found_apis)[:10]:
            print(f"  {api[:100]}")
    
    # 第四步：尝试调用找到的API
    print("\n" + "=" * 60)
    print("步骤4: 尝试调用API")
    print("=" * 60)
    
    # 尝试获取历史数据的API
    history_apis = [
        'https://api.weather.com/v1/location/ZSPD:9:CN/observations/historical.json',
        'https://api.weather.com/v3/wx/observations/historical',
    ]
    
    for api_url in history_apis:
        try:
            print(f"\n尝试: {api_url}")
            
            params = {
                'apiKey': 'e1f10a1e78da46f5b10a1e78da96f525',
                'units': 'm',
                'date': '20260529',
            }
            
            resp_api = session.get(api_url, params=params, timeout=30)
            print(f"状态码: {resp_api.status_code}")
            
            if resp_api.status_code == 200:
                data = resp_api.json()
                
                output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wu_api_success_{timestamp}.json"
                with open(output_file, 'w', encoding='utf-8') as f:
                    json.dump(data, f, ensure_ascii=False, indent=2)
                
                print(f"✓ 成功! 数据已保存: {output_file}")
                return data
            else:
                print(f"✗ {resp_api.text[:200]}")
                
        except Exception as e:
            print(f"✗ 错误: {e}")
    
    # 第五步：从页面JSON中提取观测数据
    print("\n" + "=" * 60)
    print("步骤5: 从页面JSON提取数据")
    print("=" * 60)
    
    pattern = r'<script id="app-root-state" type="application/json">(.*?)</script>'
    match = re.search(pattern, resp.text, re.DOTALL)
    
    if match:
        json_str = match.group(1)
        try:
            data = json.loads(json_str)
            
            # 查找观测数据
            def find_observations(obj, path=""):
                results = []
                if isinstance(obj, dict):
                    for k, v in obj.items():
                        new_path = f"{path}.{k}" if path else k
                        
                        if 'observation' in k.lower():
                            if isinstance(v, list) and len(v) > 5:
                                print(f"\n找到观测数据: {new_path}")
                                print(f"  长度: {len(v)}")
                                results.append((new_path, v))
                        
                        if isinstance(v, (dict, list)):
                            results.extend(find_observations(v, new_path))
                elif isinstance(obj, list):
                    for i, item in enumerate(obj[:3]):
                        results.extend(find_observations(item, f"{path}[{i}]"))
                
                return results
            
            obs_results = find_observations(data)
            
            if obs_results:
                for path, obs_data in obs_results:
                    output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wu_observations_{timestamp}.json"
                    with open(output_file, 'w', encoding='utf-8') as f:
                        json.dump({
                            'path': path,
                            'count': len(obs_data),
                            'data': obs_data
                        }, f, ensure_ascii=False, indent=2)
                    print(f"\n✓ 观测数据已保存: {output_file}")
                    print(f"  数据点数: {len(obs_data)}")
            
            return data
            
        except json.JSONDecodeError as e:
            print(f"JSON解析失败: {e}")
    
    return None


if __name__ == "__main__":
    print("=" * 60)
    print("使用Session获取Weather Underground数据")
    print("=" * 60)
    
    data = fetch_with_session()
    
    print("\n" + "=" * 60)
    print("完成")
    print("=" * 60)
