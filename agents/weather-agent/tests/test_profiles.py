from weather_agent.profiles import StationProfileRepository


def test_profiles_capture_distinct_station_knowledge() -> None:
    repository = StationProfileRepository()

    zbaa = repository.load("ZBAA")
    zhhh = repository.load("zhhh")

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
