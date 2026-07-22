"""Project-local paths. Research data never touches the production database."""

from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATA_ROOT = PROJECT_ROOT / "data"
RAW_ROOT = DATA_ROOT / "raw"
CURATED_ROOT = DATA_ROOT / "curated"
MANIFEST_PATH = DATA_ROOT / "manifest.jsonl"


def ensure_data_dirs() -> None:
    RAW_ROOT.mkdir(parents=True, exist_ok=True)
    CURATED_ROOT.mkdir(parents=True, exist_ok=True)

