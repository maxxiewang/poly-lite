import requests
import json
from datetime import datetime

API_URL = "https://data-api.polymarket.com/trades"
PARAMS = {
    "limit": 100,
    "takerOnly": "true",
    "user": "0x5b6e9bce6d8a533017e7f16987c9854c5da955b9"
}

try:
    print("Fetching trades from Polymarket API...")
    response = requests.get(API_URL, params=PARAMS, timeout=20)
    print(f"Status Code: {response.status_code}")
    print(f"Content-Type: {response.headers.get('Content-Type')}")
    print(f"Content Length: {len(response.text)} bytes")
    print("\n--- Response Body (first 3000 chars) ---")
    print(response.text[:3000])

    # Save to file
    filename = f"trades_response_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
    with open(filename, "w", encoding="utf-8") as f:
        f.write(response.text)
    print(f"\nSaved to: {filename}")

except requests.exceptions.Timeout:
    print("Error: Request timed out.")
except requests.exceptions.ConnectionError as e:
    print(f"Error: Connection error - {e}")
except requests.exceptions.RequestException as e:
    print(f"Error: {e}")
