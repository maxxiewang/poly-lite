#!/usr/bin/env python3
"""
爬取Polymarket天气市场，统计当前有多少城市站
优先筛选5月29日的合约
"""
import requests
import json
import re
from datetime import datetime
from collections import defaultdict


def fetch_weather_events():
    """通过Gamma API获取天气相关事件"""
    base_url = "https://gamma-api.polymarket.com/events"
    
    cities = set()
    city_details = defaultdict(list)  # city -> [market_titles]
    
    # 分页获取，tag=weather
    offset = 0
    limit = 100
    total_fetched = 0
    
    while True:
        params = {
            "limit": limit,
            "offset": offset,
            "tag": "weather",
            "active": "true",
        }
        
        try:
            resp = requests.get(base_url, params=params, timeout=30)
            resp.raise_for_status()
            events = resp.json()
        except Exception as e:
            print(f"请求失败(offset={offset}): {e}")
            break
        
        if not events:
            break
        
        total_fetched += len(events)
        
        for event in events:
            title = event.get("title", "")
            # 提取城市名，匹配 "Highest/Lowest temperature in XXX on ..."
            match = re.search(r"(?:Highest|Lowest)\s+temperature\s+in\s+(.+?)\s+on\s+(.+?)[?\s]", title)
            if match:
                city = match.group(1).strip()
                date_str = match.group(2).strip()
                cities.add(city)
                city_details[city].append({
                    "title": title,
                    "date": date_str,
                    "slug": event.get("slug", ""),
                })
        
        print(f"已获取 {total_fetched} 个事件，当前城市数: {len(cities)}")
        
        if len(events) < limit:
            break
        offset += limit
    
    return cities, city_details


def fetch_temperature_markets():
    """通过Gamma API获取温度相关市场"""
    base_url = "https://gamma-api.polymarket.com/markets"
    
    cities = set()
    city_details = defaultdict(list)
    
    offset = 0
    limit = 100
    total_fetched = 0
    
    while True:
        params = {
            "limit": limit,
            "offset": offset,
            "tag": "temperature",
            "active": "true",
        }
        
        try:
            resp = requests.get(base_url, params=params, timeout=30)
            resp.raise_for_status()
            markets = resp.json()
        except Exception as e:
            print(f"请求失败(offset={offset}): {e}")
            break
        
        if not markets:
            break
        
        total_fetched += len(markets)
        
        for market in markets:
            question = market.get("question", "")
            # 匹配 "Highest/Lowest temperature in XXX on ..."
            match = re.search(r"(?:Highest|Lowest)\s+temperature\s+in\s+(.+?)\s+on\s+(.+?)[?\s]", question)
            if match:
                city = match.group(1).strip()
                date_str = match.group(2).strip()
                cities.add(city)
                city_details[city].append({
                    "question": question,
                    "date": date_str,
                    "condition_id": market.get("conditionId", ""),
                })
        
        print(f"已获取 {total_fetched} 个市场，当前城市数: {len(cities)}")
        
        if len(markets) < limit:
            break
        offset += limit
    
    return cities, city_details


def filter_may30(city_details):
    """筛选5月30日的合约"""
    may30_cities = {}
    for city, markets in city_details.items():
        may30_markets = []
        for m in markets:
            date = m.get("date", m.get("question", ""))
            title = m.get("title", "")
            question = m.get("question", "")
            # 匹配 May 30 或 05-30 等格式
            if any(x in date or x in title or x in question for x in ["May 30", "05-30", "05/30"]):
                may30_markets.append(m)
        if may30_markets:
            may30_cities[city] = may30_markets
    return may30_cities


if __name__ == "__main__":
    print("=" * 60)
    print("Polymarket 天气市场城市统计")
    print(f"运行时间: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    print("=" * 60)
    
    # 方式1: 通过events接口
    print("\n[1] 通过 Events API 获取天气事件...")
    cities1, details1 = fetch_weather_events()
    
    # 方式2: 通过markets接口
    print("\n[2] 通过 Markets API 获取温度市场...")
    cities2, details2 = fetch_temperature_markets()
    
    # 合并
    all_cities = cities1 | cities2
    all_details = defaultdict(list)
    for city, markets in details1.items():
        all_details[city].extend(markets)
    for city, markets in details2.items():
        all_details[city].extend(markets)
    
    print(f"\n{'=' * 60}")
    print(f"总计城市数: {len(all_cities)}")
    print(f"{'=' * 60}")
    
    # 按字母排序输出所有城市
    print("\n所有城市:")
    for i, city in enumerate(sorted(all_cities), 1):
        market_count = len(all_details[city])
        print(f"  {i:2d}. {city} ({market_count}个市场)")
    
    # 筛选5月30日
    print(f"\n{'=' * 60}")
    print("5月30日合约城市:")
    print(f"{'=' * 60}")
    may30 = filter_may30(all_details)
    if may30:
        for i, (city, markets) in enumerate(sorted(may30.items()), 1):
            print(f"  {i:2d}. {city}")
            for m in markets:
                title = m.get("title", m.get("question", ""))
                print(f"      - {title}")
        print(f"\n5月30日合约城市数: {len(may30)}")
    else:
        print("  未找到5月30日合约，尝试模糊匹配...")
        # 模糊匹配：看日期字段
        for city, markets in all_details.items():
            for m in markets:
                date = m.get("date", "")
                if date:
                    print(f"  {city}: date={date}")
    
    # 保存结果
    result = {
        "fetch_time": datetime.now().isoformat(),
        "total_cities": len(all_cities),
        "cities": sorted(list(all_cities)),
        "may30_cities": list(may30.keys()) if may30 else [],
    }
    output_file = "/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/temp/weather_cities_result.json"
    with open(output_file, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    print(f"\n结果已保存到: {output_file}")
