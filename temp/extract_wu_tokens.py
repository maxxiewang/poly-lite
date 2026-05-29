#!/usr/bin/env python3
"""
从Weather Underground页面提取所有token和认证信息
"""
import json
import re


def extract_tokens():
    # 读取之前保存的HTML文件
    html_file = "/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_daily_20260529_161708.html"
    
    with open(html_file, 'r', encoding='utf-8') as f:
        html = f.read()
    
    print("=" * 60)
    print("提取Weather Underground Token")
    print("=" * 60)
    
    tokens = {}
    
    # 1. 提取apiKey
    apikey_pattern = r'apiKey[=:]\s*["\']([a-zA-Z0-9]+)["\']'
    apikeys = re.findall(apikey_pattern, html)
    if apikeys:
        print(f"\n【API Keys】")
        for i, key in enumerate(set(apikeys)):
            print(f"  {i+1}. {key}")
            tokens[f'apiKey_{i}'] = key
    
    # 2. 提取所有token
    token_patterns = [
        r'token[=:]\s*["\']([a-zA-Z0-9_-]+)["\']',
        r'access_token[=:]\s*["\']([a-zA-Z0-9_-]+)["\']',
        r'auth[=:]\s*["\']([a-zA-Z0-9_-]+)["\']',
        r'Bearer\s+([a-zA-Z0-9_-]+)',
    ]
    
    for pattern in token_patterns:
        matches = re.findall(pattern, html, re.IGNORECASE)
        if matches:
            print(f"\n【Token ({pattern[:30]}...)】")
            for i, match in enumerate(set(matches)[:5]):
                print(f"  {i+1}. {match[:50]}")
    
    # 3. 从JSON数据中提取
    json_file = "/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_daily_20260529_161708.json"
    
    with open(json_file, 'r', encoding='utf-8') as f:
        data = json.load(f)
    
    print("\n" + "=" * 60)
    print("从JSON数据中提取")
    print("=" * 60)
    
    def find_tokens(obj, path=""):
        if isinstance(obj, dict):
            for k, v in obj.items():
                new_path = f"{path}.{k}" if path else k
                
                # 查找包含token/key的键
                if any(word in k.lower() for word in ['token', 'key', 'api', 'auth', 'secret']):
                    if isinstance(v, str) and len(v) > 10:
                        print(f"\n  {new_path}: {v[:50]}")
                        tokens[k] = v
                
                if isinstance(v, (dict, list)):
                    find_tokens(v, new_path)
        elif isinstance(obj, list):
            for i, item in enumerate(obj[:5]):
                find_tokens(item, f"{path}[{i}]")
    
    find_tokens(data)
    
    # 4. 查找URL中的参数
    print("\n" + "=" * 60)
    print("提取URL参数")
    print("=" * 60)
    
    url_pattern = r'https://[^\s"\'<>]+'
    urls = re.findall(url_pattern, html)
    
    for url in urls[:20]:
        if 'api' in url.lower() or 'weather' in url.lower():
            if '?' in url:
                params = url.split('?')[1]
                print(f"\n  {url[:80]}")
                print(f"    参数: {params[:100]}")
    
    return tokens


if __name__ == "__main__":
    tokens = extract_tokens()
    
    print("\n" + "=" * 60)
    print("提取完成")
    print("=" * 60)
