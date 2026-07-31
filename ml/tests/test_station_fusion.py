import json
from pathlib import Path

import pandas as pd
import pytest

from zbaa_tmax.config import load_config
from zbaa_tmax.train_station_fusion import preflight


ROOT = Path(__file__).resolve().parents[1]


def test_zspd_fusion_preflight_has_strict_splits_and_no_taf_leakage():
    config = load_config(ROOT / "configs" / "zspd.json")
    audit = preflight(config)

    assert audit["station"] == "ZSPD"
    assert audit["splits"]["train"]["end"] < (
        audit["splits"]["validation"]["start"]
    )
    assert audit["splits"]["validation"]["end"] < (
        audit["splits"]["test"]["start"]
    )
    assert audit["selected_taf_after_cutoff"] == 0
    assert audit["fallback_taf_after_cutoff"] == 0
    assert audit["taf_missing_fallback_tx_rows"] == 1


def test_preflight_rejects_post_cutoff_taf(tmp_path):
    payload = json.loads(
        (ROOT / "configs" / "zspd.json").read_text(encoding="utf-8")
    )
    source = pd.read_csv(ROOT / payload["data"]["taf_daily_12h_csv"])
    source.loc[0, "selected_taf_issued_utc"] = source.loc[
        0, "decision_time_utc"
    ]
    bad_taf = tmp_path / "bad_taf.csv"
    source.to_csv(bad_taf, index=False)
    payload["data"]["taf_daily_12h_csv"] = str(bad_taf)
    config_path = tmp_path / "configs" / "bad.json"
    config_path.parent.mkdir()
    payload["data"]["processed_csv"] = str(
        ROOT / payload["data"]["processed_csv"]
    )
    config_path.write_text(json.dumps(payload), encoding="utf-8")

    with pytest.raises(ValueError, match="post-cutoff"):
        preflight(load_config(config_path))
