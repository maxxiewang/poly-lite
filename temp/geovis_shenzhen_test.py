#!/usr/bin/env python3
"""
GeoVisEarth实况接口测试
获取深圳宝安机场的实时天气数据
"""

import json
from datetime import datetime
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from urllib.error import URLError, HTTPError

BASE_DIR = Path(__file__).parent
RESPONSES_DIR = BASE_DIR / "api_responses"
RESPONSES_DIR.mkdir(exist_ok=True)

API_URL = "https://api.open.geovisearth.com/v2/cn/area/basic"
TOKEN = "1773b5754a36d8f057b2d284bd8030e2"

SHENZHEN_AIRPORT = {
    "name": "深圳宝安机场",
    "location_code": "WTX_CH101300201",  # 先用示例代码测试
    "longitude": 113.8146,
    "latitude": 22.6394,
}

def fetch_current_weather(location: str, token: str, timeout: int = 30) -> dict:
    """获取实况天气数据"""
    query = urlencode({"token": token, "location": location})
    url = f"{API_URL}?{query}"
    
    request = Request(
        url,
        headers={
            "User-Agent": "poly-lite-geovis-probe/0.1",
            "Accept": "application/json",
        }
    )
    
    with urlopen(request, timeout=timeout) as response:
        charset = response.headers.get_content_charset() or "utf-8"
        return json.loads(response.read().decode(charset))

def save_response(data: dict, filename: str):
    """保存API响应"""
    json_file = RESPONSES_DIR / filename
    with open(json_file, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    print(f"已保存: {json_file}")

def main():
    # 使用经纬度查询
    location = f"{SHENZHEN_AIRPORT['longitude']},{SHENZHEN_AIRPORT['latitude']}"
    
    print(f"获取 {SHENZHEN_AIRPORT['name']} 实况天气...")
    print(f"位置参数: {location}")
    print(f"API: {API_URL}")
    
    try:
        data = fetch_current_weather(location, TOKEN)
        
        print(f"\nAPI响应状态: {data.get('status')}")
        
        if data.get('status') == 0:
            result = data.get('result', {})
            location_info = data.get('location', {})
            date_info = data.get('date', {})
            
            print(f"\n位置信息:")
            print(f"  区域代码: {location_info.get('areaCode')}")
            print(f"  行政区划: {location_info.get('path')}")
            print(f"  时区: {date_info.get('timeZone')}")
            print(f"  请求时间: {date_info.get('time')}")
            
            print(f"\n实况数据:")
            print(f"  温度: {result.get('tem')}°C")
            print(f"  相对湿度: {result.get('rh')}%")
            print(f"  风向: {result.get('wd_desc')}")
            print(f"  风力: {result.get('ws_desc')}")
            print(f"  气压: {result.get('prs')} hPa")
            print(f"  天气现象: {result.get('wp')} ({result.get('wp_code')})")
            
            timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            save_response(data, f"geovis_shenzhen_airport_{timestamp}.json")
        else:
            print(f"\n错误: API返回非零状态")
            print(json.dumps(data, ensure_ascii=False, indent=2))
        
        print("\n完成!")
        
    except HTTPError as e:
        print(f"HTTP错误: {e.code} - {e.reason}")
        if e.code == 403:
            print("可能原因: Token无效或已过期")
        elif e.code == 400:
            print("可能原因: 请求参数错误")
    except URLError as e:
        print(f"URL错误: {e.reason}")
    except Exception as e:
        print(f"错误: {e}")
        import traceback
        traceback.print_exc()

if __name__ == "__main__":
    main()
