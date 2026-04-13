#!/usr/bin/env python3
from __future__ import annotations

import argparse
import contextlib
from datetime import datetime, timezone
import os
import time
import tempfile
import warnings
from pathlib import Path
from zoneinfo import ZoneInfo

import requests
import xarray as xr
import cfgrib
from ecmwf.opendata import Client

warnings.filterwarnings("ignore", category=FutureWarning)


BEIJING_LAT = 40.0799
BEIJING_LON = 116.6031
BEIJING_TZ = "Asia/Shanghai"
DEFAULT_MODELS = ["ifs", "aifs-single", "aifs-ens-cf"]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="探测北京某个 ECMWF/AIFS step 文件，并打印最近格点的 2 米气温。"
    )
    parser.add_argument("--date", default="20260413", help="起报日期，格式 YYYYMMDD")
    parser.add_argument("--cycle", type=int, default=0, help="UTC 起报时次，例如 0/6/12/18")
    parser.add_argument("--step", type=int, default=30, help="预报时效小时数，默认 30")
    parser.add_argument(
        "--model",
        choices=["all", "ifs", "aifs-single", "aifs-ens-cf", "aifs-ens-pf"],
        default="all",
        help="要探测的模型产品，默认一次打印 ifs、aifs-single、aifs-ens-cf",
    )
    parser.add_argument("--lat", type=float, default=BEIJING_LAT, help="目标纬度")
    parser.add_argument("--lon", type=float, default=BEIJING_LON, help="目标经度")
    parser.add_argument(
        "--download-method",
        choices=["requests", "client"],
        default="requests",
        help="下载方式：默认直接用 requests 拉官方文件，也可切换为 ecmwf.opendata.Client",
    )
    return parser.parse_args()


def model_request(model: str) -> dict[str, str]:
    if model == "ifs":
        return {
            "client_model": "ifs",
            "stream": "oper",
            "type": "fc",
            "file_tag": "oper-fc",
            "path": "ifs/0p25/oper",
        }
    if model == "aifs-single":
        return {
            "client_model": "aifs-single",
            "stream": "oper",
            "type": "fc",
            "file_tag": "oper-fc",
            "path": "aifs-single/0p25/oper",
        }
    if model == "aifs-ens-cf":
        return {
            "client_model": "aifs-ens",
            "stream": "enfo",
            "type": "cf",
            "file_tag": "enfo-cf",
            "path": "aifs-ens/0p25/enfo",
        }
    return {
        "client_model": "aifs-ens",
        "stream": "enfo",
        "type": "pf",
        "file_tag": "enfo-pf",
        "path": "aifs-ens/0p25/enfo",
    }


def build_file_url(date_str: str, cycle: int, step: int, req: dict[str, str]) -> str:
    cycle_tag = f"{cycle:02d}z"
    run_stamp = f"{date_str}{cycle:02d}0000"
    return (
        f"https://data.ecmwf.int/forecasts/{date_str}/{cycle_tag}/{req['path']}/"
        f"{run_stamp}-{step}h-{req['file_tag']}.grib2"
    )


def download_with_requests(url: str, target: Path) -> None:
    last_error: Exception | None = None
    for attempt in range(3):
        try:
            with requests.get(url, stream=True, timeout=60) as response:
                response.raise_for_status()
                with target.open("wb") as fh:
                    for chunk in response.iter_content(chunk_size=1024 * 256):
                        if chunk:
                            fh.write(chunk)
            return
        except Exception as exc:
            last_error = exc
            if attempt < 2:
                time.sleep(attempt + 1)
            else:
                raise RuntimeError(f"requests 下载失败: {last_error}") from exc


def normalize_valid_local(dataset: xr.Dataset) -> tuple[str, str]:
    valid_ns = int(dataset.valid_time.values.astype("datetime64[ns]").astype("int64"))
    valid_utc = datetime.fromtimestamp(valid_ns / 1_000_000_000, tz=timezone.utc)
    valid_local = valid_utc.astimezone(ZoneInfo(BEIJING_TZ))
    return valid_utc.isoformat(), valid_local.isoformat()


def open_t2m_dataset(path: Path) -> xr.Dataset:
    with open(os.devnull, "w") as devnull, contextlib.redirect_stderr(devnull):
        datasets = cfgrib.open_datasets(str(path))

    for dataset in datasets:
        if "t2m" in dataset.data_vars:
            return dataset

    candidates = [list(dataset.data_vars) for dataset in datasets]
    raise RuntimeError(f"没有识别到 t2m 变量，可用变量组: {candidates}")


def main() -> int:
    args = parse_args()
    cycle_tag = f"{args.cycle:02d}z"
    models = DEFAULT_MODELS if args.model == "all" else [args.model]

    for idx, model_name in enumerate(models, start=1):
        req = model_request(model_name)
        target = Path(tempfile.gettempdir()) / f"{model_name}-{args.date}-{cycle_tag}-{args.step}h-2t.grib2"

        print(f"开始下载官方文件...（{idx}/{len(models)}，模型={model_name}）")
        if args.download_method == "client":
            client = Client(model=req["client_model"])
            with open(os.devnull, "w") as devnull, contextlib.redirect_stdout(devnull), contextlib.redirect_stderr(devnull):
                client.retrieve(
                    date=int(args.date),
                    time=args.cycle,
                    step=args.step,
                    param="2t",
                    stream=req["stream"],
                    type=req["type"],
                    target=str(target),
                )
        else:
            url = build_file_url(args.date, args.cycle, args.step, req)
            download_with_requests(url, target)

        print("下载完成，开始解析文件...")
        ds = open_t2m_dataset(target)
        point = ds["t2m"].sel(latitude=args.lat, longitude=args.lon, method="nearest")
        valid_utc, valid_local = normalize_valid_local(ds)

        print(f"模型={model_name}")
        print(f"起报={args.date} {cycle_tag}")
        print(f"时效={args.step}h")
        print(f"下载方式={args.download_method}")
        print("温度变量=t2m")
        print(f"格点纬度={float(point.latitude.values)}")
        print(f"格点经度={float(point.longitude.values)}")

        if "number" in point.dims:
            values = {int(number): round(float(point.sel(number=number).values) - 273.15, 3) for number in point["number"].values}
            print(f"有效UTC时间={valid_utc}")
            print(f"有效北京时间={valid_local}")
            print(f"成员数={len(values)}")
            for member in sorted(values):
                print(f"pf{member},{values[member]:.3f}")
        else:
            value_c = round(float(point.values) - 273.15, 3)
            print(f"有效UTC时间={valid_utc}")
            print(f"有效北京时间={valid_local}")
            print(f"温度={value_c:.3f}°C")

        print("解析完成。")
        if idx < len(models):
            print("")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
