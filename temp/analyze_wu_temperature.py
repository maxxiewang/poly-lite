#!/usr/bin/env python3
"""
分析Weather Underground上海浦东机场温度数据
"""
import json
from datetime import datetime


def analyze_temperature():
    # 读取JSON数据
    json_file = "/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/api_responses/wunderground_sh_data_20260529_160334.json"

    with open(json_file, 'r', encoding='utf-8') as f:
        data = json.load(f)

    print("=" * 60)
    print("Weather Underground 上海浦东机场 (ZSPD)")
    print("温度数据分析")
    print("=" * 60)

    # 1. 6天预报数据
    forecast_key = "449477763"
    if forecast_key in data:
        forecast = data[forecast_key]
        if 'b' in forecast:
            b = forecast['b']

            print("\n【6天温度预报】")
            print("-" * 60)

            days = b.get('dayOfWeek', [])
            max_temps = b.get('temperatureMax', [])
            min_temps = b.get('temperatureMin', [])
            calendar_max = b.get('calendarDayTemperatureMax', [])
            calendar_min = b.get('calendarDayTemperatureMin', [])

            print(f"{'日期':<12} {'最高温(°F)':<12} {'最低温(°F)':<12} {'日历最高':<12} {'日历最低':<12}")
            print("-" * 60)

            for i in range(len(days)):
                day = days[i] if i < len(days) else 'N/A'
                max_temp = max_temps[i] if i < len(max_temps) and max_temps[i] else 'N/A'
                min_temp = min_temps[i] if i < len(min_temps) and min_temps[i] else 'N/A'
                cal_max = calendar_max[i] if i < len(calendar_max) else 'N/A'
                cal_min = calendar_min[i] if i < len(calendar_min) else 'N/A'
                print(f"{day:<12} {str(max_temp):<12} {str(min_temp):<12} {str(cal_max):<12} {str(cal_min):<12}")

            # 转换为摄氏度
            print("\n【6天温度预报 - 摄氏度】")
            print("-" * 60)
            print(f"{'日期':<12} {'最高温(°C)':<12} {'最低温(°C)':<12}")
            print("-" * 60)

            for i in range(len(days)):
                day = days[i] if i < len(days) else 'N/A'
                max_temp_f = max_temps[i] if i < len(max_temps) and max_temps[i] else None
                min_temp_f = min_temps[i] if i < len(min_temps) and min_temps[i] else None

                max_temp_c = round((max_temp_f - 32) * 5 / 9, 1) if max_temp_f else 'N/A'
                min_temp_c = round((min_temp_f - 32) * 5 / 9, 1) if min_temp_f else 'N/A'

                print(f"{day:<12} {str(max_temp_c):<12} {str(min_temp_c):<12}")

    # 2. 当前观测数据
    print("\n" + "=" * 60)
    print("【当前观测数据】")
    print("=" * 60)

    # 查找所有观测数据键
    obs_keys = [k for k in data.keys() if 'observations' in k.lower() or 'wx-obs' in k.lower()]

    for key in obs_keys[:3]:
        if key in data:
            obs = data[key]
            if isinstance(obs, dict) and 'value' in obs:
                value = obs['value']
                if isinstance(value, list) and len(value) > 0:
                    print(f"\n观测点: {key[:50]}...")
                    for i, station in enumerate(value[:2]):
                        if isinstance(station, dict) and 'v3-wx-observations-current' in station:
                            wx = station['v3-wx-observations-current']
                            print(f"  站点 {i + 1}:")

                            # 提取温度相关字段
                            temp_fields = [
                                'temperature',
                                'temperatureFeelsLike',
                                'temperatureDewPoint',
                                'temperatureHeatIndex',
                                'temperatureWindChill',
                                'temperatureMax24Hour',
                                'temperatureMin24Hour',
                                'temperatureMaxSince7Am'
                            ]

                            for field in temp_fields:
                                if field in wx:
                                    temp_f = wx[field]
                                    temp_c = round((temp_f - 32) * 5 / 9, 1) if temp_f else 'N/A'
                                    print(f"    {field}: {temp_f}°F / {temp_c}°C")

    # 3. 当前主要观测数据
    print("\n" + "=" * 60)
    print("【当前主要观测 - 上海浦东】")
    print("=" * 60)

    # 查找包含当前观测数据的键
    current_keys = [k for k in data.keys() if isinstance(data[k], dict) and 'value' in data[k]]

    for key in current_keys[:5]:
        current = data[key]
        if 'value' in current:
            val = current['value']
            if isinstance(val, dict) and 'temperature' in val:
                print(f"\n数据源: {key[:50]}...")

                temp_fields = [
                    ('temperature', '当前温度'),
                    ('temperatureFeelsLike', '体感温度'),
                    ('temperatureDewPoint', '露点温度'),
                    ('temperatureHeatIndex', '热指数'),
                    ('temperatureWindChill', '风寒指数'),
                    ('temperatureMax24Hour', '24小时最高'),
                    ('temperatureMin24Hour', '24小时最低'),
                    ('temperatureMaxSince7Am', '今日最高(7AM起)')
                ]

                for field, label in temp_fields:
                    if field in val:
                        temp_f = val[field]
                        temp_c = round((temp_f - 32) * 5 / 9, 1)
                        print(f"  {label}: {temp_f}°F ({temp_c}°C)")

                # 其他信息
                other_fields = [
                    ('relativeHumidity', '相对湿度', '%'),
                    ('windSpeed', '风速', 'mph'),
                    ('windDirection', '风向', '°'),
                    ('pressureAltimeter', '气压', 'inHg'),
                    ('visibility', '能见度', 'mi'),
                    ('cloudCover', '云量', '%')
                ]

                for field, label, unit in other_fields:
                    if field in val:
                        print(f"  {label}: {val[field]}{unit}")

    print("\n" + "=" * 60)
    print("数据解析完成")
    print("=" * 60)


if __name__ == "__main__":
    analyze_temperature()
