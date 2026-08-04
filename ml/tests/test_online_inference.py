from zbaa_tmax.online_inference import (
    latest_revisions,
    parse_live_metar,
    round_half_up,
)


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
