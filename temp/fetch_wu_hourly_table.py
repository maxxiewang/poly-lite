#!/usr/bin/env python3
"""
从Weather Underground页面提取逐小时观测数据表格
"""
import requests
import json
import re
from datetime import datetime
from bs4 import BeautifulSoup
import pandas as pd


def fetch_wu_hourly_data():
    """获取Weather Underground逐小时数据"""
    
    # 尝试不同的URL格式
    urls = [
        "https://www.wunderground.com/history/daily/cn/shanghai/ZSPD",
        "https://www.wunderground.com/history/daily/cn/shanghai/ZSPD/date/2026-5-29",
    ]
    
    for url in urls:
        try:
            print(f"\n尝试URL: {url}")
            headers = {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
                'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
            }
            
            resp = requests.get(url, headers=headers, timeout=30)
            resp.raise_for_status()
            html = resp.text
            
            print(f"页面大小: {len(html)} bytes")
            
            # 保存HTML
            timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
            output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_hourly_{timestamp}.html"
            
            import os
            os.makedirs(os.path.dirname(output_file), exist_ok=True)
            
            with open(output_file, 'w', encoding='utf-8') as f:
                f.write(html)
            
            print(f"页面已保存: {output_file}")
            
            # 解析HTML
            soup = BeautifulSoup(html, 'html.parser')
            
            # 查找所有表格
            tables = soup.find_all('table')
            print(f"\n找到 {len(tables)} 个表格")
            
            # 查找包含小时数据的表格
            for i, table in enumerate(tables):
                # 检查表头
                headers = table.find_all('th')
                header_text = [h.get_text().strip() for h in headers]
                
                # 查找包含Time或小时的表格
                if any('Time' in h or '时间' in h or 'Hour' in h for h in header_text):
                    print(f"\n表格 {i+1} 可能包含小时数据:")
                    print(f"  表头: {header_text}")
                    
                    # 提取数据行
                    rows = table.find_all('tr')
                    print(f"  行数: {len(rows)}")
                    
                    data = []
                    for row in rows[1:]:  # 跳过表头
                        cells = row.find_all('td')
                        if cells:
                            row_data = [c.get_text().strip() for c in cells]
                            data.append(row_data)
                            if len(data) <= 5:  # 只显示前5行
                                print(f"    {row_data}")
                    
                    if data:
                        # 保存为JSON
                        json_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_hourly_table_{timestamp}.json"
                        with open(json_file, 'w', encoding='utf-8') as f:
                            json.dump({
                                'headers': header_text,
                                'data': data
                            }, f, ensure_ascii=False, indent=2)
                        print(f"\n  表格数据已保存: {json_file}")
                        
                        # 尝试创建DataFrame
                        try:
                            df = pd.DataFrame(data, columns=header_text)
                            csv_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_hourly_{timestamp}.csv"
                            df.to_csv(csv_file, index=False, encoding='utf-8-sig')
                            print(f"  CSV已保存: {csv_file}")
                        except Exception as e:
                            print(f"  创建DataFrame失败: {e}")
            
            # 查找JavaScript中的数据
            scripts = soup.find_all('script')
            print(f"\n查找JavaScript数据...")
            
            for script in scripts:
                script_text = script.get_text() if script else ''
                if not script_text:
                    continue
                
                # 查找observations数据
                if 'observations' in script_text.lower() and 'temperature' in script_text.lower():
                    # 尝试提取JSON数据
                    patterns = [
                        r'window\.__\w+__\s*=\s*(\{.*?\});',
                        r'var\s+\w+Data\s*=\s*(\{.*?\});',
                        r'"observations":\s*(\[.*?\])',
                    ]
                    
                    for pattern in patterns:
                        matches = re.findall(pattern, script_text, re.DOTALL)
                        for match in matches:
                            if len(match) > 500:
                                try:
                                    data = json.loads(match)
                                    print(f"\n找到JavaScript数据，类型: {type(data)}")
                                    
                                    # 查找温度数据
                                    if isinstance(data, dict):
                                        if 'observations' in data:
                                            obs = data['observations']
                                            print(f"  观测数据点数: {len(obs) if isinstance(obs, list) else 'N/A'}")
                                    
                                    # 保存
                                    js_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_hourly_js_{timestamp}.json"
                                    with open(js_file, 'w', encoding='utf-8') as f:
                                        json.dump(data, f, ensure_ascii=False, indent=2)
                                    print(f"  JavaScript数据已保存: {js_file}")
                                    
                                except:
                                    pass
            
            return html
            
        except Exception as e:
            print(f"错误: {e}")
            import traceback
            traceback.print_exc()
    
    return None


if __name__ == "__main__":
    print("=" * 60)
    print("获取Weather Underground逐小时数据")
    print("=" * 60)
    
    fetch_wu_hourly_data()
    
    print("\n" + "=" * 60)
    print("完成")
    print("=" * 60)
