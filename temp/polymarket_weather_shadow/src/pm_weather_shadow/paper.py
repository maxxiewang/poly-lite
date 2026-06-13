from __future__ import annotations

import json
from dataclasses import asdict
from pathlib import Path

from .models import SwitchSignal


class PaperLogger:
    def __init__(self, data_dir: Path) -> None:
        data_dir.mkdir(parents=True, exist_ok=True)
        self.signals_path = data_dir / "signals.jsonl"

    def write_signal(self, signal: SwitchSignal) -> None:
        with self.signals_path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(asdict(signal), ensure_ascii=False, sort_keys=True) + "\n")

