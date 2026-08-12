"""Frozen definitions for the five-universe Alpha158 H20 comparison."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any


SPEC_PATH = Path(__file__).with_name("universe_comparison.json")


def load_universe_spec(path: Path = SPEC_PATH) -> dict[str, Any]:
    spec = json.loads(path.read_text(encoding="utf-8"))
    universes = spec["universes"]
    identifiers = [item["id"] for item in universes]
    if len(identifiers) != len(set(identifiers)):
        raise ValueError("universe identifiers must be unique")
    if len(universes) != 5:
        raise ValueError("the frozen comparison must contain exactly five universes")

    index_codes = spec["constituent_indices"]
    if set(index_codes.values()) != {"000300", "000905", "000852"}:
        raise ValueError("CSI 300/500/1000 index codes must remain fixed")
    if not spec["shared_eligibility"]["exclude_st_always"]:
        raise ValueError("project invariant violated: ST stocks must always be excluded")

    stress = [item for item in universes if item["role"] == "stress_only"]
    if len(stress) != 1 or stress[0].get("may_replace_primary_result", True):
        raise ValueError("exactly one non-promoting stress universe is required")
    return spec


UNIVERSE_SPEC = load_universe_spec()
UNIVERSES_BY_ID = {item["id"]: item for item in UNIVERSE_SPEC["universes"]}
