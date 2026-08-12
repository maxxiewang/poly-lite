"""Single source of truth for strategy research and production-like backtests."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any


PROTOCOL_PATH = Path(__file__).with_name("research_protocol.json")


def load_protocol(path: Path = PROTOCOL_PATH) -> dict[str, Any]:
    protocol = json.loads(path.read_text(encoding="utf-8"))
    weights = protocol["scorecard"]["weights"]
    if sum(weights.values()) != 100:
        raise ValueError("research protocol scorecard weights must total 100")
    if protocol["production_portfolio"]["topk"] <= 0:
        raise ValueError("production topk must be positive")
    if not protocol["universe"]["exclude_st_always"]:
        raise ValueError("project invariant violated: ST stocks must always be excluded")
    return protocol


PROTOCOL = load_protocol()
PRODUCTION = PROTOCOL["production_portfolio"]
BASELINE = PROTOCOL["model_baseline"]


def protocol_deviations(actual: dict[str, Any], expected: dict[str, Any]) -> list[str]:
    """Return stable, human-readable differences for fields present in expected."""
    deviations = []
    for key, expected_value in expected.items():
        actual_value = actual.get(key)
        if actual_value != expected_value:
            deviations.append(f"{key}: expected {expected_value!r}, got {actual_value!r}")
    return deviations


def enforce_protocol(deviations: list[str], allow_deviation: bool, experiment_kind: str) -> None:
    if deviations and not allow_deviation:
        details = "; ".join(deviations)
        raise SystemExit(
            f"{experiment_kind} violates frozen research protocol: {details}. "
            "Use --allow-protocol-deviation only for a clearly labelled diagnostic run."
        )


def protocol_record(deviations: list[str], experiment_kind: str) -> dict[str, Any]:
    return {
        "version": PROTOCOL["protocol_version"],
        "status": PROTOCOL["status"],
        "experiment_kind": experiment_kind,
        "compliant": not deviations,
        "deviations": deviations,
        "diagnostic_only": bool(deviations),
    }
