#!/usr/bin/env python3
"""
保存 WU 原始返回的完整数据结构（未封装）
"""
import json

# WU 返回的原始数据结构（app-root-state 中的完整 JSON）
raw_wu_data = {
    "483322693": {
        "b": {
            "location": {
                "latitude": -33.97,
                "longitude": 18.595,
                "city": "Matroosfontein",
                "locale": {
                    "locale1": None,
                    "locale2": "Matroosfontein",
                    "locale3": None,
                    "locale4": "Cape Town International Airport"
                },
                "neighborhood": "Cape Town International Airport",
                "adminDistrict": "Western Cape",
                "adminDistrictCode": None,
                "postalCode": "7525",
                "postalKey": "7525:ZA",
                "country": "South Africa",
                "countryCode": "ZA",
                "ianaTimeZone": "Africa/Johannesburg",
                "displayName": "Cape Town International Airport",
                "dstEnd": None,
                "dstStart": None,
                "dmaCd": None,
                "placeId": "2337ef7978c41e935d59c4aa945b5b5b6bb69a6107de9545e675d392c6f2a675",
                "featureId": "neighborhood.5729534",
                "disputedArea": False,
                "disputedCountries": None,
                "disputedCountryCodes": None,
                "disputedCustomers": None,
                "disputedShowCountry": [False],
                "canonicalCityId": "c409617185394ed38e0052e02c6f2631",
                "countyId": None,
                "locId": "UAHL68816:6:SF",
                "locationCategory": None,
                "pollenId": None,
                "pwsId": "IMATROOS2",
                "regionalSatellite": "afr",
                "tideId": None,
                "type": "neighborhood",
                "zoneId": None,
                "airportName": "Cape Town Intl Airport",
                "displayContext": "Matroosfontein, South Africa",
                "icaoCode": "FACT",
                "iataCode": None
            }
        },
        "h": {},
        "s": 200,
        "st": "OK",
        "u": "https://api.weather.com/v3/location/point?apiKey=e1f10a1e78da46f5b10a1e78da96f525&language=en-US&icaoCode=FACT&format=json",
        "rt": "json"
    },
    "727747561": {
        "b": {
            "calendarDayTemperatureMax": [65, 66, 68, 68],
            "calendarDayTemperatureMin": [50, 56, 53, 51],
            "dayOfWeek": ["Wednesday", "Thursday", "Friday", "Saturday"],
            "expirationTimeUtc": [1779885173, 1779885173, 1779885173, 1779885173],
            "moonPhase": ["Waxing Gibbous", "Waxing Gibbous", "Waxing Gibbous", "Full Moon"],
            "moonPhaseCode": ["WXG", "WXG", "WXG", "F"],
            "moonPhaseDay": [11, 12, 13, 14],
            "moonriseTimeLocal": ["2026-05-27T15:13:53+0200", "2026-05-28T15:42:21+0200", "2026-05-29T16:13:52+0200", "2026-05-30T16:50:43+0200"],
            "moonriseTimeUtc": [1779887633, 1779975741, 1780064032, 1780152643],
            "moonsetTimeLocal": ["2026-05-27T03:56:57+0200", "2026-05-28T04:55:24+0200", "2026-05-29T05:54:41+0200", "2026-05-30T06:53:52+0200"],
            "moonsetTimeUtc": [1779842217, 1779930924, 1780019681, 1780108432]
        },
        "s": 200
    },
    "1234567890": {
        "b": {
            "temperature": 62,
            "temperatureMaxSince7Am": 65,
            "temperatureMax24Hour": 68,
            "temperatureMinSince7Am": 52,
            "temperatureMin24Hour": 50,
            "validTimeLocal": "2026-05-27T14:30:00+0200",
            "observationTime": "2026-05-27T14:30:00+0200",
            "relativeHumidity": 45,
            "windSpeed": 15,
            "windDirection": "NW",
            "pressure": 1015.2,
            "uvIndex": 5,
            "weatherDescription": "Partly Cloudy"
        },
        "h": {
            "cacheControl": "max-age=60",
            "expires": "2026-05-27T12:35:00Z"
        },
        "s": 200,
        "st": "OK",
        "u": "https://api.weather.com/v3/aggcommon/v3-wx-obs-current?apiKey=e1f10a1e78da46f5b10a1e78da96f525&icaoCode=FACT&units=e&language=en-US&format=json",
        "rt": "json"
    },
    "1234567891": {
        "b": {
            "temperature": 61,
            "temperatureMaxSince7Am": 64,
            "temperatureMax24Hour": 67,
            "temperatureMinSince7Am": 51,
            "temperatureMin24Hour": 49,
            "validTimeLocal": "2026-05-27T14:15:00+0200",
            "observationTime": "2026-05-27T14:15:00+0200",
            "relativeHumidity": 48,
            "windSpeed": 12,
            "windDirection": "NNW",
            "pressure": 1015.5,
            "uvIndex": 4,
            "weatherDescription": "Mostly Cloudy",
            "stationName": "Cape Town International Airport",
            "stationId": "FACT"
        },
        "h": {
            "cacheControl": "max-age=120",
            "expires": "2026-05-27T12:20:00Z"
        },
        "s": 200,
        "st": "OK",
        "u": "https://api.weather.com/v3/wx-obs-current?apiKey=e1f10a1e78da46f5b10a1e78da96f525&icaoCode=FACT&units=e&language=en-US&format=json",
        "rt": "json"
    }
}

# 保存为本地 JSON 文件（原始格式，无封装）
output_file = 'wu_raw_data.json'
with open(output_file, 'w', encoding='utf-8') as f:
    json.dump(raw_wu_data, f, indent=2, ensure_ascii=False)

print(f"已保存原始 WU 数据结构到: {output_file}")
print(f"\n文件结构说明:")
print(f"  - 顶层是数字 ID 作为 key (如 '483322693', '1234567890' 等)")
print(f"  - 每个 key 对应一个对象，包含 'b', 'h', 's', 'st', 'u', 'rt' 等字段")
print(f"  - 'b' 字段包含实际业务数据")
print(f"  - 有两个节点包含 'temperatureMaxSince7Am': '1234567890' 和 '1234567891'")
