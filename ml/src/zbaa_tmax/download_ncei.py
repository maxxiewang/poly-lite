"""Download and normalize NOAA/NCEI Global Hourly (ISD) airport reports.

This is a fallback for airports whose IEM archive is too sparse for causal
24-hour sequence construction.  Annual NCEI CSV files are retained unchanged;
the derived CSV intentionally follows this project's legacy IEM-compatible
schema so the existing audit and training pipeline can consume it.
"""

from __future__ import annotations

import argparse
import csv
import http.client
import io
import json
import math
import re
import socket
import time
import urllib.error
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

from .config import load_config
from .data_utils import sha256_file


NCEI_HISTORY_URL = "https://www.ncei.noaa.gov/pub/data/noaa/isd-history.csv"
NCEI_ANNUAL_URL = (
    "https://www.ncei.noaa.gov/data/global-hourly/access/{year}/{station}.csv"
)
USER_AGENT = "airport-tmax-research/0.1 NCEI-ISD-fallback"
WEATHER_TOKEN_RE = re.compile(
    r"^(?:[-+]|VC)?(?:MI|PR|BC|DR|BL|SH|TS|FZ)?"
    r"(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY)+$"
)
CLOUD_RE = re.compile(r"^(FEW|SCT|BKN|OVC|VV)(\d{3}|///)(?:CB|TCU)?$")
RAW_REPORT_RE_TEMPLATE = (
    r"(?P<type>METAR|SPECI)\s+(?:(?:COR|AMD)\s+)?"
    r"(?P<station>{station})\s+.*?(?==|$)"
)
OUTPUT_FIELDS = [
    "source",
    "station",
    "observed_at_utc",
    "iem_report_type",
    "alti",
    "drct",
    "dwpf",
    "feel",
    "gust",
    "metar",
    "mslp",
    "relh",
    "sknt",
    "skyc1",
    "skyc2",
    "skyc3",
    "skyc4",
    "skyl1",
    "skyl2",
    "skyl3",
    "skyl4",
    "tmpf",
    "vsby",
    "wxcodes",
    "ncei_station",
    "ncei_report_type",
    "ncei_source_flag",
    "ncei_quality_control",
]


def fetch_bytes(
    url: str,
    *,
    timeout_seconds: int = 120,
    max_attempts: int = 5,
) -> bytes:
    """Fetch a file with retries for transient archive/network failures."""
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(1, max_attempts + 1):
        try:
            with urllib.request.urlopen(request, timeout=timeout_seconds) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code not in {429, 500, 502, 503, 504} or attempt == max_attempts:
                raise
            retry_after = error.headers.get("Retry-After")
            delay = float(retry_after) if retry_after else float(2**attempt)
        except (
            http.client.IncompleteRead,
            http.client.RemoteDisconnected,
            urllib.error.URLError,
            ConnectionResetError,
            TimeoutError,
            socket.timeout,
        ):
            if attempt == max_attempts:
                raise
            delay = float(2**attempt)
        print(
            f"NCEI request interrupted; retrying in {delay:.0f}s "
            f"(attempt {attempt + 1}/{max_attempts})",
            flush=True,
        )
        time.sleep(delay)
    raise RuntimeError("NCEI retry loop ended unexpectedly")


def write_bytes_atomic(path: Path, payload: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_bytes(payload)
    temporary.replace(path)


def resolve_isd_station(history_csv: bytes, icao: str) -> dict[str, str]:
    """Resolve an ICAO code to the most recently active NCEI ISD station."""
    rows = [
        row
        for row in csv.DictReader(io.StringIO(history_csv.decode("utf-8-sig")))
        if (row.get("ICAO") or "").upper() == icao.upper()
    ]
    if not rows:
        raise RuntimeError(f"NCEI ISD history has no station with ICAO {icao}")
    rows.sort(key=lambda row: (row.get("END", ""), row.get("BEGIN", "")), reverse=True)
    selected = rows[0]
    selected["ISD_STATION"] = f"{selected['USAF']}{selected['WBAN']}"
    return selected


def extract_raw_report(rem: str, station: str) -> tuple[str, str] | None:
    pattern = re.compile(
        RAW_REPORT_RE_TEMPLATE.format(station=re.escape(station)),
        re.IGNORECASE | re.DOTALL,
    )
    match = pattern.search(rem or "")
    if match is None:
        return None
    raw = re.sub(r"\s+", " ", match.group(0)).strip().rstrip("=")
    return match.group("type").upper(), raw


def parse_scaled(value: str | None, scale: float, missing: set[str]) -> float | None:
    token = (value or "").split(",", 1)[0]
    if not token or token.lstrip("+-") in missing:
        return None
    try:
        return float(token) / scale
    except ValueError:
        return None


def c_to_f(value: float | None) -> str:
    return "" if value is None else f"{value * 9.0 / 5.0 + 32.0:.3f}"


def relative_humidity(temp_c: float | None, dewpoint_c: float | None) -> str:
    if temp_c is None or dewpoint_c is None:
        return ""
    numerator = math.exp((17.625 * dewpoint_c) / (243.04 + dewpoint_c))
    denominator = math.exp((17.625 * temp_c) / (243.04 + temp_c))
    value = min(100.0, max(0.0, 100.0 * numerator / denominator))
    return f"{value:.3f}"


def parse_wind(value: str | None) -> tuple[str, str]:
    parts = (value or "").split(",")
    if len(parts) < 5:
        return "", ""
    direction = "" if parts[0] == "999" else str(float(parts[0]))
    speed_mps = None if parts[3] == "9999" else float(parts[3]) / 10.0
    speed_knots = "" if speed_mps is None else f"{speed_mps / 0.514444:.3f}"
    return direction, speed_knots


def parse_visibility(value: str | None) -> str:
    metres = parse_scaled(value, 1.0, {"999999"})
    return "" if metres is None else f"{metres / 1609.344:.3f}"


def raw_fields(raw: str) -> dict[str, str]:
    qnh = re.search(r"(?:^|\s)Q(\d{4})(?=\s|$)", raw)
    gust = re.search(
        r"(?:^|\s)(?:\d{3}|VRB)\d{2,3}G(\d{2,3})(MPS|KT)(?=\s|$)", raw
    )
    gust_knots = ""
    if gust:
        value = float(gust.group(1))
        gust_knots = f"{value / 0.514444:.3f}" if gust.group(2) == "MPS" else str(value)
    clouds = [match.groups() for token in raw.split() if (match := CLOUD_RE.match(token))]
    weather = [token for token in raw.split() if WEATHER_TOKEN_RE.match(token)]
    result = {
        "alti": "" if qnh is None else f"{float(qnh.group(1)) / 33.8638866667:.5f}",
        "gust": gust_knots,
        "wxcodes": " ".join(weather),
    }
    for index in range(4):
        if index < len(clouds):
            code, height = clouds[index]
            result[f"skyc{index + 1}"] = code
            result[f"skyl{index + 1}"] = "" if height == "///" else str(int(height) * 100)
        else:
            result[f"skyc{index + 1}"] = ""
            result[f"skyl{index + 1}"] = ""
    return result


def normalize_row(row: dict[str, str], station: str) -> dict[str, str] | None:
    extracted = extract_raw_report(row.get("REM", ""), station)
    if extracted is None:
        return None
    raw_type, raw = extracted
    observed = datetime.fromisoformat(row["DATE"]).replace(tzinfo=timezone.utc)
    temp_c = parse_scaled(row.get("TMP"), 10.0, {"9999"})
    dewpoint_c = parse_scaled(row.get("DEW"), 10.0, {"9999"})
    mslp = parse_scaled(row.get("SLP"), 10.0, {"99999"})
    direction, speed_knots = parse_wind(row.get("WND"))
    parsed_raw = raw_fields(raw)
    output = {field: "" for field in OUTPUT_FIELDS}
    output.update(
        {
            "source": "ncei_isd",
            "station": station,
            "observed_at_utc": observed.isoformat().replace("+00:00", "Z"),
            # Keep legacy values because downstream features already use them.
            "iem_report_type": (
                "iem_special"
                if raw_type == "SPECI" or row.get("REPORT_TYPE") == "FM-16"
                else "iem_routine"
            ),
            "drct": direction,
            "dwpf": c_to_f(dewpoint_c),
            "mslp": "" if mslp is None else f"{mslp:.1f}",
            "relh": relative_humidity(temp_c, dewpoint_c),
            "sknt": speed_knots,
            "tmpf": c_to_f(temp_c),
            "vsby": parse_visibility(row.get("VIS")),
            "metar": raw,
            "ncei_station": row.get("STATION", ""),
            "ncei_report_type": row.get("REPORT_TYPE", ""),
            "ncei_source_flag": row.get("SOURCE", ""),
            "ncei_quality_control": row.get("QUALITY_CONTROL", ""),
            **parsed_raw,
        }
    )
    return output


def iter_annual_rows(paths: Iterable[Path]) -> Iterable[dict[str, str]]:
    for path in paths:
        with path.open("r", encoding="utf-8-sig", newline="") as stream:
            yield from csv.DictReader(stream)


def write_normalized(path: Path, rows: list[dict[str, str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=OUTPUT_FIELDS)
        writer.writeheader()
        writer.writerows(rows)
    temporary.replace(path)


def build_audit(
    *,
    station: str,
    isd_metadata: dict[str, str],
    annual_paths: list[Path],
    normalized_path: Path,
    source_rows: int,
    skipped_without_raw: int,
    rows: list[dict[str, str]],
) -> dict[str, Any]:
    by_year = Counter(row["observed_at_utc"][:4] for row in rows)
    by_month = Counter(row["observed_at_utc"][:7] for row in rows)
    by_type = Counter(row["iem_report_type"] for row in rows)
    by_minute = Counter(int(row["observed_at_utc"][14:16]) for row in rows)
    return {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "source": "NOAA/NCEI Global Hourly (ISD)",
        "station": station,
        "isd_station": isd_metadata["ISD_STATION"],
        "station_metadata": {
            key: isd_metadata.get(key, "")
            for key in ("USAF", "WBAN", "STATION NAME", "ICAO", "LAT", "LON", "BEGIN", "END")
        },
        "annual_sources": [
            {
                "path": str(path),
                "bytes": path.stat().st_size,
                "sha256": sha256_file(path),
            }
            for path in annual_paths
        ],
        "normalized": {
            "path": str(normalized_path),
            "bytes": normalized_path.stat().st_size,
            "sha256": sha256_file(normalized_path),
            "source_rows": source_rows,
            "normalized_rows": len(rows),
            "skipped_without_raw_metar": skipped_without_raw,
            "first_timestamp_utc": rows[0]["observed_at_utc"] if rows else None,
            "last_timestamp_utc": rows[-1]["observed_at_utc"] if rows else None,
        },
        "coverage": {
            "years": dict(sorted(by_year.items())),
            "months": dict(sorted(by_month.items())),
            "report_types": dict(sorted(by_type.items())),
            "minute_distribution": {str(k): v for k, v in sorted(by_minute.items())},
        },
        "warnings": [
            "NCEI availability is not proof of complete airport transmission coverage.",
            "Long missing periods must be excluded from train/validation/test splits; do not interpolate them.",
            "The legacy iem_report_type column is retained only for downstream schema compatibility.",
        ],
    }


def render_audit_markdown(report: dict[str, Any]) -> str:
    normalized = report["normalized"]
    lines = [
        f"# {report['station']} NCEI ISD fallback audit",
        "",
        f"- ISD station: `{report['isd_station']}`",
        f"- UTC coverage: {normalized['first_timestamp_utc']} to {normalized['last_timestamp_utc']}",
        f"- Source rows: {normalized['source_rows']:,}",
        f"- Normalized raw METAR/SPECI rows: {normalized['normalized_rows']:,}",
        f"- Rows skipped without raw METAR/SPECI: {normalized['skipped_without_raw_metar']:,}",
        f"- SHA-256: `{normalized['sha256']}`",
        "",
        "## Rows by year",
        "",
        "| Year | Rows |",
        "|---|---:|",
    ]
    lines.extend(f"| {year} | {count:,} |" for year, count in report["coverage"]["years"].items())
    lines.extend(["", "## Warnings", ""])
    lines.extend(f"- {warning}" for warning in report["warnings"])
    lines.append("")
    return "\n".join(lines)


def activate_config(config_path: Path, normalized_path: Path, report_path: Path) -> None:
    payload = json.loads(config_path.read_text(encoding="utf-8"))
    project_root = config_path.resolve().parent.parent
    try:
        raw_value = str(normalized_path.resolve().relative_to(project_root))
        audit_value = str(report_path.resolve().relative_to(project_root))
    except ValueError as error:
        raise RuntimeError("Activated NCEI files must be inside the ml project") from error
    payload["data"]["source"] = "ncei_isd"
    payload["data"]["raw_csv"] = raw_value
    payload["data"]["raw_sha256"] = sha256_file(normalized_path)
    payload["data"]["audit_json"] = audit_value
    payload["data"]["audit_markdown"] = str(Path(audit_value).with_suffix(".md"))
    temporary = config_path.with_suffix(config_path.suffix + ".tmp")
    temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(config_path)


def parser() -> argparse.ArgumentParser:
    result = argparse.ArgumentParser(
        description="Download NOAA/NCEI ISD annual files and normalize raw METAR/SPECI."
    )
    result.add_argument("--config", required=True, type=Path)
    result.add_argument("--start-year", required=True, type=int)
    result.add_argument("--end-year", required=True, type=int)
    result.add_argument("--isd-station", help="11-digit USAF+WBAN; auto-resolved by ICAO when omitted")
    result.add_argument("--output", type=Path)
    result.add_argument("--force", action="store_true", help="redownload cached NCEI files")
    result.add_argument("--activate", action="store_true", help="point the station config at the normalized NCEI CSV")
    return result


def main() -> None:
    args = parser().parse_args()
    if args.end_year < args.start_year:
        raise SystemExit("--end-year must not be earlier than --start-year")
    config_path = args.config.resolve()
    config = load_config(config_path)
    project_root = config.root
    years_label = f"{args.start_year}_{args.end_year}"
    fallback_root = (
        project_root
        / "data"
        / "stations"
        / config.station.icao.lower()
        / "raw"
        / "metar"
        / f"ncei_isd_{years_label}"
    )
    history_path = fallback_root / "isd-history.csv"
    if args.force or not history_path.exists():
        print(f"Downloading NCEI station history -> {history_path}", flush=True)
        write_bytes_atomic(history_path, fetch_bytes(NCEI_HISTORY_URL))
    history = history_path.read_bytes()
    metadata = resolve_isd_station(history, config.station.icao)
    if args.isd_station:
        if not re.fullmatch(r"\d{11}", args.isd_station):
            raise SystemExit("--isd-station must be the 11-digit USAF+WBAN identifier")
        metadata["ISD_STATION"] = args.isd_station
    isd_station = metadata["ISD_STATION"]
    print(
        f"Resolved {config.station.icao} -> ISD {isd_station} "
        f"({metadata.get('STATION NAME', '')})",
        flush=True,
    )

    annual_paths: list[Path] = []
    for year in range(args.start_year, args.end_year + 1):
        path = fallback_root / "annual" / f"{isd_station}_{year}.csv"
        if args.force or not path.exists():
            url = NCEI_ANNUAL_URL.format(year=year, station=isd_station)
            print(f"Downloading {year}: {url}", flush=True)
            write_bytes_atomic(path, fetch_bytes(url))
        else:
            print(f"Using cached {year}: {path}", flush=True)
        annual_paths.append(path)

    source_rows = 0
    skipped_without_raw = 0
    unique: dict[tuple[str, str], dict[str, str]] = {}
    for source_row in iter_annual_rows(annual_paths):
        source_rows += 1
        normalized = normalize_row(source_row, config.station.icao)
        if normalized is None:
            skipped_without_raw += 1
            continue
        unique[(normalized["observed_at_utc"], normalized["metar"])] = normalized
    rows = sorted(unique.values(), key=lambda row: (row["observed_at_utc"], row["metar"]))
    if not rows:
        raise RuntimeError(f"NCEI returned no raw METAR/SPECI for {config.station.icao}")

    output = (
        args.output.resolve()
        if args.output
        else fallback_root / f"{config.station.icao}_METAR_SPECI_NCEI_{years_label}.csv"
    )
    write_normalized(output, rows)
    report_root = project_root / "artifacts" / "stations" / config.station.icao.lower() / "reports"
    report_json = report_root / f"{config.station.icao.lower()}_ncei_isd_{years_label}_download_audit.json"
    report_md = report_json.with_suffix(".md")
    report = build_audit(
        station=config.station.icao,
        isd_metadata=metadata,
        annual_paths=annual_paths,
        normalized_path=output,
        source_rows=source_rows,
        skipped_without_raw=skipped_without_raw,
        rows=rows,
    )
    report_json.parent.mkdir(parents=True, exist_ok=True)
    report_json.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    report_md.write_text(render_audit_markdown(report), encoding="utf-8")
    if args.activate:
        raw_audit_json = report_root / f"{config.station.icao.lower()}_ncei_isd_{years_label}_raw_audit.json"
        activate_config(config_path, output, raw_audit_json)
        print(f"Activated NCEI source in {config_path}", flush=True)
    print(f"Wrote {len(rows)} normalized reports -> {output}")
    print(f"Audit -> {report_json}")


if __name__ == "__main__":
    main()
