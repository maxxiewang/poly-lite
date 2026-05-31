#!/usr/bin/env python3
"""
GeoVisEarth 实况数据定时抓取脚本
每6分钟抓取一次国内机场天气数据
"""

import json
import os
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from urllib.error import URLError, HTTPError

BASE_DIR = Path(__file__).parent
DB_PATH = BASE_DIR / "poly_data.db"
SWITCH_FILE = BASE_DIR / "geovis_fetcher.switch"
LOG_DIR = BASE_DIR / "logs"
LOG_DIR.mkdir(exist_ok=True)

API_URL = "https://api.open.geovisearth.com/v2/cn/area/basic"
TOKEN = "1773b5754a36d8f057b2d284bd8030e2"

def is_switch_on():
    """检查开关是否开启"""
    if not SWITCH_FILE.exists():
        return False
    
    with open(SWITCH_FILE, 'r') as f:
        status = f.read().strip().lower()
        return status == 'on'

def toggle_switch(status: str):
    """切换开关状态"""
    with open(SWITCH_FILE, 'w') as f:
        f.write(status.upper())
    print(f"开关已切换为: {status.upper()}")

def get_chinese_airports():
    """从数据库获取国内机场列表"""
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    
    cursor.execute("""
        SELECT 
            id,
            name_cn,
            name_en,
            airport_code,
            latitude,
            longitude,
            timezone
        FROM weather_cities 
        WHERE country = '中国' 
            AND is_active = 1 
            AND airport_code IS NOT NULL
            AND latitude IS NOT NULL
            AND longitude IS NOT NULL
        ORDER BY sort_order, id
    """)
    
    airports = []
    for row in cursor.fetchall():
        airports.append({
            'id': row[0],
            'name_cn': row[1],
            'name_en': row[2],
            'airport_code': row[3],
            'latitude': row[4],
            'longitude': row[5],
            'timezone': row[6]
        })
    
    conn.close()
    return airports

def fetch_geovis_data(lon: float, lat: float, timeout: int = 30) -> dict:
    """调用GeoVisEarth API获取实况数据"""
    location = f"{lon},{lat}"
    query = urlencode({"token": TOKEN, "location": location})
    url = f"{API_URL}?{query}"
    
    request = Request(
        url,
        headers={
            "User-Agent": "poly-lite-geovis-fetcher/1.0",
            "Accept": "application/json",
        }
    )
    
    with urlopen(request, timeout=timeout) as response:
        charset = response.headers.get_content_charset() or "utf-8"
        return json.loads(response.read().decode(charset))

def parse_wind_speed(ws_desc: str) -> float:
    """解析风力等级为风速"""
    if not ws_desc:
        return None
    
    wind_scale_map = {
        '1级': 0.9,
        '2级': 2.4,
        '3级': 4.4,
        '4级': 6.7,
        '5级': 9.3,
        '6级': 12.3,
        '7级': 15.5,
        '8级': 18.9,
        '9级': 22.6,
        '10级': 26.4,
    }
    
    return wind_scale_map.get(ws_desc)

def save_observation(airport: dict, data: dict):
    """保存观测数据到数据库"""
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    
    result = data.get('result', {})
    date_info = data.get('date', {})
    
    observed_at_utc = datetime.now(timezone.utc).isoformat()
    observed_at_local = datetime.now().isoformat()
    
    temp_c = result.get('tem')
    rh_pct = result.get('rh')
    pressure_hpa = result.get('prs')
    weather_code = result.get('wp_code')
    weather_text = result.get('wp')
    wind_desc = result.get('wd_desc')
    ws_desc = result.get('ws_desc')
    wind_speed_mps = parse_wind_speed(ws_desc)
    
    cursor.execute("""
        INSERT INTO weather_observations (
            city_key, station_group, source, 
            source_station_id, source_station_name,
            timezone, observed_at_utc, observed_at_local,
            temp_c, rh_pct, wind_dir_deg, wind_speed_mps,
            pressure_hpa, weather_code, weather_text, payload_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        airport['airport_code'],
        'airport',
        'geovis',
        airport['airport_code'],
        airport['name_cn'],
        airport['timezone'],
        observed_at_utc,
        observed_at_local,
        temp_c,
        rh_pct,
        None,
        wind_speed_mps,
        pressure_hpa,
        weather_code,
        f"{weather_text} {wind_desc}",
        json.dumps(data, ensure_ascii=False)
    ))
    
    conn.commit()
    conn.close()

def log_message(message: str):
    """记录日志"""
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    log_line = f"[{timestamp}] {message}\n"
    
    log_file = LOG_DIR / f"geovis_fetcher_{datetime.now().strftime('%Y%m%d')}.log"
    with open(log_file, 'a', encoding='utf-8') as f:
        f.write(log_line)
    
    print(log_line.strip())

def main():
    if len(sys.argv) > 1:
        command = sys.argv[1].lower()
        if command in ['on', 'off']:
            toggle_switch(command)
            return
        elif command == 'status':
            status = "ON" if is_switch_on() else "OFF"
            print(f"当前开关状态: {status}")
            return
    
    if not is_switch_on():
        log_message("开关未开启，跳过抓取")
        return
    
    log_message("开始抓取GeoVisEarth数据...")
    
    airports = get_chinese_airports()
    log_message(f"找到 {len(airports)} 个国内机场")
    
    success_count = 0
    fail_count = 0
    
    for airport in airports:
        try:
            data = fetch_geovis_data(airport['longitude'], airport['latitude'])
            
            if data.get('status') == 0:
                save_observation(airport, data)
                result = data.get('result', {})
                log_message(
                    f"✓ {airport['name_cn']} ({airport['airport_code']}): "
                    f"{result.get('tem')}°C, {result.get('rh')}%, {result.get('wp')}"
                )
                success_count += 1
            else:
                log_message(
                    f"✗ {airport['name_cn']} ({airport['airport_code']}): "
                    f"API错误 - {data.get('msg')}"
                )
                fail_count += 1
        except Exception as e:
            log_message(f"✗ {airport['name_cn']} ({airport['airport_code']}): {e}")
            fail_count += 1
    
    log_message(f"抓取完成: 成功 {success_count}, 失败 {fail_count}")

if __name__ == "__main__":
    main()
