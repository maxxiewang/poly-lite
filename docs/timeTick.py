from datetime import datetime
import json
import os
import re
import time
import requests

# 彻底绕过本地 7890 代理
os.environ["HTTP_PROXY"] = ""
os.environ["HTTPS_PROXY"] = ""
os.environ["http_proxy"] = ""
os.environ["https_proxy"] = ""

# ==================== 配置项 ====================
UID = "050733b49c81130b24a14084c878d4c8"  # 私钥
TOPIC = "vXf4HGNOk004"  # 主题/设备ID
TYPE = 1  # 1 为 TCP 设备云

API_URL = f"http://api.bemfa.com/api/device/v1/data/1/get/?uid={UID}&topic={TOPIC}&type={TYPE}"

BASE_DIR = "data"
os.makedirs(BASE_DIR, exist_ok=True)

session = requests.Session()
session.trust_env = False  # 禁用环境变量代理


def parse_temperatures(msg_str):
  """解析巴法云消息里的 t1 和 t2"""
  t1, t2 = "", ""
  try:
    data = json.loads(msg_str)
    t1 = data.get("t1", "")
    t2 = data.get("t2", "")
  except Exception:
    m1 = re.search(r"t1[=\:]\s*([0-9\.]+)", str(msg_str), re.IGNORECASE)
    m2 = re.search(r"t2[=\:]\s*([0-9\.]+)", str(msg_str), re.IGNORECASE)
    if m1:
      t1 = m1.group(1)
    if m2:
      t2 = m2.group(1)
  return t1, t2


def append_to_csv(file_path, time_str, t1, t2):
  """写入 CSV 文件，包含 3 列：time, t1, t2"""
  file_exists = os.path.exists(file_path)
  try:
    with open(file_path, "a", encoding="utf-8-sig") as f:
      if not file_exists:
        f.write("time,t1,t2\n")
      f.write(f"{time_str},{t1},{t2}\n")
      f.flush()
    return True
  except PermissionError:
    print(
        f"[{time_str}] ⚠️ 写入失败：文件 '{file_path}'"
        " 被 Excel/WPS 打开占用，请关闭该表格！"
    )
    return False


def save_data_logic(bemfa_dt, t1, t2):
  """按日期统一下载到同一个文件夹中"""
  date_str = bemfa_dt.strftime("%Y-%m-%d")
  time_with_seconds = bemfa_dt.strftime("%H:%M:%S")
  second_int = bemfa_dt.second

  # 1. 直接以【日期】作为文件夹（不再创建按分钟划分的子文件夹）
  date_dir = os.path.join(BASE_DIR, date_str)
  os.makedirs(date_dir, exist_ok=True)

  # 2. 表格 1：每秒记录表 (持续追加写入同一个 second_log.csv)
  sec_csv_path = os.path.join(date_dir, "second_log.csv")
  if append_to_csv(sec_csv_path, time_with_seconds, t1, t2):
    print(
        f"[{time_with_seconds}] ✅ 每秒记录 -> second_log.csv | t1={t1},"
        f" t2={t2}"
    )

  # 3. 表格 2：10秒整数节点记录表 (逢 00, 10, 20, 30, 40, 50 秒追加写入同一个 interval_10s_log.csv)
  if second_int % 10 == 0:
    s10_csv_path = os.path.join(date_dir, "interval_10s_log.csv")
    if append_to_csv(s10_csv_path, time_with_seconds, t1, t2):
      print(
          f"  └─ 🎯 [10秒整数节点 ({second_int:02d}s)] 追加写入 ->"
          " interval_10s_log.csv"
      )


def main():
  print("=" * 60)
  print("巴法云双表采集器（单一文件夹版）已启动")
  print(f"数据保存绝对路径: {os.path.abspath(BASE_DIR)}")
  print("=" * 60)

  last_processed_time = None

  while True:
    start_time = time.time()

    try:
      resp = session.get(API_URL, timeout=3.0)

      if resp.status_code == 200:
        res_json = resp.json()

        latest_item = None
        if isinstance(res_json, dict) and "msg" in res_json:
          latest_item = res_json
        elif res_json.get("data"):
          latest_item = res_json["data"][-1]

        if latest_item:
          latest_msg = latest_item.get("msg", "")
          time_str = latest_item.get("time")

          if time_str:
            try:
              bemfa_dt = datetime.strptime(time_str, "%Y-%m-%d %H:%M:%S")
            except ValueError:
              bemfa_dt = datetime.now()
          else:
            bemfa_dt = datetime.now()

          if time_str != last_processed_time:
            last_processed_time = time_str
            t1, t2 = parse_temperatures(latest_msg)
            save_data_logic(bemfa_dt, t1, t2)

      else:
        print(
            f"[{datetime.now().strftime('%H:%M:%S')}] ❌ HTTP 错误:"
            f" {resp.status_code}"
        )

    except Exception as e:
      print(f"[{datetime.now().strftime('%H:%M:%S')}] ❌ 网络请求异常: {e}")

    elapsed = time.time() - start_time
    time.sleep(max(0, 0.5 - elapsed))


if __name__ == "__main__":
  main()