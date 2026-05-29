#!/usr/bin/env python3
"""
爬取Weather Underground上海浦东机场历史天气数据
https://www.wunderground.com/history/daily/cn/shanghai/ZSPD
"""
import requests
import json
import re
from datetime import datetime
from bs4 import BeautifulSoup


def fetch_wunderground_sh():
    """获取Weather Underground上海浦东机场数据"""
    url = "https://www.wunderground.com/history/daily/cn/shanghai/ZSPD"
    
    try:
        headers = {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        }
        
        print("=" * 60)
        print("Weather Underground 上海浦东机场")
        print("=" * 60)
        
        resp = requests.get(url, headers=headers, timeout=30)
        resp.raise_for_status()
        html = resp.text
        
        print(f"\n页面大小: {len(html)} bytes")
        
        # 保存HTML
        output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_sh_{datetime.now().strftime('%Y%m%d_%H%M%S')}.html"
        import os
        os.makedirs(os.path.dirname(output_file), exist_ok=True)
        
        with open(output_file, 'w', encoding='utf-8') as f:
            f.write(html)
        
        print(f"网页已保存: {output_file}")
        
        # 解析HTML
        soup = BeautifulSoup(html, 'html.parser')
        
        # 提取标题
        title = soup.find('title')
        if title:
            print(f"\n页面标题: {title.get_text().strip()}")
        
        # 查找Daily Observations表格
        tables = soup.find_all('table')
        print(f"\n找到 {len(tables)} 个表格")
        
        # 查找包含温度数据的表格
        temp_data = []
        
        for i, table in enumerate(tables):
            # 检查表头
            headers = table.find_all('th')
            header_text = [h.get_text().strip() for h in headers]
            
            # 查找包含Temperature的表格
            if any('Temp' in h or 'Temperature' in h or '温度' in h for h in header_text):
                print(f"\n表格 {i+1} 可能包含温度数据:")
                print(f"  表头: {header_text}")
                
                # 提取行数据
                rows = table.find_all('tr')
                print(f"  行数: {len(rows)}")
                
                for row in rows[:10]:  # 只显示前10行
                    cells = row.find_all(['td', 'th'])
                    if cells:
                        cell_text = [c.get_text().strip() for c in cells]
                        print(f"    {cell_text}")
        
        # 查找JSON数据（通常在script标签中）
        scripts = soup.find_all('script')
        print(f"\n找到 {len(scripts)} 个script标签")
        
        # 查找包含天气数据的JSON
        weather_data = None
        for script in scripts:
            script_text = script.get_text() if script else ''
            
            # 查找window.__data或类似的数据变量
            if 'window.__' in script_text or 'initialData' in script_text or 'observations' in script_text:
                # 尝试提取JSON数据
                patterns = [
                    r'window\.__\w+__\s*=\s*(\{.*?\});',
                    r'var\s+\w+Data\s*=\s*(\{.*?\});',
                    r'"observations":\s*(\[.*?\])',
                ]
                
                for pattern in patterns:
                    matches = re.findall(pattern, script_text, re.DOTALL)
                    for match in matches:
                        if len(match) > 100:
                            print(f"\n找到数据片段 (长度: {len(match)})")
                            try:
                                data = json.loads(match)
                                print(f"  成功解析JSON，类型: {type(data)}")
                                if isinstance(data, dict):
                                    print(f"  键: {list(data.keys())[:10]}")
                                weather_data = data
                            except:
                                print(f"  无法解析为JSON")
        
        # 查找特定的温度数据模式
        temp_patterns = [
            r'(\d{1,2}):(\d{2})\s*[AP]M.*?([\d.]+)°',
            r'Temperature[\s\w]*?([\d.]+)',
            r'([\d.]+)\s*°[CF]',
        ]
        
        print("\n" + "=" * 60)
        print("尝试提取温度数据...")
        print("=" * 60)
        
        for pattern in temp_patterns:
            matches = re.findall(pattern, html)
            if matches:
                print(f"\n模式 '{pattern[:30]}...' 找到 {len(matches)} 个匹配:")
                for match in matches[:5]:
                    print(f"  {match}")
        
        # 查找lib-frontend-assets中的数据
        # WU通常将数据放在特定的script中
        lib_scripts = [s for s in scripts if s.get('src') and 'lib-frontend-assets' in s.get('src', '')]
        print(f"\n找到 {len(lib_scripts)} 个lib-frontend-assets脚本")
        
        return {
            'html_length': len(html),
            'tables_count': len(tables),
            'scripts_count': len(scripts),
            'weather_data_found': weather_data is not None
        }
        
    except Exception as e:
        print(f"获取数据失败: {e}")
        import traceback
        traceback.print_exc()
        return None


if __name__ == "__main__":
    fetch_wunderground_sh()
