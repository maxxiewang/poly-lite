#!/usr/bin/env python3
"""
抓取 Wunderground FACT 机场页面，提取温度数据
"""
import requests
import re
import json

url = "https://www.wunderground.com/history/daily/za/matroosfontein/FACT"

headers = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
}

try:
    print(f"正在抓取: {url}")
    response = requests.get(url, headers=headers, timeout=30)
    print(f"状态码: {response.status_code}")

    if response.status_code != 200:
        print(f"请求失败: {response.status_code}")
        exit(1)

    html = response.text

    # 检查是否被阻止
    if 'Access Denied' in html or '403 Forbidden' in html:
        print("访问被 WU 阻止")
        exit(1)

    # 提取 app-root-state JSON
    script_match = re.search(r'<script id="app-root-state"[^>]*>([\s\S]*?)</script>', html, re.IGNORECASE)

    if not script_match:
        print("未找到 app-root-state 脚本")
        # 保存 HTML 以便调试
        with open('wu_fact_page.html', 'w', encoding='utf-8') as f:
            f.write(html[:5000])  # 保存前5000字符
        print("已保存页面前5000字符到 wu_fact_page.html")
        exit(1)

    json_str = script_match.group(1)

    # 尝试解析 JSON
    try:
        data = json.loads(json_str)
    except json.JSONDecodeError as e:
        print(f"JSON 解析错误: {e}")
        # 保存原始内容以便调试
        with open('wu_fact_raw_json.txt', 'w', encoding='utf-8') as f:
            f.write(json_str[:5000])
        print("已保存原始 JSON 前5000字符到 wu_fact_raw_json.txt")
        exit(1)

    # 查找所有包含 temperatureMaxSince7Am 的节点
    temp_nodes = []
    for key in data:
        value = data[key]
        if isinstance(value, dict) and 'b' in value:
            b_data = value.get('b', {})
            if isinstance(b_data, dict) and 'temperatureMaxSince7Am' in b_data:
                temp_nodes.append({
                    'topKey': key,
                    'fullData': value
                })

    print(f"\n找到 {len(temp_nodes)} 个包含 temperatureMaxSince7Am 的节点")

    # 保存完整数据
    output = {
        'fetchTime': response.headers.get('date', 'unknown'),
        'url': url,
        'totalNodes': len(temp_nodes),
        'nodes': temp_nodes
    }

    with open('wu_fact_real_data.json', 'w', encoding='utf-8') as f:
        json.dump(output, f, indent=2, ensure_ascii=False)

    print(f"已保存到 wu_fact_real_data.json")

    # 打印摘要
    for i, node in enumerate(temp_nodes, 1):
        b = node['fullData'].get('b', {})
        print(f"\n节点 {i} (key: {node['topKey']}):")
        print(f"  temperatureMaxSince7Am: {b.get('temperatureMaxSince7Am')}°F")
        print(f"  temperature: {b.get('temperature')}°F")
        print(f"  temperatureMax24Hour: {b.get('temperatureMax24Hour')}°F")
        print(f"  validTimeLocal: {b.get('validTimeLocal')}")
        print(f"  stationId: {b.get('stationId', 'N/A')}")
        print(f"  API: {node['fullData'].get('u', 'N/A')[:60]}...")

except Exception as e:
    print(f"错误: {e}")
    import traceback
    traceback.print_exc()
