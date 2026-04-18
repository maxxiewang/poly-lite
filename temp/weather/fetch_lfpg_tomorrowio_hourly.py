from __future__ import annotations

import json
import os
from datetime import datetime
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen


LAT = 49.0097
LON = 2.5479
LOCATION = f"{LAT},{LON}"
ROOT = Path(__file__).resolve().parents[2]
NEXT_DIR = ROOT / "next"
OUT_DIR = ROOT / "temp" / "weather"


def load_api_key() -> str:
    api_key = os.environ.get("TOMORROW_IO_API_KEY", "").strip()
    if api_key:
        return api_key

    env_path = NEXT_DIR / ".env.local"
    if not env_path.exists():
        return ""

    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        if key.strip() == "TOMORROW_IO_API_KEY":
            return value.strip().strip('"').strip("'")
    return ""


def main() -> None:
    api_key = load_api_key()
    if not api_key:
        raise SystemExit("Missing TOMORROW_IO_API_KEY in environment or next/.env.local")

    params = urlencode(
        {
            "location": LOCATION,
            "units": "metric",
            "apikey": api_key,
        }
    )
    url = f"https://api.tomorrow.io/v4/weather/forecast?{params}"
    request = Request(url, headers={"Accept": "application/json"})

    with urlopen(request, timeout=30) as response:
        payload = json.loads(response.read().decode("utf-8"))

    OUT_DIR.mkdir(parents=True, exist_ok=True)

    stamp = datetime.utcnow().strftime("%Y-%m-%dT%H-%M-%SZ")
    output_path = OUT_DIR / f"lfpg_tomorrowio_forecast_{stamp}.json"
    latest_path = OUT_DIR / "lfpg_tomorrowio_forecast_latest.json"
    text = json.dumps(payload, ensure_ascii=False, indent=2)

    output_path.write_text(text, encoding="utf-8")
    latest_path.write_text(text, encoding="utf-8")

    print(str(output_path))
    print(str(latest_path))


if __name__ == "__main__":
    main()
