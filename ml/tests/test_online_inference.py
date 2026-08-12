from zbaa_tmax.online_inference import (
    latest_revisions,
    online_weather_regimes,
    parse_live_metar,
    production_prediction_route,
    round_half_up,
)

import pandas as pd


def report(raw: str, report_id: int = 1):
    return {
        "id": report_id,
        "raw": raw,
        "reportType": "SPECI" if raw.startswith("SPECI") else "METAR",
        "observedAtUtc": "2025-07-10T04:37:00Z",
    }


def test_live_metar_parser_handles_speci_and_core_features():
    parsed = parse_live_metar(
        report(
            "SPECI ZBAA 100437Z 18004MPS 4000 -TSRA "
            "BKN020CB 26/23 Q1002 T02640231="
        )
    )

    assert parsed["_temperature_c"] == 26.4
    assert parsed["iem_report_type"] == "iem_special"
    assert parsed["wxcodes"] == "-TSRA"
    assert parsed["skyc1"] == "BKN"
    assert parsed["skyl1"] == "2000"


def test_latest_revision_replaces_same_observation_identity():
    original = report("METAR ZBAA 100437Z 18004MPS CAVOK 26/23 Q1002", 1)
    correction = report(
        "METAR COR ZBAA 100437Z 18004MPS CAVOK 27/23 Q1002", 2
    )
    correction["reportType"] = "METAR"

    selected = latest_revisions([original, correction])

    assert len(selected) == 1
    assert selected[0]["_temperature_c"] == 27.0


def test_market_rounding_is_half_up():
    assert round_half_up(21.49) == 21
    assert round_half_up(21.5) == 22


def test_zspd_production_route_switches_to_metar_after_noon():
    assert production_prediction_route("ZSPD", 12) == "taf_metar_fusion"
    assert production_prediction_route("ZSPD", 13) == "metar"
    assert production_prediction_route("ZSPD", 15) == "metar"
    assert production_prediction_route("ZBAA", 13) == "taf_metar_fusion"
    assert production_prediction_route("ZBAA", 14) == "metar"
    assert production_prediction_route("ZBAA", 15) == "metar"
    assert production_prediction_route(
        "LEMD", 18, {"production_route": "metar"}
    ) == "metar"
    assert production_prediction_route(
        "ZBAA", 15, {"production_route": "taf_metar_fusion"}
    ) == "taf_metar_fusion"


def test_online_weather_regimes_match_causal_audit_windows():
    frame = pd.DataFrame(
        {
            "has_precipitation": [0, 1, 0, 0, 0, 0],
            "has_thunderstorm": [1, 0, 0, 0, 0, 0],
            "has_snow": [0, 0, 0, 0, 0, 0],
            "relative_humidity_pct": [70, 70, 70, 70, 70, 82],
            "ceiling_ft": [5000, 5000, 5000, 5000, 5000, 1800],
            "cloud_cover_oktas": [6, 6, 6, 6, 6, 6],
        }
    )
    regimes = online_weather_regimes(
        frame,
        {
            "taf_has_precipitation": 1,
            "taf_has_thunderstorm": 1,
            "selected_taf_status": "AMD",
            "taf_revision_count_before_cutoff": 1,
        },
    )
    assert regimes["observed_precipitation_6h"] is True
    assert regimes["observed_thunderstorm_24h"] is True
    assert regimes["humid_80pct"] is True
    assert regimes["low_cloud_2000ft"] is True
    assert regimes["taf_amended_or_corrected"] is True
    assert regimes["clear_dry"] is False
