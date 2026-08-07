import csv
import io

from zbaa_tmax.download_ncei import (
    OUTPUT_FIELDS,
    extract_raw_report,
    normalize_row,
    resolve_isd_station,
)


def test_resolve_isd_station_by_icao_uses_latest_record():
    source = (
        '"USAF","WBAN","STATION NAME","CTRY","STATE","ICAO","LAT","LON","ELEV(M)","BEGIN","END"\n'
        '"123456","99999","OLD YAOQIANG","CH","","ZSJN","+36.8","+117.2","23","19900101","20000101"\n'
        '"579931","99999","YAOQIANG","CH","","ZSJN","+36.857","+117.216","23","20050617","20250824"\n'
    ).encode()

    selected = resolve_isd_station(source, "ZSJN")

    assert selected["ISD_STATION"] == "57993199999"
    assert selected["STATION NAME"] == "YAOQIANG"


def test_extract_raw_report_removes_ncei_prefix_and_trailing_equals():
    extracted = extract_raw_report(
        "MET054METAR ZSJN 010000Z 10002MPS CAVOK M00/M08 Q1022 NOSIG=",
        "ZSJN",
    )

    assert extracted == (
        "METAR",
        "METAR ZSJN 010000Z 10002MPS CAVOK M00/M08 Q1022 NOSIG",
    )


def test_normalize_ncei_row_matches_training_schema():
    row = {
        "STATION": "57993199999",
        "DATE": "2025-01-01T00:00:00",
        "SOURCE": "4",
        "REPORT_TYPE": "FM-15",
        "QUALITY_CONTROL": "V020",
        "TMP": "+0000,1",
        "DEW": "-0080,1",
        "SLP": "99999,9",
        "WND": "100,1,N,0020,1",
        "VIS": "009900,5,9,9",
        "REM": "MET054METAR ZSJN 010000Z 10002MPS CAVOK M00/M08 Q1022 NOSIG=",
    }

    normalized = normalize_row(row, "ZSJN")

    assert normalized is not None
    assert list(normalized) == OUTPUT_FIELDS
    assert normalized["source"] == "ncei_isd"
    assert normalized["station"] == "ZSJN"
    assert normalized["observed_at_utc"] == "2025-01-01T00:00:00Z"
    assert normalized["iem_report_type"] == "iem_routine"
    assert normalized["tmpf"] == "32.000"
    assert normalized["dwpf"] == "17.600"
    assert normalized["drct"] == "100.0"
    assert normalized["sknt"] != ""
    assert normalized["alti"] != ""
    assert normalized["metar"].startswith("METAR ZSJN")

    stream = io.StringIO()
    writer = csv.DictWriter(stream, fieldnames=OUTPUT_FIELDS)
    writer.writeheader()
    writer.writerow(normalized)
    assert "ncei_isd" in stream.getvalue()


def test_normalize_fm16_speci_keeps_legacy_special_feature():
    row = {
        "STATION": "57993199999",
        "DATE": "2025-07-01T08:19:00",
        "SOURCE": "4",
        "REPORT_TYPE": "FM-16",
        "QUALITY_CONTROL": "V020",
        "TMP": "+3210,1",
        "DEW": "+2300,1",
        "SLP": "+10060,1",
        "WND": "180,1,N,0030,1",
        "VIS": "010000,5,9,9",
        "REM": "MET080SPECI ZSJN 010819Z 18003MPS 9999 FEW030 32/23 Q1006=",
    }

    normalized = normalize_row(row, "ZSJN")

    assert normalized is not None
    assert normalized["iem_report_type"] == "iem_special"
    assert normalized["skyc1"] == "FEW"
    assert normalized["skyl1"] == "3000"
