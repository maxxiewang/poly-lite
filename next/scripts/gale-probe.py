#!/usr/bin/env python3
"""Probe Tomorrow.io Gale's accessible aviation-weather data for one ICAO airport."""

from __future__ import annotations

import json
import os
import socket
import sys
import urllib.error
import urllib.request
from pathlib import Path


def load_env_file(path: Path) -> None:
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def ask(api_key: str, index: int, body: dict[str, object], timeout: int = 75) -> None:
    payload = json.dumps(body).encode("utf-8")
    request = urllib.request.Request(
        "https://api.tomorrow.io/v4/gale-ai/chat",
        data=payload,
        headers={"apikey": api_key, "content-type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read().decode("utf-8", errors="replace")
            quota = response.headers.get("X-Quota-Remaining-Gale", "unknown")
            print(f"\n===== Probe {index}: HTTP {response.status} · quota={quota} =====", flush=True)
            print(body, flush=True)
    except urllib.error.HTTPError as error:
        body = error.read().decode("utf-8", errors="replace")
        quota = error.headers.get("X-Quota-Remaining-Gale", "unknown")
        print(f"\n===== Probe {index}: HTTP {error.code} · quota={quota} =====", flush=True)
        print(body, flush=True)
    except urllib.error.URLError as error:
        print(f"\n===== Probe {index}: network error =====", flush=True)
        print(str(error), flush=True)
    except (socket.timeout, TimeoutError) as error:
        print(f"\n===== Probe {index}: timed out after {timeout} seconds =====", flush=True)
        print(str(error), flush=True)


def main() -> None:
    load_env_file(Path(__file__).resolve().parents[1] / ".env.production")
    args = sys.argv[1:]
    key_name = "TOMORROW_IO_API_KEY"
    if args[:1] == ["--example"] and len(args) == 2:
        key_name = args[1]
    api_key = os.environ.get(key_name, "").strip()
    if not api_key:
        raise RuntimeError(f"Missing {key_name} configuration")

    if args[:1] == ["--example"] and len(args) in (1, 2):
        print(f"Starting exact Tomorrow.io documentation example with {key_name} (1 request, 180-second timeout).", flush=True)
        ask(api_key, 1, {"question": "Will it rain tomorrow in Boston?"}, timeout=180)
        return

    icao = (sys.argv[1] if len(sys.argv) > 1 else "KLGA").upper()
    timezone = sys.argv[2] if len(sys.argv) > 2 else "America/New_York"

    prompts = [
        f"针对 ICAO {icao}，请说明你当前能访问哪些站点级实时与预报资料。请逐项列出数据类型、最新数据时间、数据来源；资料不可用时必须明确说“不可用”，不要猜测。",
        f"针对 ICAO {icao}，请列出最新 METAR 的原始报文和观测 UTC 时间；再列出当前有效 TAF 的原始报文、签发 UTC 时间和有效 UTC 时段。逐项说明资料来源；任何无法确认的字段写“不可用”，不要补全。",
        f"针对 ICAO {icao}，请判断机场附近当前是否存在会影响未来 6 小时最高温的降水、低云或对流。请分别说明：是否使用雷达/卫星/闪电实况、各资料的时间、与机场的空间关系、以及主要不确定性。若未访问某类资料，明确写“不可用”。",
    ]
    limit = int(sys.argv[3]) if len(sys.argv) > 3 else len(prompts)
    print(f"Starting Gale probe for {icao} ({min(limit, len(prompts))} requests).", flush=True)
    for index, prompt in enumerate(prompts[:limit], start=1):
        ask(api_key, index, {
            "question": prompt,
            "language": "zh-CN",
            "units": "metric",
            "timezone": timezone,
            "prompt": "这是一次资料可用性核验，不是交易建议。优先报告可核验的原始资料、时间戳与来源；不要给出价格、盘口或交易指令。",
        })


if __name__ == "__main__":
    main()
