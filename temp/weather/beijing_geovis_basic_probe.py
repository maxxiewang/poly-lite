import argparse
import json
from pathlib import Path

import pandas as pd
import requests


API_URL = "https://api.open.geovisearth.com/v2/cn/area/professional"
DEFAULT_TOKEN = "1773b5754a36d8f057b2d284bd8030e2"
CODEBOOK_PATH = Path(__file__).resolve().parents[2] / "docs" / "维天信天气全国市区县代码表V2.0.xlsx"

# A first-pass Beijing layout for comparing urban core, southeast plain,
# northern outskirts, and western/northwestern mountain-front districts.
BEIJING_DISTRICTS = [
    "北京",
    "朝阳",
    "顺义",
    "通州",
    "昌平",
    "延庆",
    "大兴",
    "房山",
    "门头沟",
    "密云",
    "平谷",
]


def load_beijing_codes(path: Path) -> pd.DataFrame:
    df = pd.read_excel(path)
    subset = df[(df["省区"] == "北京市") & (df["区县"].isin(BEIJING_DISTRICTS))].copy()
    subset = subset[["城市编码", "区县"]].drop_duplicates().sort_values("城市编码")
    return subset.reset_index(drop=True)


def fetch_professional_weather(token: str, area_code: str) -> dict:
    response = requests.get(
        API_URL,
        params={"token": token, "location": area_code},
        timeout=20,
        headers={"User-Agent": "poly-lite-weather/0.1"},
    )
    response.raise_for_status()
    return response.json()


def build_report(token: str) -> list[dict]:
    rows = []
    codebook = load_beijing_codes(CODEBOOK_PATH)
    for item in codebook.to_dict("records"):
        payload = fetch_professional_weather(token, item["城市编码"])
        result = payload.get("result", {})
        rows.append(
            {
                "district": item["区县"],
                "area_code": item["城市编码"],
                "obs_time": payload.get("date", {}).get("time"),
                "weather": result.get("wp"),
                "temp_c": result.get("tem"),
                "dewpoint_c": result.get("dp_tem"),
                "rh": result.get("rh"),
                "wind_deg": result.get("wd"),
                "wind_dir": result.get("wd_desc"),
                "wind_speed_mps": result.get("ws"),
                "wind_level": result.get("ws_desc"),
                "gust_mps": result.get("gust_speed"),
                "cloud_cover_pct": result.get("cloud_cover"),
                "vis_m": result.get("vis"),
                "precip_1h_mm": result.get("pre_1h"),
                "radiation_wm2": result.get("rad"),
                "pressure_hpa": result.get("prs"),
            }
        )
    return rows


def print_human(rows: list[dict]) -> None:
    print("北京区县 30 要素实况探针")
    print("=" * 72)
    for row in rows:
        print(
            f"{row['district']:>4} | "
            f"时间={row['obs_time']} | "
            f"天气={row['weather']} | "
            f"温度={row['temp_c']}C | "
            f"露点={row['dewpoint_c']}C | "
            f"湿度={row['rh']}% | "
            f"风={row['wind_dir']}({row['wind_deg']}°) {row['wind_speed_mps']}m/s | "
            f"阵风={row['gust_mps']}m/s | "
            f"云量={row['cloud_cover_pct']}% | "
            f"辐射={row['radiation_wm2']}W/㎡ | "
            f"1h雨量={row['precip_1h_mm']}mm | "
            f"能见度={row['vis_m']}m | "
            f"气压={row['pressure_hpa']}hPa"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Probe Geovis Beijing district 30-element weather feed.")
    parser.add_argument("--token", default=DEFAULT_TOKEN)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    rows = build_report(args.token)
    if args.json:
        print(json.dumps(rows, ensure_ascii=False, indent=2))
        return
    print_human(rows)


if __name__ == "__main__":
    main()
