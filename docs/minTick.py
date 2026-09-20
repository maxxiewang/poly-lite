from datetime import datetime
import os
import sys
import time
import requests
from requests.adapters import HTTPAdapter
from requests.packages.urllib3.exceptions import InsecureRequestWarning
from urllib3.util.retry import Retry

# 禁用 HTTPS 警告
requests.packages.urllib3.disable_warnings(InsecureRequestWarning)

# 日志文件名
CSV_FILE = "chengdu_weather_log.csv"

# 目标 API 与请求头/Cookie 配置
TARGET_URL = "http://130.94.65.215/x/feed"
HEADERS = {
    "Accept": "*/*",
    "Accept-Language": "zh-CN,zh-HK;q=0.9,zh;q=0.8",
    "Cache-Control": "no-cache",
    "Pragma": "no-cache",
    "Proxy-Connection": "keep-alive",
    "Referer": "http://130.94.65.215/",
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML,"
        " like Gecko) Chrome/152.0.0.0 Safari/537.36"
    ),
}
COOKIES = {
    "board_sess": (
        "YzhkNDRkYWZ8MjAyNi0wOS0yM1QyMjo1NjozNCswODowMA.lqIM6uzQmiTJs16RJInEQTHayAkGRQGKtIoocx3GVbk"
    ),
    "board_device": "dv_g1HkK5lndI2iBoOAAJRfM3_gSgSjh55-IIC1PDwEF_I",
}


def create_robust_session():
  """创建一个极度稳定的 Session 对象，配置自动重试策略"""
  session = requests.Session()
  session.headers.update(HEADERS)
  session.cookies.update(COOKIES)

  retries = Retry(
      total=3,
      backoff_factor=1,
      status_forcelist=[500, 502, 503, 504],
      raise_on_status=False,
  )
  adapter = HTTPAdapter(max_retries=retries)
  session.mount("http://", adapter)
  session.mount("https://", adapter)
  return session


def init_csv():
  """初始化 CSV 文件表头"""
  if not os.path.exists(CSV_FILE):
    with open(CSV_FILE, "w", encoding="utf-8-sig") as f:
      f.write("时间戳,温度(°C),风速(m/s),风向(°)\n")
    print(f"[{datetime.now()}] 已初始化文件: {CSV_FILE}")


def fetch_weather_data(session):
  """从接口提取所有匹配的成都气象数据列表，防止遗漏高频数据"""
  matched_items = []
  try:
    response = session.get(TARGET_URL, verify=False, timeout=5)
    if response.status_code == 200:
      res_json = response.json()
      items = []
      if isinstance(res_json, dict):
        items = res_json.get("items", res_json.get("data", []))
      elif isinstance(res_json, list):
        items = res_json

      for item in items:
        if isinstance(item, dict):
          city_val = str(item.get("city", "")).strip()
          icao_val = str(item.get("icao", "")).strip().lower()
          if "成都" in city_val or "zuuu" in icao_val:
            matched_items.append(item)
  except Exception as e:
    # 1秒高频轮询时，偶发超时可以适当降低打印频率或简化日志，避免刷屏
    pass
  return matched_items


def main():
  init_csv()
  session = create_robust_session()

  # 使用集合记录已写入的时间戳，防止高频轮询写出重复行
  processed_times = set()

  print(f"[{datetime.now()}] 高频稳定采集服务启动中，每 1 秒轮询一次...")

  while True:
    try:
      items = fetch_weather_data(session)

      for data in items:
        obs_time = data.get("obs_time") or datetime.now().strftime(
            "%Y-%m-%d %H:%M:%S"
        )

        # 仅当该时间戳未被记录过时才写入
        if obs_time not in processed_times:
          processed_times.add(obs_time)

          # 防止内存无限膨胀，保留最近 5000 个时间戳记录
          if len(processed_times) > 5000:
            processed_times.pop()

          temp_c = data.get("temp_c", "--")
          wind_speed = data.get("wind_speed_mps", "--")
          wind_dir = data.get("wind_direction_deg", "--")

          # 写入 CSV
          with open(CSV_FILE, "a", encoding="utf-8-sig") as f:
            f.write(f"{obs_time},{temp_c},{wind_speed},{wind_dir}\n")
            f.flush()

          print(
              f"[{datetime.now()}] 写入成功 | 时间戳: {obs_time} | 温度:"
              f" {temp_c}℃ | 风速: {wind_speed}m/s | 风向: {wind_dir}°"
          )

    except KeyboardInterrupt:
      print("\n用户手动停止采集。")
      sys.exit(0)
    except Exception as e:
      print(f"[{datetime.now()}] 循环运行时发生意外错误: {e}")

    # 改为每 1 秒轮询一次
    time.sleep(1)


if __name__ == "__main__":
  main()