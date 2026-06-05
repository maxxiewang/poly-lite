#!/usr/bin/env python3
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Optional


ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = ROOT / "next" / ".env.production"
BASE_URL = "https://peakmets.com"
OUTPUT_FILE = ROOT / "temp" / "amsc_hourly_CQ_latest.json"


def load_env_value(key: str) -> Optional[str]:
    if key in os.environ and os.environ[key].strip():
        return os.environ[key].strip()
    if not ENV_FILE.exists():
        return None
    for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        name, value = stripped.split("=", 1)
        if name.strip() != key:
            continue
        return value.strip().strip('"').strip("'")
    return None


def request_json(token: str):
    req = urllib.request.Request(
        f"{BASE_URL}/api/open/v1/hourly-weather/CQ/latest",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
            "User-Agent": "poly-lite-amsc-hourly-probe/1.0",
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            try:
                return resp.status, json.loads(body)
            except json.JSONDecodeError:
                return resp.status, body
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        try:
            payload = json.loads(body)
        except json.JSONDecodeError:
            payload = body
        return exc.code, payload


def save_payload(payload) -> None:
    if isinstance(payload, (dict, list)):
        OUTPUT_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    else:
        OUTPUT_FILE.write_text(str(payload) + "\n", encoding="utf-8")


def main() -> int:
    token = load_env_value("AMSC_API_KEY")
    if not token:
        print(f"AMSC_API_KEY not found in environment or {ENV_FILE}", file=sys.stderr)
        return 1

    status, payload = request_json(token)
    save_payload(payload)

    print("GET https://peakmets.com/api/open/v1/hourly-weather/CQ/latest")
    print(f"HTTP {status}")
    print(f"saved: {OUTPUT_FILE}")
    if isinstance(payload, (dict, list)):
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        print(payload)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
