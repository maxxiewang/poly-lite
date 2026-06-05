#!/usr/bin/env python3
import argparse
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

AIRPORT_TO_CITY_CODE = {
    "ZBAA": "BJ",
    "ZSPD": "SH",
    "ZHHH": "WH",
    "ZUUU": "CD",
    "ZGGG": "GZ",
    "ZUCK": "CQ",
    "ZSQD": "QD",
}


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


def normalize_city_code(value: str) -> str:
    code = value.strip().upper()
    return AIRPORT_TO_CITY_CODE.get(code, code)


def request_json(path: str, token: str) -> tuple[int, object]:
    req = urllib.request.Request(
        f"{BASE_URL}{path}",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
            "User-Agent": "poly-lite-amsc-probe/1.0",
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
            payload: object = json.loads(body)
        except json.JSONDecodeError:
            payload = body
        return exc.code, payload


def print_response(title: str, status: int, payload: object) -> None:
    print(f"\n===== {title} =====")
    print(f"HTTP {status}")
    if isinstance(payload, (dict, list)):
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        print(payload)


def save_payload(path: Path, payload: object) -> None:
    if isinstance(payload, (dict, list)):
        path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    else:
        path.write_text(str(payload) + "\n", encoding="utf-8")
    print(f"\nsaved: {path}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Probe PeakMet/AMSC open API without printing the token.")
    parser.add_argument("city", nargs="?", default="ZUCK", help="Airport code like ZUCK or cityCode like CQ. Default: ZUCK")
    parser.add_argument(
        "--endpoint",
        choices=["both", "runway", "hourly"],
        default="runway",
        help="Which endpoint to request. Default: runway",
    )
    parser.add_argument("--output", default=None, help="Output file path. Default: temp/amsc_<endpoint>_<city>_latest.json")
    args = parser.parse_args()

    token = load_env_value("AMSC_API_KEY")
    if not token:
        print(f"AMSC_API_KEY not found in environment or {ENV_FILE}", file=sys.stderr)
        return 1

    city_code = normalize_city_code(args.city)
    print(f"city={args.city.upper()} normalizedCityCode={city_code}")

    if args.endpoint in ("both", "runway"):
        status, payload = request_json(f"/api/open/v1/runway-observations/{city_code}/latest", token)
        print_response("runway-observations latest", status, payload)
        output = Path(args.output) if args.output and args.endpoint == "runway" else ROOT / "temp" / f"amsc_runway_{city_code}_latest.json"
        save_payload(output, payload)

    if args.endpoint in ("both", "hourly"):
        status, payload = request_json(f"/api/open/v1/hourly-weather/{city_code}/latest", token)
        print_response("hourly-weather latest", status, payload)
        output = Path(args.output) if args.output and args.endpoint == "hourly" else ROOT / "temp" / f"amsc_hourly_{city_code}_latest.json"
        save_payload(output, payload)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
