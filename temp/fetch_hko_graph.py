#!/usr/bin/env python3
"""
爬取香港天文台(HKO)气温图表页面
https://www.hko.gov.hk/tc/wxinfo/ts/display_graph.htm?hko&menu=otherwxi&rwx&addbar
"""
import requests
import json
import re
from datetime import datetime
from bs4 import BeautifulSoup


def fetch_hko_graph():
    """获取HKO气温图表页面数据"""
    url = "https://www.hko.gov.hk/tc/wxinfo/ts/display_graph.htm?hko&menu=otherwxi&rwx&addbar"
    
    try:
        headers = {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Referer': 'https://www.hko.gov.hk/'
        }
        resp = requests.get(url, headers=headers, timeout=30)
        resp.raise_for_status()
        resp.encoding = 'utf-8'
        html = resp.text
        
        print("=" * 60)
        print("HKO气温图表页面")
        print("=" * 60)
        
        # 保存HTML
        output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/hko_graph_{datetime.now().strftime('%Y%m%d_%H%M%S')}.html"
        import os
        os.makedirs(os.path.dirname(output_file), exist_ok=True)
        
        with open(output_file, 'w', encoding='utf-8') as f:
            f.write(html)
        
        print(f"\n网页已保存: {output_file}")
        
        # 解析HTML
        soup = BeautifulSoup(html, 'html.parser')
        
        # 提取标题
        title = soup.find('title')
        if title:
            print(f"\n页面标题: {title.get_text().strip()}")
        
        # 提取图表数据（通常在JavaScript中）
        scripts = soup.find_all('script')
        print(f"\n找到 {len(scripts)} 个script标签")
        
        # 查找包含数据的脚本
        data_patterns = [
            r'var\s+\w+Data\s*=\s*(\[[^\]]+\])',
            r'var\s+\w+\s*=\s*(\{[^;]+\});',
            r'data:\s*(\[[^\]]+\])',
        ]
        
        found_data = []
        for script in scripts:
            script_text = script.get_text() if script else ''
            if not script_text:
                continue
                
            # 查找数据数组
            for pattern in data_patterns:
                matches = re.findall(pattern, script_text)
                for match in matches:
                    if len(match) > 50:  # 过滤掉小片段
                        found_data.append(match[:500])
        
        if found_data:
            print(f"\n找到 {len(found_data)} 个数据片段")
            for i, data in enumerate(found_data[:3], 1):
                print(f"\n数据片段 {i}:")
                print(data[:300])
        
        # 提取表格数据
        tables = soup.find_all('table')
        print(f"\n找到 {len(tables)} 个表格")
        
        for i, table in enumerate(tables[:3], 1):
            rows = table.find_all('tr')
            if rows:
                print(f"\n表格 {i}: {len(rows)} 行")
                # 打印前几行
                for row in rows[:3]:
                    cells = row.find_all(['td', 'th'])
                    if cells:
                        cell_text = [c.get_text().strip() for c in cells]
                        print(f"  {cell_text}")
        
        # 提取图片（图表）
        images = soup.find_all('img')
        print(f"\n找到 {len(images)} 个图片")
        
        chart_images = []
        for img in images:
            src = img.get('src', '')
            if src and ('graph' in src.lower() or 'chart' in src.lower() or 'temp' in src.lower()):
                chart_images.append(src)
        
        if chart_images:
            print(f"\n图表图片 ({len(chart_images)} 个):")
            for img in chart_images[:5]:
                print(f"  {img}")
        
        # 尝试提取JSON数据
        json_ld = soup.find_all('script', type='application/ld+json')
        if json_ld:
            print(f"\n找到 {len(json_ld)} 个JSON-LD数据")
        
        return {
            'html_length': len(html),
            'scripts_count': len(scripts),
            'tables_count': len(tables),
            'images_count': len(images),
            'chart_images': chart_images
        }
        
    except Exception as e:
        print(f"获取数据失败: {e}")
        import traceback
        traceback.print_exc()
        return None


if __name__ == "__main__":
    fetch_hko_graph()
