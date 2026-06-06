#!/usr/bin/env python3
import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Optional


ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = ROOT / "next" / ".env.production"
BASE_URL = "https://peakmets.com"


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


def request_json(city_codes: str, token: str):
    query = urllib.parse.urlencode({"cityCodes": city_codes})
    req = urllib.request.Request(
        f"{BASE_URL}/api/open/v1/runway-observations/snapshot?{query}",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
            "User-Agent": "poly-lite-amsc-snapshot-probe/1.0",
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


def save_payload(path: Path, payload) -> None:
    if isinstance(payload, (dict, list)):
        path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    else:
        path.write_text(str(payload) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="Probe PeakMet/AMSC runway snapshot API.")
    parser.add_argument("--city-codes", default="BJ,SH,WH", help="Comma-separated city codes. Default: BJ,SH,WH")
    parser.add_argument("--output", default=None, help="Output JSON path.")
    args = parser.parse_args()

    token = load_env_value("AMSC_API_KEY")
    if not token:
        print(f"AMSC_API_KEY not found in environment or {ENV_FILE}", file=sys.stderr)
        return 1

    city_codes = ",".join([item.strip().upper() for item in args.city_codes.split(",") if item.strip()])
    if not city_codes:
        print("city-codes is empty", file=sys.stderr)
        return 1

    status, payload = request_json(city_codes, token)
    safe_name = city_codes.replace(",", "_")
    output = Path(args.output) if args.output else ROOT / "temp" / f"amsc_runway_snapshot_{safe_name}.json"
    save_payload(output, payload)

    print(f"GET {BASE_URL}/api/open/v1/runway-observations/snapshot?cityCodes={city_codes}")
    print(f"HTTP {status}")
    print(f"saved: {output}")
    if isinstance(payload, (dict, list)):
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        print(payload)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
