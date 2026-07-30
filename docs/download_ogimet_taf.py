#!/usr/bin/env python3
"""Download monthly historical TAF reports from OGIMET and export CSV files."""

from __future__ import annotations

import argparse
import csv
import html
import re
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path


OGIMET_URL = "https://www.ogimet.com/display_metars2.php"
ROW_RE = re.compile(
    r"<tr[^>]*>\s*<td>FT</td>\s*"
    r"<td>(\d{2}/\d{2}/\d{4}\s+\d{2}:\d{2})-></td>\s*"
    r"<td>.*?<pre>(.*?)</pre>.*?</td>\s*</tr>",
    re.DOTALL | re.IGNORECASE,
)
CSV_FIELDS = [
    "station",
    "issued_utc",
    "month",
    "taf_status",
    "taf_raw",
    "source",
]


def next_month(value: str) -> str:
    year, month = map(int, value.split("-"))
    if month == 12:
        return f"{year + 1:04d}-01"
    return f"{year:04d}-{month + 1:02d}"


def month_sequence(start: str, count: int) -> list[str]:
    datetime.strptime(start, "%Y-%m")
    result = [start]
    for _ in range(count - 1):
        result.append(next_month(result[-1]))
    return result


def build_url(station: str, month: str) -> str:
    year, month_number = month.split("-")
    end_year, end_month = next_month(month).split("-")
    query = urllib.parse.urlencode(
        {
            "lang": "en",
            "lugar": station,
            "tipo": "FT",
            "ord": "DIR",
            "nil": "SI",
            "fmt": "html",
            "ano": year,
            "mes": month_number,
            "day": "01",
            "hora": "00",
            "anof": end_year,
            "mesf": end_month,
            "dayf": "01",
            "horaf": "00",
            "minf": "00",
            "send": "send",
        }
    )
    return f"{OGIMET_URL}?{query}"


def download_month(station: str, month: str) -> bytes:
    request = urllib.request.Request(
        build_url(station, month),
        headers={
            "User-Agent": "Mozilla/5.0 historical-TAF-research",
            "Referer": "https://www.ogimet.com/metars.phtml.en",
        },
    )
    with urllib.request.urlopen(request, timeout=90) as response:
        if response.status != 200:
            raise RuntimeError(f"{month}: HTTP {response.status}")
        return response.read()


def taf_status(raw: str) -> str:
    if raw.startswith("TAF AMD "):
        return "AMD"
    if raw.startswith("TAF COR "):
        return "COR"
    if re.search(r"\bNIL\b", raw):
        return "NIL"
    return "ROUTINE"


def parse_records(source: bytes, station: str, month: str) -> list[dict[str, str]]:
    text = source.decode("utf-8")
    if "<h1>ERROR" in text:
        error = re.search(r"<h1>(.*?)</h1>", text, re.DOTALL | re.IGNORECASE)
        message = html.unescape(re.sub(r"<[^>]+>", "", error.group(1)))
        raise RuntimeError(f"{month}: OGIMET error: {message}")

    records: list[dict[str, str]] = []
    for issued, raw_html in ROW_RE.findall(text):
        issued_dt = datetime.strptime(issued, "%d/%m/%Y %H:%M").replace(
            tzinfo=timezone.utc
        )
        raw = html.unescape(raw_html).replace("\r\n", "\n").strip()
        records.append(
            {
                "station": station,
                "issued_utc": issued_dt.isoformat().replace("+00:00", "Z"),
                "month": month,
                "taf_status": taf_status(raw),
                "taf_raw": raw,
                "source": "OGIMET",
            }
        )
    if not records:
        raise RuntimeError(f"{month}: no FT TAF records found")
    return records


def write_csv(path: Path, records: list[dict[str, str]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=CSV_FIELDS)
        writer.writeheader()
        writer.writerows(records)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--station", default="ZBAA")
    parser.add_argument("--start", default="2016-07", help="YYYY-MM")
    parser.add_argument("--months", type=int, default=10)
    parser.add_argument("--interval", type=float, default=30.0, help="seconds")
    parser.add_argument("--output-dir", type=Path, default=Path("ogimet_taf"))
    args = parser.parse_args()

    if args.months < 1:
        parser.error("--months must be at least 1")
    if args.interval < 0:
        parser.error("--interval cannot be negative")

    station = args.station.upper()
    months = month_sequence(args.start, args.months)
    output_dir = args.output_dir.resolve()
    raw_dir = output_dir / "raw_html"
    raw_dir.mkdir(parents=True, exist_ok=True)

    all_records: list[dict[str, str]] = []
    for index, month in enumerate(months):
        source = download_month(station, month)
        raw_path = raw_dir / f"ogimet_{station}_TAF_{month}.html"
        raw_path.write_bytes(source)
        records = parse_records(source, station, month)
        write_csv(output_dir / f"{station}_TAF_{month}.csv", records)
        all_records.extend(records)
        print(f"{month}: HTTP 200, {len(records)} records, {len(source)} bytes")
        if index < len(months) - 1:
            time.sleep(args.interval)

    all_records.sort(key=lambda row: row["issued_utc"])
    end_month = months[-1]
    combined = output_dir / f"{station}_TAF_{args.start}_to_{end_month}.csv"
    write_csv(combined, all_records)
    print(f"Done: {len(all_records)} records -> {combined}")


if __name__ == "__main__":
    main()
