import argparse
import json
from datetime import datetime, timezone

import requests


METAR_URL = "https://aviationweather.gov/api/data/metar"
GEOVIS_URL = "https://api.open.geovisearth.com/v2/cn/area/professional"
TOKEN = "1773b5754a36d8f057b2d284bd8030e2"

AREA_CODES = {
    "顺义": "WTX_CH101010400",
    "朝阳": "WTX_CH101010300",
    "北京": "WTX_CH101010100",
}


def to_float(value, default=None):
    try:
        if value in (None, "", "M"):
            return default
        return float(value)
    except (TypeError, ValueError):
        return default


def parse_wind_dir(value):
    try:
        if value in (None, "", "VRB"):
            return None
        return float(value)
    except (TypeError, ValueError):
        return None


def cloud_code(clouds):
    if not clouds:
        return 0
    covers = [layer.get("cover") for layer in clouds if layer.get("cover")]
    if any(code == "OVC" for code in covers):
        return 3
    if any(code == "BKN" for code in covers):
        return 2
    if any(code == "SCT" for code in covers):
        return 1
    return 0


def cloud_code_from_pct(value):
    cover = to_float(value)
    if cover is None:
        return None
    if cover >= 87:
        return 3
    if cover >= 60:
        return 2
    if cover >= 20:
        return 1
    return 0


def angular_diff(a, b):
    if a is None or b is None:
        return None
    diff = abs(float(a) - float(b)) % 360
    return min(diff, 360 - diff)


def parse_geovis_time(value):
    return datetime.strptime(str(value), "%Y%m%d%H%M%S")


def parse_metar_time(value):
    return datetime.fromtimestamp(float(value), tz=timezone.utc).astimezone().replace(tzinfo=None)


def fetch_zbaa_metar():
    response = requests.get(
        METAR_URL,
        params={"ids": "ZBAA", "format": "json", "hours": 6},
        timeout=20,
        headers={"User-Agent": "poly-lite-weather/0.1"},
    )
    response.raise_for_status()
    data = response.json()
    if not data:
        raise RuntimeError("No METAR returned for ZBAA")
    obs = data[0]
    temp = to_float(obs.get("temp"))
    dew = to_float(obs.get("dewp"))
    return {
        "source": "ZBAA_METAR",
        "time": parse_metar_time(obs.get("obsTime")),
        "temp_c": temp,
        "dewpoint_c": dew,
        "spread_c": None if temp is None or dew is None else temp - dew,
        "wind_dir_deg": parse_wind_dir(obs.get("wdir")),
        "wind_speed_mps": to_float(obs.get("wspd")),
        "wind_gust_mps": to_float(obs.get("wgst")),
        "cloud_code": cloud_code(obs.get("clouds", [])),
        "wx": obs.get("wxString"),
    }


def fetch_geovis_area(name, area_code):
    response = requests.get(
        GEOVIS_URL,
        params={"token": TOKEN, "location": area_code},
        timeout=20,
        headers={"User-Agent": "poly-lite-weather/0.1"},
    )
    response.raise_for_status()
    payload = response.json()
    result = payload.get("result", {})
    temp = to_float(result.get("tem"))
    dew = to_float(result.get("dp_tem"))
    return {
        "source": f"GEOVIS_{name}",
        "time": parse_geovis_time(payload["date"]["time"]),
        "temp_c": temp,
        "dewpoint_c": dew,
        "spread_c": None if temp is None or dew is None else temp - dew,
        "wind_dir_deg": to_float(result.get("wd")),
        "wind_speed_mps": to_float(result.get("ws")),
        "wind_gust_mps": to_float(result.get("gust_speed")),
        "cloud_code": cloud_code_from_pct(result.get("cloud_cover")),
        "cloud_cover_pct": to_float(result.get("cloud_cover")),
        "wx": result.get("wp"),
    }


def compare_against_metar(anchor, proxy):
    return {
        "proxy": proxy["source"],
        "obs_time": proxy["time"].isoformat(sep=" "),
        "temp_bias_c": None if proxy["temp_c"] is None or anchor["temp_c"] is None else round(proxy["temp_c"] - anchor["temp_c"], 2),
        "dewpoint_bias_c": None if proxy["dewpoint_c"] is None or anchor["dewpoint_c"] is None else round(proxy["dewpoint_c"] - anchor["dewpoint_c"], 2),
        "spread_bias_c": None if proxy["spread_c"] is None or anchor["spread_c"] is None else round(proxy["spread_c"] - anchor["spread_c"], 2),
        "wind_dir_diff_deg": None if proxy["wind_dir_deg"] is None or anchor["wind_dir_deg"] is None else round(angular_diff(proxy["wind_dir_deg"], anchor["wind_dir_deg"]), 1),
        "wind_speed_bias_mps": None if proxy["wind_speed_mps"] is None or anchor["wind_speed_mps"] is None else round(proxy["wind_speed_mps"] - anchor["wind_speed_mps"], 2),
        "wind_gust_bias_mps": None if proxy["wind_gust_mps"] is None or anchor["wind_gust_mps"] is None else round(proxy["wind_gust_mps"] - anchor["wind_gust_mps"], 2),
        "cloud_code_bias": None if proxy["cloud_code"] is None or anchor["cloud_code"] is None else proxy["cloud_code"] - anchor["cloud_code"],
        "weather": proxy.get("wx"),
    }


def build_report():
    zbaa = fetch_zbaa_metar()
    proxies = [fetch_geovis_area(name, code) for name, code in AREA_CODES.items()]
    comparisons = [compare_against_metar(zbaa, proxy) for proxy in proxies]
    return {"zbaa_metar": zbaa, "proxies": proxies, "comparisons": comparisons}


def print_human(report):
    anchor = report["zbaa_metar"]
    print("ZBAA METAR vs Geovis Proxy Probe")
    print("=" * 84)
    print(
        f"ZBAA | 时间={anchor['time']} | 温度={anchor['temp_c']}C | 露点={anchor['dewpoint_c']}C | "
        f"温差={anchor['spread_c']}C | 风向={anchor['wind_dir_deg']}° | 风速={anchor['wind_speed_mps']}m/s | "
        f"阵风={anchor['wind_gust_mps']}m/s | cloud_code={anchor['cloud_code']} | 天气={anchor['wx']}"
    )
    print("-" * 84)
    for row in report["comparisons"]:
        print(
            f"{row['proxy']:>14} | 温度偏差={row['temp_bias_c']}C | 露点偏差={row['dewpoint_bias_c']}C | "
            f"温差偏差={row['spread_bias_c']}C | 风向差={row['wind_dir_diff_deg']}° | "
            f"风速偏差={row['wind_speed_bias_mps']}m/s | 阵风偏差={row['wind_gust_bias_mps']}m/s | "
            f"云码偏差={row['cloud_code_bias']} | 天气={row['weather']}"
        )


def main():
    parser = argparse.ArgumentParser(description="Compare ZBAA METAR with Geovis Shunyi/Chaoyang proxies.")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    report = build_report()
    if args.json:
        print(json.dumps(report, ensure_ascii=False, default=str, indent=2))
        return
    print_human(report)


if __name__ == "__main__":
    main()
