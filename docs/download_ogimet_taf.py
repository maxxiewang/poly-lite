#!/usr/bin/env python3
"""Download monthly historical TAF reports from OGIMET and export CSV files."""

from __future__ import annotations

import argparse
import csv
import html
import json
import re
import time
import urllib.parse
import urllib.request
from collections import Counter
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


def download_month(
    station: str, month: str, retries: int, retry_backoff: float
) -> bytes:
    last_error: Exception | None = None
    for attempt in range(1, retries + 1):
        request = urllib.request.Request(
            build_url(station, month),
            headers={
                "User-Agent": "Mozilla/5.0 historical-TAF-research",
                "Referer": "https://www.ogimet.com/metars.phtml.en",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=90) as response:
                if response.status != 200:
                    raise RuntimeError(f"HTTP {response.status}")
                source = response.read()
            if not source.rstrip().endswith(b"</html>"):
                raise RuntimeError("incomplete HTML response")
            return source
        except Exception as error:
            last_error = error
            if attempt == retries:
                break
            delay = retry_backoff * attempt
            print(
                f"{month}: attempt {attempt}/{retries} failed: {error}; "
                f"retrying in {delay:.0f}s",
                flush=True,
            )
            time.sleep(delay)
    raise RuntimeError(f"{month}: download failed after {retries} attempts: {last_error}")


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
    temporary = path.with_suffix(path.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=CSV_FIELDS)
        writer.writeheader()
        writer.writerows(records)
    temporary.replace(path)


def write_bytes(path: Path, source: bytes) -> None:
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_bytes(source)
    temporary.replace(path)


def write_audit(
    path: Path,
    station: str,
    months: list[str],
    records: list[dict[str, str]],
    downloaded: list[str],
    cached: list[str],
) -> None:
    issued = [row["issued_utc"] for row in records]
    raw_counts = Counter(row["taf_raw"] for row in records)
    month_counts = Counter(row["month"] for row in records)
    status_counts = Counter(row["taf_status"] for row in records)
    audit = {
        "station": station,
        "requested_start_month": months[0],
        "requested_end_month": months[-1],
        "requested_months": len(months),
        "months_with_records": len(month_counts),
        "missing_months": [month for month in months if month_counts[month] == 0],
        "record_count": len(records),
        "first_issued_utc": min(issued) if issued else None,
        "last_issued_utc": max(issued) if issued else None,
        "status_counts": dict(sorted(status_counts.items())),
        "month_counts": {month: month_counts[month] for month in months},
        "exact_duplicate_rows": sum(count - 1 for count in raw_counts.values() if count > 1),
        "downloaded_months_this_run": downloaded,
        "cached_months_this_run": cached,
        "generated_utc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "source": "OGIMET",
        "source_url_template": OGIMET_URL,
        "notes": [
            "Raw HTML is retained and is the source of truth.",
            "issued_utc is the timestamp displayed by OGIMET for each FT row.",
            "This audit does not yet establish point-in-time availability for leakage control.",
        ],
    }
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(audit, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    temporary.replace(path)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--station", default="ZBAA")
    parser.add_argument("--start", default="2016-07", help="YYYY-MM")
    parser.add_argument("--months", type=int, default=10)
    parser.add_argument("--interval", type=float, default=10.0, help="seconds")
    parser.add_argument("--output-dir", type=Path, default=Path("ogimet_taf"))
    parser.add_argument("--retries", type=int, default=5)
    parser.add_argument("--retry-backoff", type=float, default=15.0, help="seconds")
    parser.add_argument(
        "--force", action="store_true", help="redownload months already in raw_html"
    )
    args = parser.parse_args()

    if args.months < 1:
        parser.error("--months must be at least 1")
    if args.interval < 0:
        parser.error("--interval cannot be negative")
    if args.retries < 1:
        parser.error("--retries must be at least 1")
    if args.retry_backoff < 0:
        parser.error("--retry-backoff cannot be negative")

    station = args.station.upper()
    months = month_sequence(args.start, args.months)
    output_dir = args.output_dir.resolve()
    raw_dir = output_dir / "raw_html"
    raw_dir.mkdir(parents=True, exist_ok=True)

    all_records: list[dict[str, str]] = []
    downloaded: list[str] = []
    cached: list[str] = []
    for index, month in enumerate(months):
        raw_path = raw_dir / f"ogimet_{station}_TAF_{month}.html"
        if raw_path.exists() and not args.force:
            source = raw_path.read_bytes()
            cached.append(month)
            origin = "cached"
        else:
            source = download_month(
                station, month, args.retries, args.retry_backoff
            )
            write_bytes(raw_path, source)
            downloaded.append(month)
            origin = "downloaded"
        records = parse_records(source, station, month)
        write_csv(output_dir / f"{station}_TAF_{month}.csv", records)
        all_records.extend(records)
        print(
            f"{month}: {origin}, {len(records)} records, {len(source)} bytes",
            flush=True,
        )
        if downloaded and downloaded[-1] == month and index < len(months) - 1:
            time.sleep(args.interval)

    all_records.sort(key=lambda row: row["issued_utc"])
    end_month = months[-1]
    combined = output_dir / f"{station}_TAF_{args.start}_to_{end_month}.csv"
    write_csv(combined, all_records)
    audit = output_dir / f"{station}_TAF_{args.start}_to_{end_month}_audit.json"
    write_audit(audit, station, months, all_records, downloaded, cached)
    print(f"Done: {len(all_records)} records -> {combined}")
    print(f"Audit -> {audit}")


if __name__ == "__main__":
    main()
