import requests
import json
import re
from datetime import datetime
from pathlib import Path

def scrape_wunderground_history():
    url = "https://www.wunderground.com/history/daily/pl/warsaw/EPWA"
    
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
        'Connection': 'keep-alive',
    }
    
    print(f"正在抓取: {url}")
    
    try:
        response = requests.get(url, headers=headers, timeout=30)
        response.raise_for_status()
        
        print(f"响应状态码: {response.status_code}")
        print(f"响应大小: {len(response.text)} 字符")
        
        raw_data = response.text
        
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        raw_filename = f"wunderground_raw_{timestamp}.html"
        with open(raw_filename, 'w', encoding='utf-8') as f:
            f.write(raw_data)
        print(f"\n原始HTML已保存到: {raw_filename}")
        
        json_data = extract_json_data(raw_data)
        
        if json_data:
            json_filename = f"wunderground_data_{timestamp}.json"
            with open(json_filename, 'w', encoding='utf-8') as f:
                json.dump(json_data, f, ensure_ascii=False, indent=2)
            print(f"JSON数据已保存到: {json_filename}")
            return json_data
        else:
            print("\n警告: 未能从页面中提取JSON数据")
            print("这可能是因为:")
            print("1. 网站需要JavaScript渲染")
            print("2. 数据通过API动态加载")
            print("3. 页面结构已更改")
            return None
            
    except requests.exceptions.RequestException as e:
        print(f"请求错误: {e}")
        return None

def extract_json_data(html_content):
    json_patterns = [
        r'window\.__INITIAL_STATE__\s*=\s*({.*?});',
        r'var\s+rawData\s*=\s*({.*?});',
        r'"observations"\s*:\s*(\[.*?\])',
        r'historyObservations\s*=\s*({.*?});',
        r'obs\s*=\s*(\[.*?\]);',
        r'__NEXT_DATA__"\s*type="application/json">({.*?})</script>',
        r'window\.\w+\s*=\s*({.*?});',
    ]
    
    found_data = {}
    
    for i, pattern in enumerate(json_patterns):
        matches = re.findall(pattern, html_content, re.DOTALL)
        if matches:
            for j, match in enumerate(matches):
                try:
                    parsed = json.loads(match)
                    key = f"pattern_{i}_match_{j}"
                    found_data[key] = parsed
                    print(f"找到数据 (模式 {i}): {len(str(parsed))} 字符")
                except json.JSONDecodeError:
                    continue
    
    if not found_data:
        print("尝试查找所有JSON对象...")
        json_object_pattern = r'\{[^{}]*"(?:data|observations|history|daily|temperature|humidity|wind|precipitation)"[^{}]*\}'
        matches = re.findall(json_object_pattern, html_content)
        for i, match in enumerate(matches[:10]):
            try:
                parsed = json.loads(match)
                found_data[f"json_object_{i}"] = parsed
            except json.JSONDecodeError:
                continue
    
    return found_data if found_data else None

def analyze_data(data):
    if not data:
        return
    
    print("\n" + "="*50)
    print("数据分析")
    print("="*50)
    
    for key, value in data.items():
        print(f"\n{key}:")
        if isinstance(value, dict):
            print(f"  类型: 字典, 键数: {len(value)}")
            print(f"  键: {list(value.keys())[:10]}")
        elif isinstance(value, list):
            print(f"  类型: 列表, 元素数: {len(value)}")
            if value and isinstance(value[0], dict):
                print(f"  第一个元素的键: {list(value[0].keys())}")
        else:
            print(f"  类型: {type(value).__name__}")
            print(f"  值: {str(value)[:100]}")

if __name__ == "__main__":
    print("="*50)
    print("Wunderground 历史天气数据抓取工具")
    print("="*50)
    
    data = scrape_wunderground_history()
    
    if data:
        analyze_data(data)
    
    print("\n完成!")
