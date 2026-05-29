#!/usr/bin/env python3
"""
分析Weather Underground JSON数据结构
"""
import json


def analyze_structure():
    # 读取最新的JSON文件
    json_file = "/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_daily_20260529_161708.json"
    
    with open(json_file, 'r', encoding='utf-8') as f:
        data = json.load(f)
    
    print("=" * 60)
    print("Weather Underground数据结构分析")
    print("=" * 60)
    
    # 显示所有顶层键
    print("\n【顶层键】")
    for key in data.keys():
        print(f"  - {key}")
    
    # 递归查找所有包含列表的键
    def find_all_lists(obj, path="", results=None):
        if results is None:
            results = []
        
        if isinstance(obj, dict):
            for k, v in obj.items():
                new_path = f"{path}.{k}" if path else k
                if isinstance(v, list) and len(v) > 5:  # 至少5个元素
                    results.append((new_path, v))
                elif isinstance(v, (dict, list)):
                    find_all_lists(v, new_path, results)
        elif isinstance(obj, list):
            for i, item in enumerate(obj):
                if isinstance(item, (dict, list)):
                    find_all_lists(item, f"{path}[{i}]", results)
        
        return results
    
    lists = find_all_lists(data)
    
    print(f"\n【找到 {len(lists)} 个列表（长度>5）】")
    for path, lst in lists:
        print(f"\n  路径: {path}")
        print(f"  长度: {len(lst)}")
        if len(lst) > 0 and isinstance(lst[0], dict):
            print(f"  样本键: {list(lst[0].keys())[:10]}")
            # 显示第一条记录
            print(f"  第一条记录:")
            for k, v in list(lst[0].items())[:5]:
                print(f"    {k}: {v}")
    
    # 特别查找时间序列数据
    print("\n" + "=" * 60)
    print("【查找时间序列数据】")
    print("=" * 60)
    
    def find_time_series(obj, path=""):
        if isinstance(obj, dict):
            for k, v in obj.items():
                new_path = f"{path}.{k}" if path else k
                
                # 查找包含时间的键
                if any(time_word in k.lower() for time_word in ['time', 'hour', 'date', 'observation']):
                    if isinstance(v, list) and len(v) > 5:
                        print(f"\n  找到时间序列: {new_path}")
                        print(f"    长度: {len(v)}")
                        print(f"    前5个值: {v[:5]}")
                
                if isinstance(v, (dict, list)):
                    find_time_series(v, new_path)
        elif isinstance(obj, list):
            for i, item in enumerate(obj[:3]):
                find_time_series(item, f"{path}[{i}]")
    
    find_time_series(data)


if __name__ == "__main__":
    analyze_structure()
