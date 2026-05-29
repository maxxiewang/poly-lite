#!/usr/bin/env python3
"""
抓取香港天文台(HKO)最高温数据
接口: https://www.hko.gov.hk/wxinfo/ts/index_maxi_c.json
"""
import requests
import json
import re
from datetime import datetime


def fetch_hko_maxi_temp():
    """获取HKO最高温数据"""
    url = "https://www.hko.gov.hk/wxinfo/ts/index_maxi_c.json"
    
    try:
        headers = {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            'Referer': 'https://www.hko.gov.hk/'
        }
        resp = requests.get(url, headers=headers, timeout=30)
        resp.raise_for_status()
        data = resp.json()
        
        # 解析数据
        maparea = data.get('maparea', [])
        
        # 第一个元素是时间范围
        time_range = maparea[0].get('text', '') if maparea else ''
        
        # 解析各站点数据
        stations = []
        for item in maparea[1:]:
            text = item.get('text', '')
            # 格式: "站点名: XX.X 攝氏度, ..."
            match = re.match(r'(.+?):\s*([\d.]+|N/A)\s*攝氏度', text)
            if match:
                place = match.group(1).strip()
                temp_str = match.group(2)
                temp = float(temp_str) if temp_str != 'N/A' else None
                stations.append({
                    'place': place,
                    'temperature': temp,
                    'link': item.get('link', '')
                })
        
        # 按温度排序（排除N/A）
        valid_stations = [s for s in stations if s['temperature'] is not None]
        sorted_stations = sorted(valid_stations, key=lambda x: x['temperature'], reverse=True)
        
        print("=" * 60)
        print("香港天文台最高温数据")
        print(time_range.strip())
        print("=" * 60)
        
        print(f"\n共 {len(valid_stations)} 个气象站:\n")
        print(f"{'排名':<4} {'站点名称':<15} {'最高温':<8}")
        print("-" * 35)
        
        for i, station in enumerate(sorted_stations, 1):
            place = station['place']
            temp = station['temperature']
            print(f"{i:<4} {place:<15} {temp}°C")
        
        # 统计
        if valid_stations:
            temps = [s['temperature'] for s in valid_stations]
            print(f"\n{'=' * 60}")
            print("统计信息:")
            print(f"  最高: {max(temps)}°C ({sorted_stations[0]['place']})")
            print(f"  最低: {min(temps)}°C ({sorted_stations[-1]['place']})")
            print(f"  平均: {sum(temps)/len(temps):.1f}°C")
            print(f"{'=' * 60}")
        
        # 保存
        result = {
            'fetch_time': datetime.now().isoformat(),
            'time_range': time_range.strip(),
            'station_count': len(valid_stations),
            'stations': sorted_stations,
            'statistics': {
                'max': max(temps) if valid_stations else None,
                'min': min(temps) if valid_stations else None,
                'avg': round(sum(temps)/len(temps), 1) if valid_stations else None
            }
        }
        
        output_file = f"/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/hko_maxi_temp_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
        import os
        os.makedirs(os.path.dirname(output_file), exist_ok=True)
        
        with open(output_file, 'w', encoding='utf-8') as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
        
        print(f"\n数据已保存: {output_file}")
        
        return result
        
    except Exception as e:
        print(f"获取数据失败: {e}")
        return None


if __name__ == "__main__":
    fetch_hko_maxi_temp()
