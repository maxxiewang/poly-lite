"""Create a station workspace and download its METAR/SPECI and TAF data."""

from __future__ import annotations

import argparse
import json
from copy import deepcopy
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from .audit import write_audit
from .config import load_config
from .data_utils import sha256_file
from .download_iem import download as download_iem
from .download_ogimet import download_taf_range


@dataclass(frozen=True)
class StationPreset:
    name: str
    network: str
    timezone: str
    latitude: float
    longitude: float
    scheduled_report_minutes: tuple[int, ...]


STATION_PRESETS = {
    "ZBAA": StationPreset(
        "Beijing Capital International Airport",
        "CN__ASOS",
        "Asia/Shanghai",
        40.08,
        116.60,
        (0, 30),
    ),
    "ZSPD": StationPreset(
        "Shanghai Pudong International Airport",
        "CN__ASOS",
        "Asia/Shanghai",
        31.1443,
        121.8083,
        (0, 30),
    ),
    "ZSJN": StationPreset(
        "Jinan Yaoqiang International Airport",
        "CN__ASOS",
        "Asia/Shanghai",
        36.856,
        117.206,
        (0,),
    ),
    "ZHCC": StationPreset(
        "Zhengzhou Xinzheng International Airport",
        "CN__ASOS",
        "Asia/Shanghai",
        34.52,
        113.834,
        (0,),
    ),
    "SBGR": StationPreset(
        "Sao Paulo-Guarulhos International Airport",
        "BR__ASOS",
        "America/Sao_Paulo",
        -23.4321,
        -46.4695,
        (0,),
    ),
    "LEMD": StationPreset(
        "Adolfo Suarez Madrid-Barajas Airport",
        "ES__ASOS",
        "Europe/Madrid",
        40.46667,
        -3.55556,
        (0, 30),
    ),
    "RKSI": StationPreset(
        "Incheon International Airport",
        "KR__ASOS",
        "Asia/Seoul",
        37.4667,
        126.45,
        (0, 30),
    ),
    "RKPK": StationPreset(
        "Gimhae International Airport",
        "KR__ASOS",
        "Asia/Seoul",
        35.1795,
        128.9382,
        (0,),
    ),
    "ZSQD": StationPreset(
        "Qingdao Airport",
        "CN__ASOS",
        "Asia/Shanghai",
        36.0667,
        120.3333,
        (0,),
    ),
    "ZGGG": StationPreset(
        "Guangzhou Baiyun International Airport",
        "CN__ASOS",
        "Asia/Shanghai",
        23.3964,
        113.3008,
        (0,),
    ),
    "ZHHH": StationPreset(
        "Wuhan Tianhe International Airport",
        "CN__ASOS",
        "Asia/Shanghai",
        30.62,
        114.13,
        (0,),
    ),
    "ZUUU": StationPreset(
        "Chengdu Shuangliu International Airport",
        "CN__ASOS",
        "Asia/Chongqing",
        30.6667,
        104.0167,
        (0,),
    ),
    "ZUCK": StationPreset(
        "Chongqing Jiangbei International Airport",
        "CN__ASOS",
        "Asia/Chongqing",
        29.52,
        106.48,
        (0,),
    ),
    "ZGSZ": StationPreset(
        "Shenzhen Bao'an International Airport",
        "CN__ASOS",
        "Asia/Shanghai",
        22.55,
        114.1,
        (0,),
    ),
    "RPLL": StationPreset(
        "Ninoy Aquino International Airport",
        "PH__ASOS",
        "Asia/Manila",
        14.5069,
        121.0042,
        (0,),
    ),
    "UUWW": StationPreset(
        "Moscow Vnukovo International Airport",
        "RU__ASOS",
        "Europe/Moscow",
        55.5915,
        37.2615,
        (0, 30),
    ),
    "LLBG": StationPreset(
        "Ben Gurion International Airport",
        "IL__ASOS",
        "Asia/Jerusalem",
        32.0114,
        34.8867,
        (20, 50),
    ),
    "FACT": StationPreset(
        "Cape Town International Airport",
        "ZA__ASOS",
        "Africa/Johannesburg",
        -33.9667,
        18.6,
        (0,),
    ),
    "SAEZ": StationPreset(
        "Ministro Pistarini International Airport",
        "AR__ASOS",
        "America/Argentina/Buenos_Aires",
        -34.8222,
        -58.5358,
        (0,),
    ),
    "MMMX": StationPreset(
        "Mexico City International Airport",
        "MX__ASOS",
        "America/Mexico_City",
        19.4363,
        -99.0721,
        (45,),
    ),
}


def station_metadata(args: argparse.Namespace) -> StationPreset:
    preset = STATION_PRESETS.get(args.station)
    values = {
        "name": args.name or (preset.name if preset else None),
        "network": args.network or (preset.network if preset else None),
        "timezone": args.timezone or (preset.timezone if preset else None),
        "latitude": (
            args.latitude
            if args.latitude is not None
            else (preset.latitude if preset else None)
        ),
        "longitude": (
            args.longitude
            if args.longitude is not None
            else (preset.longitude if preset else None)
        ),
        "scheduled_report_minutes": (
            tuple(args.scheduled_minutes)
            if args.scheduled_minutes is not None
            else (preset.scheduled_report_minutes if preset else None)
        ),
    }
    missing = [key for key, value in values.items() if value is None]
    if missing:
        raise SystemExit(
            f"Unknown station {args.station}; provide: " + ", ".join(missing)
        )
    return StationPreset(**values)


def station_paths(station: str, start_year: int, end_year: int) -> dict[str, str]:
    lower = station.lower()
    data_root = f"data/stations/{lower}"
    artifact_root = f"artifacts/stations/{lower}"
    years = f"{start_year}_{end_year}"
    taf_range = f"{start_year}-01_to_{end_year}-12"
    return {
        "raw_csv": (
            f"{data_root}/raw/metar/"
            f"{station}_METAR_SPECI_{years}.csv"
        ),
        "audit_json": f"{artifact_root}/reports/{lower}_raw_audit.json",
        "audit_markdown": f"{artifact_root}/reports/{lower}_raw_audit.md",
        "processed_csv": (
            f"{data_root}/processed/{lower}_hourly_training_{years}.csv"
        ),
        "processed_manifest": (
            f"{artifact_root}/reports/{lower}_hourly_training_manifest.json"
        ),
        "processed_report_markdown": (
            f"{artifact_root}/reports/{lower}_hourly_training_report.md"
        ),
        "taf_directory": (
            f"{data_root}/raw/taf/ogimet_{years}"
        ),
        "taf_raw_csv": (
            f"{data_root}/raw/taf/ogimet_{years}/"
            f"{station}_TAF_{taf_range}.csv"
        ),
        "taf_daily_12h_csv": (
            f"{data_root}/processed/{lower}_taf_12h_daily_{years}.csv"
        ),
        "taf_daily_12h_audit_json": (
            f"{artifact_root}/reports/{lower}_taf_12h_daily_audit.json"
        ),
        "checkpoint": (
            f"{artifact_root}/checkpoints/{lower}_multitask_lstm_v3.pt"
        ),
        "preprocessor": (
            f"{artifact_root}/checkpoints/{lower}_preprocessor_v3.json"
        ),
        "report_json": (
            f"{artifact_root}/reports/{lower}_training_report_v3.json"
        ),
        "predictions_csv": (
            f"{artifact_root}/reports/{lower}_test_predictions_v3.csv"
        ),
        "lstm_validation_predictions_npz": (
            f"{artifact_root}/reports/"
            f"{lower}_validation_predictions_v3_internal.npz"
        ),
        "lstm_test_predictions_npz": (
            f"{artifact_root}/reports/{lower}_test_predictions_v3_internal.npz"
        ),
        "model_directory": (
            f"{artifact_root}/checkpoints/{lower}_boost_ensemble_v1"
        ),
        "boost_report_json": (
            f"{artifact_root}/reports/{lower}_boost_ensemble_v1.json"
        ),
        "boost_predictions_csv": (
            f"{artifact_root}/reports/{lower}_boost_ensemble_predictions_v1.csv"
        ),
    }


def build_config_payload(
    template: dict[str, Any],
    station: str,
    metadata: StationPreset,
    start_year: int,
    end_year: int,
) -> dict[str, Any]:
    payload = deepcopy(template)
    paths = station_paths(station, start_year, end_year)
    local_zone = ZoneInfo(metadata.timezone)
    start_utc = datetime(
        start_year, 1, 1, tzinfo=local_zone
    ).astimezone(timezone.utc)
    end_utc = datetime(
        end_year + 1, 1, 1, tzinfo=local_zone
    ).astimezone(timezone.utc)

    def utc_text(value: datetime) -> str:
        return value.isoformat().replace("+00:00", "Z")

    payload["station"] = {
        "icao": station,
        "name": metadata.name,
        "timezone": metadata.timezone,
        "latitude": metadata.latitude,
        "longitude": metadata.longitude,
    }
    payload["data"].update(
        {
            "source": "iem_asos",
            "network": metadata.network,
            "start_utc": utc_text(start_utc),
            "end_utc": utc_text(end_utc),
            "raw_csv": paths["raw_csv"],
            "raw_sha256": "PENDING_DOWNLOAD",
            "audit_json": paths["audit_json"],
            "audit_markdown": paths["audit_markdown"],
            "processed_csv": paths["processed_csv"],
            "processed_manifest": paths["processed_manifest"],
            "processed_report_markdown": paths["processed_report_markdown"],
            "taf_raw_csv": paths["taf_raw_csv"],
            "taf_daily_12h_csv": paths["taf_daily_12h_csv"],
            "taf_daily_12h_audit_json": paths[
                "taf_daily_12h_audit_json"
            ],
            "scheduled_report_minutes": list(
                metadata.scheduled_report_minutes
            ),
        }
    )
    payload["task"]["local_day_timezone"] = metadata.timezone
    payload["training"].update(
        {
            "train_start_date": f"{start_year:04d}-01-02",
            "train_end_date": f"{end_year - 2:04d}-12-31",
            "validation_start_date": f"{end_year - 1:04d}-01-01",
            "validation_end_date": f"{end_year - 1:04d}-12-31",
            "test_start_date": f"{end_year:04d}-01-01",
            "test_end_date": f"{end_year:04d}-12-31",
            "checkpoint": paths["checkpoint"],
            "preprocessor": paths["preprocessor"],
            "report_json": paths["report_json"],
            "predictions_csv": paths["predictions_csv"],
        }
    )
    payload["training"]["boost"] = {
        "lstm_validation_predictions_npz": paths[
            "lstm_validation_predictions_npz"
        ],
        "lstm_test_predictions_npz": paths["lstm_test_predictions_npz"],
        "model_directory": paths["model_directory"],
        "report_json": paths["boost_report_json"],
        "predictions_csv": paths["boost_predictions_csv"],
    }
    return payload


def write_config(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    temporary.replace(path)


def create_directories(root: Path, payload: dict[str, Any]) -> None:
    path_keys = (
        "raw_csv",
        "audit_json",
        "audit_markdown",
        "processed_csv",
        "processed_manifest",
        "processed_report_markdown",
        "taf_raw_csv",
        "taf_daily_12h_csv",
        "taf_daily_12h_audit_json",
    )
    for key in path_keys:
        (root / payload["data"][key]).parent.mkdir(
            parents=True, exist_ok=True
        )
    for key in ("checkpoint", "preprocessor", "report_json", "predictions_csv"):
        (root / payload["training"][key]).parent.mkdir(
            parents=True, exist_ok=True
        )
    for value in payload["training"]["boost"].values():
        target = root / value
        if target.suffix:
            target.parent.mkdir(parents=True, exist_ok=True)
        else:
            target.mkdir(parents=True, exist_ok=True)


def parser() -> argparse.ArgumentParser:
    result = argparse.ArgumentParser(
        description=(
            "Create one airport workspace and download METAR/SPECI plus TAF."
        )
    )
    result.add_argument("--station", required=True, type=str.upper)
    result.add_argument("--start-year", type=int, default=2016)
    result.add_argument("--end-year", type=int, default=2025)
    result.add_argument("--network")
    result.add_argument("--timezone")
    result.add_argument("--name")
    result.add_argument("--latitude", type=float)
    result.add_argument("--longitude", type=float)
    result.add_argument("--scheduled-minutes", type=int, nargs="+")
    result.add_argument("--taf-interval", type=float, default=10.0)
    result.add_argument("--taf-retries", type=int, default=5)
    result.add_argument("--taf-retry-backoff", type=float, default=15.0)
    result.add_argument("--force-taf", action="store_true")
    result.add_argument("--skip-metar", action="store_true")
    result.add_argument("--skip-taf", action="store_true")
    result.add_argument("--init-only", action="store_true")
    result.add_argument("--overwrite-config", action="store_true")
    result.add_argument("--config", type=Path)
    return result


def main() -> None:
    args = parser().parse_args()
    if args.end_year < args.start_year:
        raise SystemExit("--end-year must not be earlier than --start-year")
    if args.end_year - args.start_year < 3:
        raise SystemExit("At least four complete years are required")
    if args.taf_interval < 0:
        raise SystemExit("--taf-interval cannot be negative")

    project_root = Path(__file__).resolve().parents[2]
    config_path = (
        args.config.resolve()
        if args.config
        else project_root / "configs" / f"{args.station.lower()}.json"
    )
    if config_path.exists() and not args.overwrite_config:
        payload = json.loads(config_path.read_text(encoding="utf-8"))
        if payload["station"]["icao"] != args.station:
            raise SystemExit(
                f"Existing config belongs to {payload['station']['icao']}: "
                f"{config_path}"
            )
        print(f"Using existing config: {config_path}")
    else:
        metadata = station_metadata(args)
        template_path = project_root / "configs" / "zbaa.json"
        template = json.loads(template_path.read_text(encoding="utf-8"))
        payload = build_config_payload(
            template,
            args.station,
            metadata,
            args.start_year,
            args.end_year,
        )
        write_config(config_path, payload)
        print(f"Created config: {config_path}")
    create_directories(project_root, payload)

    if args.init_only:
        print(f"Station workspace ready: {args.station}")
        return

    config = load_config(config_path)
    if not args.skip_metar:
        download_iem(
            config,
            config.data.start_utc,
            config.data.end_utc,
            config.data.raw_csv,
        )
        payload["data"]["raw_sha256"] = sha256_file(config.data.raw_csv)
        write_config(config_path, payload)
        print(f"Pinned METAR SHA-256 in {config_path}")
        config = load_config(config_path)
        raw_audit = write_audit(config)
        print(
            f"METAR audit: {raw_audit['overall_status']} -> "
            f"{config.data.audit_json}"
        )

    if not args.skip_taf:
        local_zone = ZoneInfo(config.station.timezone)
        start_year = config.data.start_utc.astimezone(local_zone).year
        end_year = config.data.end_utc.astimezone(local_zone).year - 1
        paths = station_paths(args.station, start_year, end_year)
        combined, _ = download_taf_range(
            args.station,
            f"{start_year:04d}-01",
            (end_year - start_year + 1) * 12,
            project_root / paths["taf_directory"],
            interval=args.taf_interval,
            retries=args.taf_retries,
            retry_backoff=args.taf_retry_backoff,
            force=args.force_taf,
        )
        expected = project_root / payload["data"]["taf_raw_csv"]
        if combined != expected.resolve():
            raise RuntimeError(
                f"TAF output mismatch: expected {expected}, got {combined}"
            )

    print(f"Download complete for {args.station}")
    print(f"Config: {config_path}")
    print(f"Data root: {project_root / 'data' / 'stations' / args.station.lower()}")


if __name__ == "__main__":
    main()
