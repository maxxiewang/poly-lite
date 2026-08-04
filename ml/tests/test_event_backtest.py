from zbaa_tmax.event_backtest import event_kind, frozen_source_values


def test_half_hour_iem_special_is_not_classified_as_speci_candidate():
    scheduled = {0, 30}
    assert event_kind(0, scheduled) == "scheduled_00"
    assert event_kind(30, scheduled) == "scheduled_30"
    assert event_kind(37, scheduled) == "off_schedule_speci_candidate"


def test_frozen_qnh_uses_training_time_altimeter_precedence():
    event = {
        "tmpf": "30.2",
        "dwpf": "21.2",
        "relh": "69",
        "drct": "330",
        "sknt": "10",
        "gust": "",
        "vsby": "10",
        "alti": "30.47",
        "metar": "ZBAA 080400Z 33010MPS CAVOK M01/M21 Q1032 NOSIG",
        "wxcodes": "",
        "skyc1": "",
        "skyc2": "",
        "skyc3": "",
        "skyc4": "",
        "skyl1": "",
        "skyl2": "",
        "skyl3": "",
        "skyl4": "",
        "_temperature_c": -1.0,
    }

    values = frozen_source_values(event)

    assert values["qnh_hpa"] == "1031.8"
