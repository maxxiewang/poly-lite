from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow.dataset as pads


def load_date(run: Path, date: int) -> pd.DataFrame:
    dataset = pads.dataset(run / "prediction_parts", format="parquet")
    frame = dataset.to_table(
        columns=["date", "symbol", "score"], filter=pads.field("date") == date
    ).to_pandas()
    if frame.duplicated(["date", "symbol"]).any():
        raise ValueError(f"Duplicate prediction rows in {run}")
    return frame.sort_values("symbol", kind="stable").reset_index(drop=True)


def compare_scores(reference: pd.DataFrame, candidate: pd.DataFrame, top_n: int = 100) -> dict:
    merged = reference.merge(candidate, on=["date", "symbol"], suffixes=("_ref", "_new"))
    if merged.empty:
        raise ValueError("No overlapping prediction rows")
    differences = (merged["score_new"] - merged["score_ref"]).abs()
    reference_top = set(reference.nlargest(top_n, "score")["symbol"])
    candidate_top = set(candidate.nlargest(top_n, "score")["symbol"])
    return {
        "reference_rows": int(len(reference)),
        "candidate_rows": int(len(candidate)),
        "overlap_rows": int(len(merged)),
        "reference_only_rows": int(len(reference) - len(merged)),
        "candidate_only_rows": int(len(candidate) - len(merged)),
        "score_max_abs_difference": float(differences.max()),
        "score_mean_abs_difference": float(differences.mean()),
        "score_correlation": float(merged["score_ref"].corr(merged["score_new"])),
        "rank_correlation": float(
            merged["score_ref"].corr(merged["score_new"], method="spearman")
        ),
        f"top_{top_n}_overlap": int(len(reference_top & candidate_top)),
        f"top_{top_n}_jaccard": float(
            len(reference_top & candidate_top) / len(reference_top | candidate_top)
        ),
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Audit frozen incremental scores against a historical prediction date."
    )
    parser.add_argument("--reference-run", type=Path, required=True)
    parser.add_argument("--candidate-run", type=Path, required=True)
    parser.add_argument("--date", required=True)
    parser.add_argument("--top-n", type=int, default=100)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    date = int(pd.Timestamp(args.date).strftime("%Y%m%d"))
    audit = compare_scores(
        load_date(args.reference_run, date),
        load_date(args.candidate_run, date),
        args.top_n,
    )
    audit.update(
        {
            "status": "complete",
            "date": date,
            "reference_run": str(args.reference_run.resolve()),
            "candidate_run": str(args.candidate_run.resolve()),
        }
    )
    output = args.output or (args.candidate_run / f"reproduction_audit_{date}.json")
    output.write_text(json.dumps(audit, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(audit, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
