#!/usr/bin/env python3
"""下载并验证 FFD A 股日线数据。

示例默认验证贵州茅台（600519.SH）2026-07-01 至 2026-07-31 的前复权日线，
将标准化后的结果保存为 Parquet，原始 FFD 响应另存为 JSON，方便排错。

运行前：
    python3 -m pip install requests pandas pyarrow
    在下方 API_KEY 中填写你的 FFD Key
    python3 stocks/ffd_a_share_daily_demo.py

示例：
    python3 stocks/ffd_a_share_daily_demo.py --code 000001.SZ --adjust none
    python3 stocks/ffd_a_share_daily_demo.py --start 2020-01-01 --end 2025-12-31

不会在终端输出或写入 API Key。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

try:
    import pandas as pd
    import requests
except ImportError as exc:
    raise SystemExit(
        "缺少依赖。请先运行：\n"
        "  python3 -m pip install requests pandas pyarrow\n"
        f"原始错误：{exc}"
    ) from exc


API_KEY = "ffd-if-ekw3crito37yhjmfr6snfurl14oplbho"  # 在此填写你的 FFD API Key
API_BASE = "https://ffd.findesk.cn/api"
DEFAULT_CODE = "600519.SH"
DEFAULT_START_DATE = "2026-07-01"
DEFAULT_END_DATE = "2026-07-31"
DEFAULT_ADJUSTMENT = "forward"
INDICATORS = "open;high;low;close;volume;amt"
SCRIPT_DIR = Path(__file__).resolve().parent


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="验证 FFD A 股日线历史行情并保存 Parquet")
    parser.add_argument("--code", default=DEFAULT_CODE, help="证券代码，例如 600519.SH")
    parser.add_argument("--start", default=DEFAULT_START_DATE, help="开始日期，YYYY-MM-DD")
    parser.add_argument("--end", default=DEFAULT_END_DATE, help="结束日期，YYYY-MM-DD")
    parser.add_argument(
        "--adjust",
        default=DEFAULT_ADJUSTMENT,
        choices=("none", "forward", "backward"),
        help="复权口径：none / forward / backward",
    )
    parser.add_argument(
        "--output",
        type=Path,
        help="Parquet 输出路径（默认：stocks/data/<代码>_<复权>.parquet）",
    )
    return parser.parse_args()


def post_history(
    api_key: str, code: str, start_date: str, end_date: str, adjustment: str
) -> dict[str, Any]:
    """通过 FFD query 网关获取 history 数据。"""
    payload = {
        "function": "history",
        "codes": code,
        "indicators": INDICATORS,
        "start_date": start_date,
        "end_date": end_date,
        "adjustment": adjustment,
        "page": 1,
        "page_size": 6000,
        "unit_mode": "standard",
    }
    try:
        response = requests.post(
            f"{API_BASE.rstrip('/')}/query",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "User-Agent": "poly-data-ffd-a-share-demo/1.0",
            },
            json=payload,
            timeout=60,
        )
    except requests.RequestException as exc:
        raise RuntimeError(f"FFD 网络请求失败：{exc}") from exc

    try:
        body: Any = response.json()
    except ValueError:
        body = {"raw_text": response.text[:2000]}

    if not response.ok:
        raise RuntimeError(
            f"FFD 请求失败，HTTP {response.status_code}\n"
            f"响应：{json.dumps(body, ensure_ascii=False, indent=2)[:4000]}"
        )
    if not isinstance(body, dict):
        raise RuntimeError(f"FFD 返回不是 JSON 对象：{type(body).__name__}")
    if body.get("code") not in (None, 0, 200, "200"):
        raise RuntimeError(
            "FFD 返回业务错误：\n" + json.dumps(body, ensure_ascii=False, indent=2)[:4000]
        )
    return body


def find_rows(value: Any) -> list[dict[str, Any]]:
    """从 FFD 常见的 data/rows/result 嵌套结构中提取行情记录。"""
    if isinstance(value, list):
        return value if value and all(isinstance(row, dict) for row in value) else []
    if not isinstance(value, dict):
        return []
    for key in ("rows", "data", "items", "records", "result"):
        rows = find_rows(value.get(key))
        if rows:
            return rows

    date_key = next((key for key in ("time", "date", "trade_date") if key in value), None)
    columns = {key: column for key, column in value.items() if isinstance(column, list)}
    if date_key and columns:
        lengths = {len(column) for column in columns.values()}
        if len(lengths) == 1 and next(iter(lengths), 0) > 0:
            keys = list(columns)
            return [dict(zip(keys, row_values)) for row_values in zip(*(columns[key] for key in keys))]
    return []


def normalise_frame(rows: list[dict[str, Any]], requested_code: str) -> pd.DataFrame:
    """统一日期、代码与数值字段名称，使输出适合后续量化处理。"""
    frame = pd.DataFrame(rows).copy()
    if frame.empty:
        return frame

    rename_map = {
        "time": "date",
        "datetime": "date",
        "trade_date": "date",
        "ts_code": "instrument",
        "code": "instrument",
        "symbol": "instrument",
        "amount": "amt",
    }
    frame = frame.rename(
        columns={old: new for old, new in rename_map.items() if old in frame.columns}
    )
    if "date" not in frame.columns:
        raise ValueError(f"FFD 响应中未找到日期列。返回列：{frame.columns.tolist()}")
    if "instrument" not in frame.columns:
        frame["instrument"] = requested_code

    frame["date"] = pd.to_datetime(frame["date"], errors="coerce").dt.tz_localize(None).dt.normalize()
    for column in ("open", "high", "low", "close", "volume", "amt"):
        if column in frame.columns:
            frame[column] = pd.to_numeric(frame[column], errors="coerce")

    ordered = ["instrument", "date", "open", "high", "low", "close", "volume", "amt"]
    remaining = [column for column in frame.columns if column not in ordered]
    return frame[[column for column in ordered if column in frame.columns] + remaining].sort_values(
        "date"
    ).reset_index(drop=True)


def validate_frame(frame: pd.DataFrame, start_date: str, end_date: str) -> list[str]:
    """校验输出结构与日线基础约束，返回不阻断写入的质量告警。"""
    required = {"instrument", "date", "open", "high", "low", "close", "volume", "amt"}
    missing = sorted(required - set(frame.columns))
    if missing:
        raise ValueError(f"缺少量化日线必需字段：{missing}；实际列：{frame.columns.tolist()}")
    if frame.empty:
        raise ValueError("FFD 请求成功但未返回任何数据行。")
    if frame["date"].isna().all():
        raise ValueError("所有日期均无法解析。请检查 FFD 响应中的日期字段。")

    warnings: list[str] = []
    if frame["date"].duplicated().any():
        warnings.append(f"发现 {int(frame['date'].duplicated().sum())} 个重复交易日。")
    if frame[["open", "high", "low", "close"]].isna().any().any():
        warnings.append("OHLC 中存在空值。")
    if (frame["high"] < frame[["open", "close", "low"]].max(axis=1)).any():
        warnings.append("发现 high 小于 open/close/low 的异常行。")
    if (frame["low"] > frame[["open", "close", "high"]].min(axis=1)).any():
        warnings.append("发现 low 大于 open/close/high 的异常行。")
    if (frame[["volume", "amt"]] < 0).any().any():
        warnings.append("发现负的成交量或成交额。")

    requested_start, requested_end = pd.Timestamp(start_date), pd.Timestamp(end_date)
    actual_start, actual_end = frame["date"].min(), frame["date"].max()
    if actual_start > requested_start + pd.Timedelta(days=14):
        warnings.append(f"起始覆盖较请求日期晚：请求 {requested_start.date()}，实际 {actual_start.date()}。")
    latest_expected = min(requested_end, pd.Timestamp.today().normalize())
    if actual_end < latest_expected - pd.Timedelta(days=14):
        warnings.append(f"末端覆盖较请求日期早：请求 {requested_end.date()}，实际 {actual_end.date()}。")
    return warnings


def main() -> None:
    args = parse_args()
    api_key = API_KEY.strip()
    if not api_key:
        raise SystemExit("请先在脚本开头的 API_KEY 中填写你的 FFD API Key。")
    output = args.output or SCRIPT_DIR / "data" / f"{args.code.replace('.', '_')}_{args.adjust}.parquet"
    output = output.resolve()
    raw_output = output.with_suffix(".response.json")

    print("=" * 72)
    print("FFD A 股日线验证")
    print(f"标的：{args.code} | 区间：{args.start} ~ {args.end} | 复权：{args.adjust}")
    print(f"字段：{INDICATORS}")

    response = post_history(api_key, args.code, args.start, args.end, args.adjust)
    output.parent.mkdir(parents=True, exist_ok=True)
    raw_output.write_text(json.dumps(response, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    rows = find_rows(response)
    print(f"原始响应已保存：{raw_output}")
    print(f"提取到的数据行：{len(rows)}")
    if not rows:
        print(json.dumps(response, ensure_ascii=False, indent=2)[:4000])
        raise SystemExit("没有识别到行情行；请检查 .response.json 的返回结构。")

    frame = normalise_frame(rows, args.code)
    warnings = validate_frame(frame, args.start, args.end)
    frame.to_parquet(output, index=False, engine="pyarrow")

    print("\n验证结果：通过")
    print(f"行数：{len(frame):,}")
    print(f"实际覆盖：{frame['date'].min().date()} ~ {frame['date'].max().date()}")
    print(f"字段：{', '.join(frame.columns)}")
    print(f"Parquet：{output}")
    print("\n前 3 行：")
    print(frame.head(3).to_string(index=False))
    print("\n数据质量告警：")
    print("无" if not warnings else "\n".join(f"- {warning}" for warning in warnings))


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, ValueError, requests.RequestException) as exc:
        print(f"\n验证失败：{exc}", file=sys.stderr)
        raise SystemExit(1) from exc
