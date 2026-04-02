#!/usr/bin/env python3
"""
AROME API 可用性测试脚本
测试 Open-Meteo Météo-France API 的 AROME 模型
"""
import requests
import json

LAT, LON = 40.47, -3.56  # 马德里 LEMD

# 测试不同的 API 端点和模型
test_cases = [
    {
        "name": "Météo-France API (默认)",
        "url": "https://api.open-meteo.com/v1/meteofrance",
        "params": {
            "latitude": LAT,
            "longitude": LON,
            "hourly": "temperature_2m",
            "timezone": "Europe/Madrid",
            "forecast_days": 2
        }
    },
    {
        "name": "AROME France HD (1.5km)",
        "url": "https://api.open-meteo.com/v1/meteofrance",
        "params": {
            "latitude": LAT,
            "longitude": LON,
            "hourly": "temperature_2m",
            "models": "arome_france_hd",
            "timezone": "Europe/Madrid",
            "forecast_days": 2
        }
    },
    {
        "name": "AROME France 0.025° (2.5km)",
        "url": "https://api.open-meteo.com/v1/meteofrance",
        "params": {
            "latitude": LAT,
            "longitude": LON,
            "hourly": "temperature_2m",
            "models": "arome_france",
            "timezone": "Europe/Madrid",
            "forecast_days": 2
        }
    },
    {
        "name": "ARPEGE Europe (对比)",
        "url": "https://api.open-meteo.com/v1/meteofrance",
        "params": {
            "latitude": LAT,
            "longitude": LON,
            "hourly": "temperature_2m",
            "models": "arpege_europe",
            "timezone": "Europe/Madrid",
            "forecast_days": 2
        }
    },
    {
        "name": "标准 Forecast API (ECMWF)",
        "url": "https://api.open-meteo.com/v1/forecast",
        "params": {
            "latitude": LAT,
            "longitude": LON,
            "hourly": "temperature_2m",
            "models": "ecmwf_aifs025",
            "timezone": "Europe/Madrid",
            "forecast_days": 2
        }
    }
]

print("=" * 70)
print("AROME API 可用性测试")
print(f"测试位置: 马德里 LEMD ({LAT}, {LON})")
print("=" * 70)

for test in test_cases:
    print(f"\n>>> 测试: {test['name']}")
    print(f"    URL: {test['url']}")
    print(f"    参数: {test['params']}")

    try:
        res = requests.get(test['url'], params=test['params'], timeout=15)
        res.raise_for_status()
        data = res.json()

        if 'error' in data:
            print(f"    [失败] API 返回错误: {data.get('reason', 'Unknown')}")
        else:
            hourly = data.get('hourly', {})
            times = hourly.get('time', [])
            temps = hourly.get('temperature_2m', [])

            if times and temps:
                print(f"    [成功] 获取到 {len(times)} 个时间点")
                print(f"    今日温度范围: {min(temps[:24]):.1f}°C ~ {max(temps[:24]):.1f}°C")

                # 保存响应样本
                sample = {
                    'test_name': test['name'],
                    'latitude': data.get('latitude'),
                    'longitude': data.get('longitude'),
                    'elevation': data.get('elevation'),
                    'timezone': data.get('timezone'),
                    'sample_times': times[:5],
                    'sample_temps': temps[:5]
                }

                filename = f"api_responses/arome_test_{test['name'].replace(' ', '_').replace('(', '').replace(')', '').lower()}.json"
                with open(filename, 'w') as f:
                    json.dump(sample, f, indent=2)
                print(f"    样本已保存: {filename}")
            else:
                print(f"    [警告] 返回数据为空")

    except requests.exceptions.RequestException as e:
        print(f"    [错误] 请求异常: {e}")
    except json.JSONDecodeError as e:
        print(f"    [错误] JSON 解析失败: {e}")
    except Exception as e:
        print(f"    [错误] 未知错误: {e}")

print("\n" + "=" * 70)
print("测试完成")
print("=" * 70)
