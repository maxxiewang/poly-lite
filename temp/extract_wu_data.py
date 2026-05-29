#!/usr/bin/env python3
"""
从Weather Underground HTML中提取JSON数据
"""
import json
import re
from datetime import datetime

def extract_data():
    # 读取HTML文件
    html_file = "/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_sh_20260529_160235.html"
    
    with open(html_file, 'r', encoding='utf-8') as f:
        html = f.read()
    
    # 查找app-root-state JSON数据
    pattern = r'<script id="app-root-state" type="application/json">(.*?)</script>'
    match = re.search(pattern, html, re.DOTALL)
    
    if match:
        json_str = match.group(1)
        print(f"找到JSON数据，长度: {len(json_str)}")
        
        try:
            data = json.loads(json_str)
            
            # 保存完整数据
            output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_sh_data_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
            with open(output_file, 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            print(f"数据已保存: {output_file}")
            
            # 分析数据结构
            print("\n" + "=" * 60)
            print("数据分析")
            print("=" * 60)
            
            for key in data.keys():
                print(f"\n键: {key}")
                if isinstance(data[key], dict):
                    print(f"  类型: dict, 子键: {list(data[key].keys())[:10]}")
                elif isinstance(data[key], list):
                    print(f"  类型: list, 长度: {len(data[key])}")
                else:
                    print(f"  类型: {type(data[key])}, 值: {str(data[key])[:100]}")
            
            # 查找温度相关数据
            print("\n" + "=" * 60)
            print("查找温度数据...")
            print("=" * 60)
            
            def find_temp_data(obj, path=""):
                """递归查找温度数据"""
                if isinstance(obj, dict):
                    for k, v in obj.items():
                        new_path = f"{path}.{k}" if path else k
                        if 'temp' in k.lower() or 'temperature' in k.lower():
                            print(f"\n找到温度键: {new_path}")
                            print(f"  值: {str(v)[:200]}")
                        if isinstance(v, (dict, list)):
                            find_temp_data(v, new_path)
                elif isinstance(obj, list) and len(obj) > 0:
                    for i, item in enumerate(obj[:3]):  # 只检查前3个
                        find_temp_data(item, f"{path}[{i}]")
            
            find_temp_data(data)
            
            return data
            
        except json.JSONDecodeError as e:
            print(f"JSON解析失败: {e}")
            return None
    else:
        print("未找到app-root-state数据")
        return None

if __name__ == "__main__":
    extract_data()
