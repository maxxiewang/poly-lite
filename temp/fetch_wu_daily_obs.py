#!/usr/bin/env python3
"""
从Weather Underground获取Daily Observations逐小时数据
https://www.wunderground.com/history/daily/cn/shanghai/ZSPD
"""
import requests
import json
import re
from datetime import datetime


def fetch_wu_daily_observations():
    """获取Weather Underground每日观测数据"""
    
    # 尝试不同的日期格式
    urls = [
        "https://www.wunderground.com/history/daily/cn/shanghai/ZSPD",
        "https://www.wunderground.com/history/daily/cn/shanghai/ZSPD/date/2026-5-29",
        "https://www.wunderground.com/history/daily/cn/shanghai/ZSPD/date/2025-5-29",
    ]
    
    for url in urls:
        try:
            print(f"\n{'='*60}")
            print(f"请求URL: {url}")
            print('='*60)
            
            headers = {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
                'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
                'Cache-Control': 'no-cache',
            }
            
            session = requests.Session()
            resp = session.get(url, headers=headers, timeout=30)
            resp.raise_for_status()
            html = resp.text
            
            print(f"页面大小: {len(html)} bytes")
            
            # 保存HTML
            timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
            output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_daily_{timestamp}.html"
            
            import os
            os.makedirs(os.path.dirname(output_file), exist_ok=True)
            
            with open(output_file, 'w', encoding='utf-8') as f:
                f.write(html)
            
            print(f"页面已保存: {output_file}")
            
            # 提取JSON数据
            print("\n" + "="*60)
            print("提取数据...")
            print("="*60)
            
            # 查找app-root-state
            pattern = r'<script id="app-root-state" type="application/json">(.*?)</script>'
            match = re.search(pattern, html, re.DOTALL)
            
            if match:
                json_str = match.group(1)
                print(f"找到JSON数据，长度: {len(json_str)}")
                
                try:
                    data = json.loads(json_str)
                    
                    # 保存完整数据
                    json_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_daily_{timestamp}.json"
                    with open(json_file, 'w', encoding='utf-8') as f:
                        json.dump(data, f, ensure_ascii=False, indent=2)
                    print(f"JSON数据已保存: {json_file}")
                    
                    # 查找逐小时观测数据
                    print("\n" + "="*60)
                    print("查找逐小时观测数据...")
                    print("="*60)
                    
                    # 递归查找包含小时数据的键
                    def find_hourly_data(obj, path=""):
                        results = []
                        if isinstance(obj, dict):
                            for k, v in obj.items():
                                new_path = f"{path}.{k}" if path else k
                                
                                # 查找包含observations或hourly的键
                                if 'observation' in k.lower() or 'hourly' in k.lower():
                                    if isinstance(v, (list, dict)):
                                        print(f"\n找到: {new_path}")
                                        print(f"  类型: {type(v)}")
                                        if isinstance(v, list) and len(v) > 0:
                                            print(f"  长度: {len(v)}")
                                            print(f"  第一条记录: {v[0]}")
                                            results.append((new_path, v))
                                
                                if isinstance(v, (dict, list)):
                                    results.extend(find_hourly_data(v, new_path))
                        elif isinstance(obj, list) and len(obj) > 0:
                            # 检查列表项是否包含时间/温度数据
                            if len(obj) > 5:  # 假设小时数据至少有5条
                                sample = obj[0]
                                if isinstance(sample, dict):
                                    keys = [k.lower() for k in sample.keys()]
                                    if any('time' in k or 'temp' in k or 'hour' in k for k in keys):
                                        print(f"\n找到列表数据: {path}")
                                        print(f"  长度: {len(obj)}")
                                        print(f"  样本键: {list(sample.keys())[:10]}")
                                        results.append((path, obj))
                            
                            for i, item in enumerate(obj[:3]):
                                results.extend(find_hourly_data(item, f"{path}[{i}]"))
                        
                        return results
                    
                    hourly_results = find_hourly_data(data)
                    
                    if hourly_results:
                        print(f"\n✓ 找到 {len(hourly_results)} 个可能的小时数据集")
                        
                        # 保存每个找到的数据集
                        for i, (path, hourly_data) in enumerate(hourly_results):
                            if isinstance(hourly_data, list) and len(hourly_data) > 0:
                                hourly_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_hourly_data_{i}_{timestamp}.json"
                                with open(hourly_file, 'w', encoding='utf-8') as f:
                                    json.dump({
                                        'path': path,
                                        'count': len(hourly_data),
                                        'data': hourly_data
                                    }, f, ensure_ascii=False, indent=2)
                                print(f"  数据集 {i+1} 已保存: {hourly_file} ({len(hourly_data)} 条记录)")
                    else:
                        print("\n✗ 未找到逐小时观测数据")
                    
                    return data
                    
                except json.JSONDecodeError as e:
                    print(f"JSON解析失败: {e}")
            else:
                print("未找到app-root-state数据")
            
        except Exception as e:
            print(f"错误: {e}")
            import traceback
            traceback.print_exc()
    
    return None


if __name__ == "__main__":
    print("=" * 60)
    print("获取Weather Underground Daily Observations数据")
    print("=" * 60)
    
    data = fetch_wu_daily_observations()
    
    print("\n" + "=" * 60)
    print("完成")
    print("=" * 60)
