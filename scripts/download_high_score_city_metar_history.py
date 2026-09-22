#!/usr/bin/env python3
"""Archive complete historical METAR observations for the primary weather cities.

The default population is the 13 dashboard cities whose current qualitative
experience score is at least four.  This is a weather-observation archive, not
a Polymarket price backtest and not a trading signal.  It retains every source
row for the requested UTC date range, including routine reports and specials,
so later peak-timing research can make its exclusion and de-duplication rules
explicit instead of silently losing evidence.

Files are newline-delimited JSON compressed with gzip.  They preserve the raw
METAR text alongside a parsed Celsius temperature and a source manifest.  A
calendar day is intentionally not filtered to 10:00--18:00 here: determining
whether a report in that window was a daily high requires observations from the
whole local day.

IEM's worldwide ASOS/METAR archive is public and documents this request API:
https://mesonet.agron.iastate.edu/request/download.phtml?network=ASOS
"""

from __future__ import annotations

import argparse
import csv
import gzip
import io
import json
import re
import sys
import time
from dataclasses import asdict, dataclass
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Iterable
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


IEM_ASOS_URL = "https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py"
SOURCE_NAME = "Iowa Environmental Mesonet ASOS/METAR archive"
DEFAULT_OUTPUT_DIR = Path("output/weather/metar-history")


@dataclass(frozen=True)
class CitySpec:
    """The initial score>=4 universe copied from the dashboard on 2026-09-22.

    `cities.ts` remains the product source of truth for the qualitative score.
    Keep this deliberately small archival catalogue explicit and review it when
    the score configuration changes; do not scrape TypeScript source at runtime.
    """

    city_id: int
    slug: str
    name: str
    airport_code: str
    timezone: str
    # Schedule copied from next/app/weather/cities.ts.  It describes expected
    # UTC minutes in each hour, not a guarantee that a source report exists.
    expected_report_minutes_utc: tuple[int, ...]


PRIMARY_CITIES: tuple[CitySpec, ...] = (
    CitySpec(3, "tokyo", "Tokyo", "RJTT", "Asia/Tokyo", (0, 30)),
    CitySpec(16, "istanbul", "Istanbul", "LTFM", "Europe/Istanbul", (20, 50)),
    CitySpec(17, "tel_aviv", "Tel Aviv", "LLBG", "Asia/Jerusalem", (20, 50)),
    CitySpec(22, "madrid", "Madrid", "LEMD", "Europe/Madrid", (0, 30)),
    CitySpec(24, "buenos_aires", "Buenos Aires", "SAEZ", "America/Argentina/Buenos_Aires", (0,)),
    CitySpec(25, "sao_paulo", "Sao Paulo", "SBGR", "America/Sao_Paulo", (0,)),
    CitySpec(26, "toronto", "Toronto", "CYYZ", "America/Toronto", (0,)),
    CitySpec(30, "chicago", "Chicago", "KORD", "America/Chicago", (51,)),
    CitySpec(33, "houston", "Houston", "KHOU", "America/Chicago", (53,)),
    CitySpec(47, "panama_city", "Panama City", "MPMG", "America/Panama", (0,)),
    CitySpec(49, "qingdao", "Qingdao", "ZSQD", "Asia/Shanghai", (0,)),
    CitySpec(50, "manila", "Manila", "RPLL", "Asia/Manila", (0,)),
    CitySpec(51, "karachi", "Karachi", "OPKC", "Asia/Karachi", (0,)),
)
CITY_BY_ID = {city.city_id: city for city in PRIMARY_CITIES}

RAW_TEMPERATURE_RE = re.compile(r"\s(?P<temp>M?\d{2})/(?:M?\d{2}|//)\s")
RAW_STATION_RE = re.compile(r"^(?:(?:METAR|SPECI)\s+)?(?:COR\s+)?(?P<station>[A-Z0-9]{4})\b", re.IGNORECASE)


def subtract_calendar_years(value: date, years: int) -> date:
    """Return the same calendar date earlier, safely handling leap day."""
    try:
        return value.replace(year=value.year - years)
    except ValueError:
        # Feb 29 has no counterpart in non-leap years.
        return value.replace(year=value.year - years, day=28)


def source_url(city: CitySpec, start_date: date, end_date: date) -> str:
    """Build the documented IEM CSV request; end_date is exclusive."""
    query = {
        "station": city.airport_code,
        "network": "ASOS",
        "data": "all",
        "year1": start_date.year,
        "month1": start_date.month,
        "day1": start_date.day,
        "year2": end_date.year,
        "month2": end_date.month,
        "day2": end_date.day,
        "tz": "Etc/UTC",
        "format": "onlycomma",
        "latlon": "no",
        "elev": "no",
        "missing": "M",
        "trace": "T",
        "direct": "no",
        # Keep both ordinary hourly reports and specials.  Peak timing must not
        # discard a special report merely because it is not routine.
        "report_type": ["3", "4"],
    }
    return f"{IEM_ASOS_URL}?{urlencode(query, doseq=True)}"


def nullable_float(value: str | None) -> float | None:
    if value is None or not value.strip() or value.strip().upper() == "M":
        return None
    try:
        return float(value)
    except ValueError:
        return None


def raw_temperature_c(raw_text: str) -> int | None:
    """Extract METAR's reported whole-degree Celsius air temperature."""
    match = RAW_TEMPERATURE_RE.search(raw_text)
    if not match:
        return None
    token = match.group("temp")
    try:
        return -int(token[1:]) if token.startswith("M") else int(token)
    except ValueError:
        return None


def raw_station_code(raw_text: str) -> str | None:
    match = RAW_STATION_RE.match(raw_text.strip())
    return match.group("station").upper() if match else None


def parse_iem_rows(payload: str, city: CitySpec) -> list[dict[str, Any]]:
    """Convert one IEM CSV response without deduplicating source observations."""
    reader = csv.DictReader(io.StringIO(payload))
    expected = {"station", "valid", "tmpf", "metar"}
    if reader.fieldnames is None or not expected.issubset(reader.fieldnames):
        raise ValueError("IEM response did not contain the expected CSV columns")

    records: list[dict[str, Any]] = []
    for source_row_number, row in enumerate(reader, start=2):
        raw_text = (row.get("metar") or "").strip()
        source_station = (row.get("station") or "").strip().upper()
        # IEM encodes some US sites with the three-letter station ID in its
        # CSV column (for example ORD) while the raw METAR retains KORD.  The
        # latter is the unambiguous ICAO identity used by this repository.
        if source_station != city.airport_code and raw_station_code(raw_text) != city.airport_code:
            continue
        valid = (row.get("valid") or "").strip()
        try:
            observed_at = datetime.strptime(valid, "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        raw_temp = raw_temperature_c(raw_text)
        tmpf = nullable_float(row.get("tmpf"))
        fallback_temp = round((tmpf - 32) * 5 / 9, 3) if tmpf is not None else None
        records.append({
            "station": city.airport_code,
            "observed_at_utc": observed_at.isoformat().replace("+00:00", "Z"),
            "temp_c": raw_temp if raw_temp is not None else fallback_temp,
            "temp_source": "raw_metar" if raw_temp is not None else "iem_tmpf" if fallback_temp is not None else None,
            "raw_text": raw_text,
            "source_row_number": source_row_number,
        })
    return records


def fetch_iem_csv(url: str, timeout_seconds: float, retries: int) -> str:
    request = Request(url, headers={"User-Agent": "poly-lite-metar-archive/1.0 (research; contact repository owner)"})
    retryable_statuses = {429, 500, 502, 503, 504}
    last_error: Exception | None = None
    for attempt in range(retries + 1):
        try:
            with urlopen(request, timeout=timeout_seconds) as response:  # noqa: S310 - fixed public HTTPS endpoint above
                content_type = response.headers.get_content_type()
                if response.status != 200:
                    raise RuntimeError(f"IEM returned HTTP {response.status}")
                payload = response.read().decode("utf-8-sig")
            if content_type not in {"text/csv", "text/plain", "application/octet-stream"}:
                raise RuntimeError(f"IEM returned unexpected content type {content_type!r}")
            return payload
        except HTTPError as error:
            last_error = error
            if error.code not in retryable_statuses or attempt == retries:
                raise
        except (URLError, TimeoutError) as error:
            last_error = error
            if attempt == retries:
                raise
        time.sleep(2 ** attempt)
    raise RuntimeError(f"IEM request failed after retries: {last_error}")


def write_jsonl_gzip(path: Path, records: Iterable[dict[str, Any]]) -> int:
    count = 0
    with gzip.open(path, "wt", encoding="utf-8", newline="\n") as handle:
        for record in records:
            handle.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")
            count += 1
    return count


def parse_city_ids(raw_city_ids: list[int] | None) -> tuple[CitySpec, ...]:
    if not raw_city_ids:
        return PRIMARY_CITIES
    unknown = sorted(set(raw_city_ids).difference(CITY_BY_ID))
    if unknown:
        raise ValueError(f"city IDs are not in the initial score>=4 catalogue: {unknown}")
    return tuple(CITY_BY_ID[city_id] for city_id in raw_city_ids)


def archive_city(city: CitySpec, start_date: date, end_date: date, output_dir: Path, timeout_seconds: float, retries: int, overwrite: bool, dry_run: bool) -> dict[str, Any]:
    archive_path = output_dir / f"{city.slug}.metar.jsonl.gz"
    manifest_path = output_dir / f"{city.slug}.metar.manifest.json"
    request_url = source_url(city, start_date, end_date)
    if archive_path.exists() and not overwrite:
        raise FileExistsError(f"refusing to overwrite {archive_path}; pass --overwrite after reviewing it")
    if manifest_path.exists() and not overwrite:
        raise FileExistsError(f"refusing to overwrite {manifest_path}; pass --overwrite after reviewing it")

    common = {
        "city": asdict(city),
        "requested_utc_date_range": {"start_inclusive": start_date.isoformat(), "end_exclusive": end_date.isoformat()},
        "source": {"name": SOURCE_NAME, "url": request_url, "timezone": "Etc/UTC", "report_types": ["routine", "special"]},
        "archive_format": "gzip JSON Lines; every source row is retained without deduplication",
    }
    if dry_run:
        return {**common, "dry_run": True, "archive_output": str(archive_path), "manifest_output": str(manifest_path)}

    payload = fetch_iem_csv(request_url, timeout_seconds, retries)
    records = parse_iem_rows(payload, city)
    if not records:
        raise RuntimeError(f"IEM returned no usable METAR records for {city.airport_code}; no files written")

    output_dir.mkdir(parents=True, exist_ok=True)
    temporary_archive = archive_path.with_suffix(archive_path.suffix + ".part")
    temporary_manifest = manifest_path.with_suffix(manifest_path.suffix + ".part")
    try:
        record_count = write_jsonl_gzip(temporary_archive, records)
        manifest = {
            **common,
            "generated_at_utc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "records_written": record_count,
            "first_observed_at_utc": records[0]["observed_at_utc"],
            "last_observed_at_utc": records[-1]["observed_at_utc"],
            "temperature_note": "temp_c uses the raw METAR temperature group when available; otherwise it is converted from IEM tmpf.",
            "archive_output": str(archive_path.resolve()),
        }
        temporary_manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        temporary_archive.replace(archive_path)
        temporary_manifest.replace(manifest_path)
    except BaseException:
        temporary_archive.unlink(missing_ok=True)
        temporary_manifest.unlink(missing_ok=True)
        raise
    return {**manifest, "manifest_output": str(manifest_path.resolve())}


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--city-id", type=int, action="append", help="Repeat to archive selected city IDs; default is all 13 initial score>=4 cities.")
    parser.add_argument("--years", type=int, default=3, help="Complete calendar years to request when --start-date is omitted (default: 3).")
    parser.add_argument("--start-date", type=date.fromisoformat, help="UTC date inclusive; overrides --years.")
    parser.add_argument("--end-date", type=date.fromisoformat, default=date.today(), help="UTC date exclusive; default excludes the current incomplete UTC day.")
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--timeout-seconds", type=float, default=90.0)
    parser.add_argument("--retries", type=int, default=3, help="Retries for transient 429/5xx/network failures (default: 3).")
    parser.add_argument("--request-delay", type=float, default=1.0, help="Delay between city requests (default: 1 second).")
    parser.add_argument("--overwrite", action="store_true", help="Replace an existing city's archive and manifest atomically.")
    parser.add_argument("--dry-run", action="store_true", help="Print source URLs and planned paths without requesting or writing data.")
    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    if args.years < 1:
        parser.error("--years must be positive")
    if args.timeout_seconds <= 0 or args.request_delay < 0 or args.retries < 0:
        parser.error("--timeout-seconds must be positive; --request-delay and --retries cannot be negative")
    start_date = args.start_date or subtract_calendar_years(args.end_date, args.years)
    if start_date >= args.end_date:
        parser.error("start date must precede end date")
    try:
        cities = parse_city_ids(args.city_id)
    except ValueError as error:
        parser.error(str(error))

    results: list[dict[str, Any]] = []
    for index, city in enumerate(cities, start=1):
        print(f"[{index}/{len(cities)}] {city.name} ({city.airport_code})", file=sys.stderr, flush=True)
        try:
            results.append(archive_city(city, start_date, args.end_date, args.output_dir, args.timeout_seconds, args.retries, args.overwrite, args.dry_run))
        except Exception as error:
            print(f"{city.name}: {error}", file=sys.stderr)
            return 1
        if index < len(cities) and not args.dry_run:
            time.sleep(args.request_delay)
    print(json.dumps({"cities": results, "requested_city_count": len(cities)}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
