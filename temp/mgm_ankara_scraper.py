#!/usr/bin/env python3
"""
土耳其气象局(MGM)官方API爬虫
获取Esenboğa机场等特定站点的天气数据
"""

import json
from datetime import datetime
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import URLError, HTTPError
from urllib.parse import quote

BASE_DIR = Path(__file__).parent
RESPONSES_DIR = BASE_DIR / "api_responses"
RESPONSES_DIR.mkdir(exist_ok=True)

MGM_API_BASE = "https://servis.mgm.gov.tr/web"

def fetch_json(url: str, timeout: int = 30) -> dict:
    """发送HTTP请求获取JSON数据"""
    request = Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
            "Accept": "application/json",
            "Origin": "https://www.mgm.gov.tr",
            "Referer": "https://www.mgm.gov.tr/",
        }
    )
    
    with urlopen(request, timeout=timeout) as response:
        charset = response.headers.get_content_charset() or "utf-8"
        return json.loads(response.read().decode(charset))

def get_station_info(city: str, district: str = "") -> dict:
    """获取站点信息（包括merkezId等）"""
    if district:
        url = f"{MGM_API_BASE}/merkezler?il={quote(city)}&ilce={quote(district)}"
    else:
        url = f"{MGM_API_BASE}/merkezler?il={quote(city)}"
    
    data = fetch_json(url)
    
    if isinstance(data, list) and len(data) > 0:
        if len(data) > 1 and district:
            for station in data:
                if station.get('ilce') == district:
                    return station
        return data[0]
    
    return None

def get_current_weather(merkez_id: int) -> dict:
    """获取当前天气数据"""
    url = f"{MGM_API_BASE}/sondurumlar?merkezid={merkez_id}"
    data = fetch_json(url)
    
    if isinstance(data, list) and len(data) > 0:
        return data[0]
    
    return None

def get_daily_forecast(ist_no: int) -> list:
    """获取每日预报"""
    url = f"{MGM_API_BASE}/tahminler/gunluk?istno={ist_no}"
    return fetch_json(url)

def get_hourly_forecast(ist_no: int) -> list:
    """获取小时预报"""
    url = f"{MGM_API_BASE}/tahminler/saatlik?istno={ist_no}"
    return fetch_json(url)

def save_response(data: dict, filename: str):
    """保存API响应"""
    json_file = RESPONSES_DIR / filename
    with open(json_file, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    print(f"已保存: {json_file}")

def main():
    city = "Ankara"
    district = "Esenboğa Havalimanı"
    
    print(f"获取 {city} - {district} 站点信息...")
    
    try:
        station = get_station_info(city, district)
        
        if not station:
            print(f"错误: 未找到站点 {city} - {district}")
            return
        
        print(f"\n站点信息:")
        print(f"  站点ID: {station['merkezId']}")
        print(f"  城市: {station['il']}")
        print(f"  区县: {station.get('ilce', 'N/A')}")
        print(f"  经度: {station['boylam']}")
        print(f"  纬度: {station['enlem']}")
        print(f"  海拔: {station.get('yukseklik', 'N/A')}m")
        
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        save_response(station, f"mgm_station_{timestamp}.json")
        
        print(f"\n获取当前天气数据...")
        current = get_current_weather(station['merkezId'])
        
        if current:
            print(f"\n当前天气 ({current.get('veriZamani', 'N/A')}):")
            print(f"  温度: {current.get('sicaklik', 'N/A')}°C")
            print(f"  湿度: {current.get('nem', 'N/A')}%")
            print(f"  风速: {current.get('ruzgarHiz', 'N/A')} km/h")
            print(f"  风向: {current.get('ruzgarYon', 'N/A')}°")
            print(f"  气压: {current.get('aktuelBasinc', 'N/A')} hPa")
            print(f"  海平面气压: {current.get('denizeIndirgenmisBasinc', 'N/A')} hPa")
            print(f"  能见度: {current.get('gorus', 'N/A')} km")
            print(f"  天气现象: {current.get('hadiseKodu', 'N/A')}")
            
            save_response(current, f"mgm_current_{timestamp}.json")
        
        if station.get('gunlukTahminIstNo'):
            print(f"\n获取每日预报...")
            daily = get_daily_forecast(station['gunlukTahminIstNo'])
            if daily:
                print(f"获取到 {len(daily)} 天预报数据")
                save_response(daily, f"mgm_daily_{timestamp}.json")
        
        print("\n完成!")
        
    except HTTPError as e:
        print(f"HTTP错误: {e.code} - {e.reason}")
    except URLError as e:
        print(f"URL错误: {e.reason}")
    except Exception as e:
        print(f"错误: {e}")
        import traceback
        traceback.print_exc()

if __name__ == "__main__":
    main()
