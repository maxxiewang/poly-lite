#!/usr/bin/env python3
"""Build a small point-in-time Shenwan L1 industry membership store.

The source is the complete stock-classification history workbook published by
SWS Research and exposed by AKShare's ``stock_industry_clf_hist_sw`` function.
The workbook is retained byte-for-byte before normalized Parquet tables are
created, so every research run can be traced to an immutable source snapshot.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import ssl
import tempfile
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Iterable

import pandas as pd


SOURCE_URL = (
    "https://www.swsresearch.com/swindex/pdf/SwClass2021/"
    "StockClassifyUse_stock.xls"
)
INTERMEDIATE_CA_URL = (
    "http://cacerts.digicert.cn/GeoTrustG2TLSCNRSA4096SHA2562022CA1.crt"
)
INTERMEDIATE_CA_SHA256 = (
    "05dc9edc0fddfa975a1432ef806ec780078b5362ad45af76db15c907630db25d"
)
SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_OUTPUT = Path(r"D:\CODE\stockdb\reference_data\sw_industry")
DEFAULT_PREDICTIONS = Path(
    r"D:\CODE\stockdb\artifacts\alpha158_rank_label_audit\h5_v1"
    r"\seasoned_model_run\prediction_parts"
)
VERSION_BREAKS = (
    (pd.Timestamp("1900-01-01"), "SW_PRE_2014"),
    (pd.Timestamp("2014-02-21"), "SW2014"),
    (pd.Timestamp("2021-07-30"), "SW2021"),
)
SECURITY_CODE_ALIASES = (
    {
        "old_instrument": "SZ300114",
        "new_instrument": "SZ302132",
        "change_date": pd.Timestamp("2025-02-17"),
        "source": "https://static.cninfo.com.cn/finalpage/2025-02-07/1222485220.PDF",
        "reason": "中航电测变更证券代码为中航成飞",
    },
)

# The workbook's six-digit industry code is hierarchical: the first two
# digits identify L1.  Version-specific names are kept because several L1
# industries were split or renamed in 2014 and 2021.
SW_L1_NAMES: dict[str, dict[str, str]] = {
    "SW_PRE_2014": {
        "110000": "农林牧渔", "210000": "采掘", "220000": "化工",
        "230000": "黑色金属", "240000": "有色金属", "250000": "建筑建材",
        "260000": "机械设备", "270000": "电子", "310000": "交运设备",
        "320000": "信息设备", "330000": "家用电器", "340000": "食品饮料",
        "350000": "纺织服装", "360000": "轻工制造", "370000": "医药生物",
        "410000": "公用事业", "420000": "交通运输", "430000": "房地产",
        "440000": "金融服务", "450000": "商业贸易", "460000": "餐饮旅游",
        "470000": "信息服务", "510000": "综合",
    },
    "SW2014": {
        "110000": "农林牧渔", "210000": "采掘", "220000": "化工",
        "230000": "钢铁", "240000": "有色金属", "270000": "电子",
        "280000": "汽车", "330000": "家用电器", "340000": "食品饮料",
        "350000": "纺织服装", "360000": "轻工制造", "370000": "医药生物",
        "410000": "公用事业", "420000": "交通运输", "430000": "房地产",
        "450000": "商业贸易", "460000": "休闲服务", "480000": "银行",
        "490000": "非银金融", "510000": "综合", "610000": "建筑材料",
        "620000": "建筑装饰", "630000": "电气设备", "640000": "机械设备",
        "650000": "国防军工", "710000": "计算机", "720000": "传媒",
        "730000": "通信",
    },
    "SW2021": {
        "110000": "农林牧渔", "220000": "基础化工", "230000": "钢铁",
        "240000": "有色金属", "270000": "电子", "280000": "汽车",
        "330000": "家用电器", "340000": "食品饮料", "350000": "纺织服饰",
        "360000": "轻工制造", "370000": "医药生物", "410000": "公用事业",
        "420000": "交通运输", "430000": "房地产", "450000": "商贸零售",
        "460000": "社会服务", "480000": "银行", "490000": "非银金融",
        "510000": "综合", "610000": "建筑材料", "620000": "建筑装饰",
        "630000": "电力设备", "640000": "机械设备", "650000": "国防军工",
        "710000": "计算机", "720000": "传媒", "730000": "通信",
        "740000": "煤炭", "750000": "石油石化", "760000": "环保",
        "770000": "美容护理",
    },
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument(
        "--source-file", type=Path,
        help="Use a previously downloaded official XLS instead of the network",
    )
    parser.add_argument(
        "--predictions", type=Path, default=DEFAULT_PREDICTIONS,
        help="Optional prediction Parquet file/directory for coverage auditing",
    )
    parser.add_argument(
        "--use-system-proxy", action="store_true",
        help="Use environment/system proxy settings (direct is the default)",
    )
    return parser.parse_args()


def sha256(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def atomic_bytes(payload: bytes, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_bytes(payload)
    temporary.replace(path)


def atomic_parquet(frame: pd.DataFrame, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.stem + ".tmp.parquet")
    frame.to_parquet(temporary, index=False, compression="zstd")
    temporary.replace(path)


def atomic_json(value: dict, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.stem + ".tmp.json")
    temporary.write_text(
        json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    temporary.replace(path)


def download_source() -> bytes:
    """Download with TLS verification, supplying the server's omitted CA link."""
    try:
        import certifi
        import requests
    except ImportError as exc:  # pragma: no cover - dependency error for users
        raise RuntimeError("Install requirements-akshare.txt before downloading") from exc

    headers = {"User-Agent": "Mozilla/5.0 (compatible; industry-research/1.0)"}
    intermediate = requests.get(INTERMEDIATE_CA_URL, headers=headers, timeout=30)
    intermediate.raise_for_status()
    if sha256(intermediate.content) != INTERMEDIATE_CA_SHA256:
        raise RuntimeError("DigiCert intermediate CA checksum changed; refusing it")
    intermediate_pem = ssl.DER_cert_to_PEM_cert(intermediate.content)
    with tempfile.NamedTemporaryFile("w", suffix=".pem", delete=False) as handle:
        ca_bundle = Path(handle.name)
        handle.write(Path(certifi.where()).read_text(encoding="ascii"))
        handle.write("\n")
        handle.write(intermediate_pem)
    try:
        response = requests.get(
            SOURCE_URL, headers=headers, timeout=60, verify=str(ca_bundle)
        )
        response.raise_for_status()
        payload = response.content
    finally:
        ca_bundle.unlink(missing_ok=True)
    if len(payload) < 100_000 or not payload.startswith(b"\xd0\xcf\x11\xe0"):
        raise RuntimeError("Official source response is not the expected XLS workbook")
    return payload


def read_source(payload: bytes) -> pd.DataFrame:
    frame = pd.read_excel(BytesIO(payload), dtype="string")
    if frame.shape[1] != 4:
        raise ValueError(f"expected four source columns, found {frame.shape[1]}")
    frame.columns = ["symbol", "effective_from", "industry_code", "source_update_time"]
    frame["symbol"] = frame["symbol"].str.strip().str.zfill(6)
    frame["industry_code"] = frame["industry_code"].str.strip().str.zfill(6)
    for column in ("effective_from", "source_update_time"):
        frame[column] = pd.to_datetime(frame[column], errors="coerce").dt.normalize()
    return frame


def industry_version(effective_from: pd.Timestamp) -> str:
    version = VERSION_BREAKS[0][1]
    for boundary, name in VERSION_BREAKS:
        if effective_from >= boundary:
            version = name
    return version


def normalize_history(raw: pd.DataFrame) -> pd.DataFrame:
    frame = raw.copy()
    required = {"symbol", "effective_from", "industry_code", "source_update_time"}
    missing = required.difference(frame.columns)
    if missing:
        raise ValueError(f"source missing columns: {sorted(missing)}")
    if frame[list(required)].isna().any().any():
        raise ValueError("source has missing required values")
    if not frame["symbol"].str.fullmatch(r"\d{6}").all():
        raise ValueError("source has invalid stock codes")
    if not frame["industry_code"].str.fullmatch(r"\d{6}").all():
        raise ValueError("source has invalid industry codes")
    if frame.duplicated(["symbol", "effective_from"]).any():
        raise ValueError("source has ambiguous symbol/effective-date rows")

    frame = frame.sort_values(
        ["symbol", "effective_from", "source_update_time"], kind="stable"
    ).reset_index(drop=True)
    frame["effective_to"] = (
        frame.groupby("symbol", sort=False)["effective_from"].shift(-1)
        - pd.Timedelta(days=1)
    )
    frame["sw_version"] = frame["effective_from"].map(industry_version)
    frame["sw_l1_code"] = frame["industry_code"].str[:2] + "0000"
    frame["sw_l1_name"] = [
        SW_L1_NAMES.get(version, {}).get(code)
        for version, code in zip(frame["sw_version"], frame["sw_l1_code"])
    ]
    frame["instrument"] = frame["symbol"].map(to_instrument)
    return frame[
        [
            "instrument", "symbol", "industry_code", "sw_version",
            "sw_l1_code", "sw_l1_name", "effective_from", "effective_to",
            "source_update_time",
        ]
    ]


def build_research_symbol_history(history: pd.DataFrame) -> pd.DataFrame:
    """Resolve official code changes used as continuous symbols by StockDB.

    The official SWS source preserves both old and new security codes, whereas
    the local Qlib store carries the latest code over the full price history.
    This table explicitly bridges verified code changes without changing the
    byte-for-byte or normalized official-source tables.
    """
    frame = history.copy()
    frame["source_symbol"] = frame["symbol"]
    frame["code_alias_applied"] = False
    aliases = []
    for alias in SECURITY_CODE_ALIASES:
        old_instrument = alias["old_instrument"]
        new_instrument = alias["new_instrument"]
        change_date = alias["change_date"]
        cutoff = change_date - pd.Timedelta(days=1)
        old_rows = frame[frame["instrument"].eq(old_instrument)].copy()
        if old_rows.empty:
            raise ValueError(f"security-code alias source is absent: {old_instrument}")

        # The old ticker ceases to be a valid point-in-time identifier at the
        # code-change boundary, even if the source leaves its final row open.
        old_mask = frame["instrument"].eq(old_instrument)
        open_after_cutoff = frame["effective_to"].isna() | frame["effective_to"].gt(cutoff)
        frame.loc[old_mask & open_after_cutoff, "effective_to"] = cutoff

        copied = old_rows[old_rows["effective_from"].lt(change_date)].copy()
        copied["effective_to"] = copied["effective_to"].where(
            copied["effective_to"].notna() & copied["effective_to"].le(cutoff), cutoff
        )
        copied["instrument"] = new_instrument
        copied["symbol"] = re.sub(r"^[A-Z]+", "", new_instrument)
        copied["code_alias_applied"] = True
        aliases.append(copied)
    if aliases:
        frame = pd.concat([frame, *aliases], ignore_index=True)
    frame = frame.sort_values(["instrument", "effective_from"], kind="stable").reset_index(drop=True)
    duplicate_active_dates = frame.duplicated(["instrument", "effective_from"], keep=False)
    if duplicate_active_dates.any():
        rows = frame.loc[duplicate_active_dates, ["instrument", "effective_from"]]
        raise ValueError(f"research symbol history is ambiguous: {rows.to_dict(orient='records')}")
    return frame


def to_instrument(symbol: str) -> str:
    code = str(symbol).zfill(6)
    if code.startswith(("4", "8", "9")):
        return f"BJ{code}"
    if code.startswith("6"):
        return f"SH{code}"
    return f"SZ{code}"


def validate_history(frame: pd.DataFrame, fetched_at: pd.Timestamp) -> dict:
    unmapped = frame[frame["sw_l1_name"].isna()]
    invalid_intervals = frame[
        frame["effective_to"].notna()
        & (frame["effective_to"] < frame["effective_from"])
    ]
    future = frame[frame["effective_from"] > fetched_at.normalize()]
    if not unmapped.empty:
        pairs = unmapped[["sw_version", "sw_l1_code"]].drop_duplicates()
        raise ValueError(f"unmapped L1 codes: {pairs.to_dict(orient='records')}")
    if not invalid_intervals.empty:
        raise ValueError("normalized history has invalid intervals")
    if not future.empty:
        raise ValueError("source contains future-effective classifications")
    return {
        "rows": int(len(frame)),
        "symbols": int(frame["symbol"].nunique()),
        "detailed_industry_codes": int(frame["industry_code"].nunique()),
        "l1_industries_by_version": {
            str(version): int(count)
            for version, count in frame.groupby("sw_version")["sw_l1_code"].nunique().items()
        },
        "earliest_effective_from": frame["effective_from"].min().date().isoformat(),
        "latest_effective_from": frame["effective_from"].max().date().isoformat(),
        "latest_source_update_time": frame["source_update_time"].max().date().isoformat(),
        "open_intervals": int(frame["effective_to"].isna().sum()),
        "unmapped_l1_rows": int(len(unmapped)),
        "invalid_intervals": int(len(invalid_intervals)),
        "future_effective_rows": int(len(future)),
    }


def _prediction_files(path: Path) -> Iterable[Path]:
    if path.is_file() and path.suffix.lower() == ".parquet":
        return [path]
    if path.is_dir():
        return sorted(path.glob("*.parquet"))
    return []


def prediction_coverage(history: pd.DataFrame, path: Path) -> tuple[dict, pd.DataFrame]:
    files = list(_prediction_files(path))
    if not files:
        return (
            {"status": "not_run", "reason": f"no Parquet predictions at {path}"},
            pd.DataFrame(columns=["date", "symbol", "reason"]),
        )
    import pyarrow.parquet as pq

    covered_rows = 0
    total_rows = 0
    prediction_symbols: set[str] = set()
    covered_symbols: set[str] = set()
    gap_frames = []
    eligible = history[["instrument", "effective_from", "effective_to"]].copy()
    eligible["effective_to"] = eligible["effective_to"].fillna(pd.Timestamp.max.normalize())
    first_effective = eligible.groupby("instrument")["effective_from"].min()
    for file in files:
        table = pq.read_table(file, columns=["date", "symbol"])
        predictions = table.to_pandas()
        predictions["date"] = pd.to_datetime(
            predictions["date"].astype(str), format="%Y%m%d", errors="coerce"
        )
        prediction_symbols.update(predictions["symbol"].dropna().astype(str).unique())
        joined = predictions.merge(
            eligible, left_on="symbol", right_on="instrument", how="left"
        )
        matched = (
            joined["effective_from"].notna()
            & joined["date"].between(joined["effective_from"], joined["effective_to"])
        )
        # There must be at most one active interval. Count original prediction
        # keys rather than merged rows to make accidental overlap visible.
        matched_keys = joined.loc[matched, ["date", "symbol"]].drop_duplicates()
        covered_rows += len(matched_keys)
        total_rows += len(predictions)
        covered_symbols.update(matched_keys["symbol"].unique())
        gaps = predictions.merge(
            matched_keys, on=["date", "symbol"], how="left", indicator=True
        )
        gaps = gaps[gaps["_merge"].eq("left_only")].drop(columns="_merge")
        if not gaps.empty:
            gaps["first_industry_effective_from"] = gaps["symbol"].map(first_effective)
            gaps["reason"] = "interval_gap"
            gaps.loc[
                gaps["first_industry_effective_from"].isna(), "reason"
            ] = "instrument_absent_from_industry_source"
            gaps.loc[
                gaps["first_industry_effective_from"].notna()
                & gaps["date"].lt(gaps["first_industry_effective_from"]),
                "reason",
            ] = "before_first_industry_effective_date"
            gaps["prediction_file"] = file.name
            gap_frames.append(gaps)
    missing_symbols = sorted(prediction_symbols - covered_symbols)
    gap_frame = pd.concat(gap_frames, ignore_index=True) if gap_frames else pd.DataFrame(
        columns=[
            "date", "symbol", "first_industry_effective_from", "reason",
            "prediction_file",
        ]
    )
    audit = {
        "status": "complete",
        "path": str(path.resolve()),
        "prediction_files": len(files),
        "prediction_rows": int(total_rows),
        "covered_prediction_rows": int(covered_rows),
        "row_coverage": covered_rows / total_rows if total_rows else None,
        "prediction_symbols": len(prediction_symbols),
        "covered_prediction_symbols": len(covered_symbols),
        "symbol_coverage": len(covered_symbols) / len(prediction_symbols)
        if prediction_symbols else None,
        "missing_symbols": missing_symbols,
        "uncovered_rows_by_reason": {
            str(reason): int(count)
            for reason, count in gap_frame["reason"].value_counts().items()
        },
        "uncovered_symbols": int(gap_frame["symbol"].nunique()),
    }
    return audit, gap_frame


def audit_prediction_coverage(history: pd.DataFrame, path: Path) -> dict:
    """Compatibility wrapper used by tests and downstream callers."""
    return prediction_coverage(history, path)[0]


def main() -> int:
    args = parse_args()
    if not args.use_system_proxy:
        os.environ["NO_PROXY"] = "*"
        os.environ["no_proxy"] = "*"
    fetched_at = pd.Timestamp(datetime.now(timezone.utc))
    payload = args.source_file.read_bytes() if args.source_file else download_source()
    source_hash = sha256(payload)
    snapshot_date = fetched_at.tz_convert("Asia/Shanghai").strftime("%Y%m%d")
    output = args.output.resolve()
    raw_dir = output / "raw"
    raw_path = raw_dir / f"StockClassifyUse_stock_{snapshot_date}_{source_hash[:12]}.xls"
    atomic_bytes(payload, raw_path)

    raw = read_source(payload)
    history = normalize_history(raw)
    quality = validate_history(history, fetched_at.tz_localize(None))
    current = (
        history.sort_values(["symbol", "effective_from", "source_update_time"])
        .groupby("symbol", sort=False)
        .tail(1)
        .drop(columns="effective_to")
        .reset_index(drop=True)
    )
    atomic_parquet(raw, output / "sw_stock_industry_history_raw.parquet")
    atomic_parquet(history, output / "sw_l1_membership_intervals.parquet")
    atomic_parquet(current, output / "sw_l1_membership_latest.parquet")
    current.to_csv(output / "sw_l1_membership_latest.csv", index=False, encoding="utf-8-sig")

    research_history = build_research_symbol_history(history)
    atomic_parquet(
        research_history, output / "sw_l1_membership_intervals_research_symbols.parquet"
    )
    aliases = pd.DataFrame(SECURITY_CODE_ALIASES)
    aliases.to_csv(output / "verified_security_code_aliases.csv", index=False, encoding="utf-8-sig")
    coverage, coverage_gaps = prediction_coverage(research_history, args.predictions)
    atomic_parquet(coverage_gaps, output / "prediction_industry_coverage_gaps.parquet")
    report = {
        "status": "complete",
        "fetched_at_utc": fetched_at.isoformat(),
        "source_url": SOURCE_URL,
        "source_sha256": source_hash,
        "raw_snapshot": str(raw_path),
        "normalized_intervals": str(output / "sw_l1_membership_intervals.parquet"),
        "research_symbol_intervals": str(
            output / "sw_l1_membership_intervals_research_symbols.parquet"
        ),
        "latest_membership": str(output / "sw_l1_membership_latest.parquet"),
        "version_boundaries": {
            "SW2014": "2014-02-21",
            "SW2021": "2021-07-30",
        },
        "quality": quality,
        "prediction_coverage": coverage,
        "verified_security_code_aliases": len(SECURITY_CODE_ALIASES),
        "research_caveats": [
            "effective_from is the classification effective date; source_update_time is metadata, not a backtest availability date",
            "the official workbook is a current historical reconstruction and may contain retrospective corrections",
            "classification changes are applied on effective_from; a live system should refresh before each rebalance",
        ],
    }
    atomic_json(report, output / "audit.json")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
