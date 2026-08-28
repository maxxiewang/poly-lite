from weather_agent.profiles import StationProfileRepository


def test_profiles_capture_distinct_station_knowledge() -> None:
    repository = StationProfileRepository()

    zbaa = repository.load("ZBAA")
    zhhh = repository.load("zhhh")
    lemd = repository.load("lemd")

    assert zbaa.policy_version == "zbaa-v3"
    assert zbaa.minimum_evidence_products["radiation_cloud"] == ["CLOT"]
    assert zbaa.minimum_evidence_products["surface_radiation"] == ["SWR"]
    assert [airport.station for airport in zbaa.neighbor_airports] == [
        "ZBAD",
        "ZBTJ",
        "ZBSJ",
    ]
    assert zhhh.policy_version == "zhhh-v1"
    assert zbaa.climate_notes != zhhh.climate_notes
    assert "降水后地表湿度与蒸发冷却" in zhhh.priority_mechanisms
    assert lemd.policy_version == "lemd-v2"
    assert lemd.timezone == "Europe/Madrid"
    assert lemd.ncei_station_id == "08221099999"
    assert lemd.elevation_m == 609
    assert lemd.baseline_anchor_local_hour == 7
    assert lemd.expected_peak_local_hour_median == 16
    assert lemd.dry_heating_dewpoint_depression_c == 12
    assert lemd.wind_shift_watch_degrees == 45
    assert lemd.himawari_supported is False
    assert "forecast_context" in lemd.minimum_evidence_groups
    assert "radiation_cloud" not in lemd.minimum_evidence_groups
    assert [airport.station for airport in lemd.neighbor_airports] == [
        "LETO",
        "LEGT",
        "LECU",
    ]
