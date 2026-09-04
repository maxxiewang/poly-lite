from weather_agent.profiles import StationProfileRepository


def test_profiles_capture_distinct_station_knowledge() -> None:
    repository = StationProfileRepository()

    zbaa = repository.load("ZBAA")
    zhhh = repository.load("zhhh")
    zuuu = repository.load("zuuu")
    zuck = repository.load("zuck")
    zspd = repository.load("zspd")
    zsqd = repository.load("zsqd")
    rksi = repository.load("rksi")
    rkpk = repository.load("rkpk")
    uuww = repository.load("uuww")
    llbg = repository.load("llbg")
    fact = repository.load("fact")
    lemd = repository.load("lemd")
    kdal = repository.load("kdal")
    sbgr = repository.load("sbgr")
    saez = repository.load("saez")

    assert zbaa.policy_version == "zbaa-v9"
    assert zbaa.allowed_data_quality_statuses_by_group["satellite_region"] == [
        "CURRENT",
        "USABLE_WITH_FALLBACK",
    ]
    assert zbaa.decision_architecture == "scientific_threshold_debate"
    assert zhhh.decision_architecture == "scientific_threshold_debate"
    assert "satellite_region" in zbaa.minimum_evidence_groups
    assert "satellite_scene" in zbaa.minimum_evidence_groups
    assert zbaa.minimum_semantic_success_groups == ["satellite_scene"]
    assert "radiation_cloud" not in zbaa.minimum_evidence_groups
    assert "radiation_cloud" not in zbaa.minimum_evidence_products
    assert zbaa.minimum_evidence_products["surface_radiation"] == ["SWR"]
    assert zhhh.policy_version == "zhhh-v5"
    assert zbaa.polymarket_city_name == "Beijing"
    assert zhhh.polymarket_city_name == "Wuhan"
    assert zhhh.elevation_m == 33
    assert zhhh.satellite_provider == "himawari"
    assert zhhh.minimum_evidence_products["radiation_cloud"] == ["CLOT"]
    assert zhhh.minimum_evidence_products["surface_radiation"] == ["SWR"]
    assert zhhh.minimum_semantic_success_groups == ["satellite_scene"]
    assert "upstream_surface_network" not in zhhh.minimum_evidence_groups
    assert zbaa.climate_notes != zhhh.climate_notes
    assert "降水后地表湿度与蒸发冷却" in zhhh.priority_mechanisms
    assert zuuu.policy_version == "zuuu-v4"
    assert zuuu.decision_architecture == "scientific_threshold_debate"
    assert zuuu.polymarket_city_name == "Chengdu"
    assert zuuu.timezone == "Asia/Shanghai"
    assert zuuu.elevation_m == 494
    assert zuuu.satellite_provider == "himawari"
    assert zuuu.minimum_evidence_products["radiation_cloud"] == ["CLOT"]
    assert zuuu.minimum_evidence_products["surface_radiation"] == ["SWR"]
    assert zuuu.minimum_semantic_success_groups == ["satellite_scene"]
    assert "upstream_surface_network" not in zuuu.minimum_evidence_groups
    assert zuuu.climate_notes != zhhh.climate_notes
    assert "低云、雾霾和盆地逆温的消散时刻" in zuuu.priority_mechanisms
    assert zuck.policy_version == "zuck-v4"
    assert zuck.decision_architecture == "scientific_threshold_debate"
    assert zuck.polymarket_city_name == "Chongqing"
    assert zuck.timezone == "Asia/Shanghai"
    assert zuck.elevation_m == 416
    assert zuck.satellite_provider == "himawari"
    assert zuck.minimum_evidence_products["radiation_cloud"] == ["CLOT"]
    assert zuck.minimum_evidence_products["surface_radiation"] == ["SWR"]
    assert zuck.minimum_semantic_success_groups == ["satellite_scene"]
    assert "upstream_surface_network" not in zuck.minimum_evidence_groups
    assert zuck.climate_notes != zuuu.climate_notes
    assert "丘陵河谷风、边界层混合与局地热储存" in zuck.priority_mechanisms
    assert zspd.policy_version == "zspd-v2"
    assert zspd.decision_architecture == "scientific_threshold_debate"
    assert zspd.polymarket_city_name == "Shanghai"
    assert zspd.timezone == "Asia/Shanghai"
    assert zspd.elevation_m == 4
    assert zspd.satellite_provider == "himawari"
    assert zspd.minimum_evidence_products["surface_radiation"] == ["SWR"]
    assert "radiation_cloud" not in zspd.minimum_evidence_groups
    assert zspd.minimum_semantic_success_groups == ["satellite_scene"]
    assert "upstream_surface_network" not in zspd.minimum_evidence_groups
    assert "东海海风、海风锋到达及浦东—虹桥沿海内陆温差" not in zspd.priority_mechanisms
    assert zsqd.policy_version == "zsqd-v2"
    assert zsqd.decision_architecture == "scientific_threshold_debate"
    assert zsqd.polymarket_city_name == "Qingdao"
    assert zsqd.timezone == "Asia/Shanghai"
    assert zsqd.elevation_m == 2
    assert zsqd.satellite_provider == "himawari"
    assert zsqd.minimum_evidence_products["radiation_cloud"] == ["CLOT"]
    assert zsqd.minimum_evidence_products["surface_radiation"] == ["SWR"]
    assert zsqd.allow_clear_sky_clot_substitution
    assert zsqd.minimum_semantic_success_groups == ["satellite_scene"]
    assert "upstream_surface_network" not in zsqd.minimum_evidence_groups
    assert "黄海海风、海风锋与沿海冷湿平流" in zsqd.priority_mechanisms
    assert any("2021-08-12" in note for note in zsqd.climate_notes)
    assert rksi.policy_version == "rksi-v2"
    assert rksi.decision_architecture == "scientific_threshold_debate"
    assert rksi.polymarket_city_name == "Seoul"
    assert rksi.timezone == "Asia/Seoul"
    assert rksi.elevation_m == 7
    assert rksi.satellite_provider == "himawari"
    assert rksi.minimum_evidence_products["radiation_cloud"] == ["CLOT"]
    assert rksi.minimum_evidence_products["surface_radiation"] == ["SWR"]
    assert rksi.allow_clear_sky_clot_substitution
    assert rksi.minimum_semantic_success_groups == ["satellite_scene"]
    assert "upstream_surface_network" not in rksi.minimum_evidence_groups
    assert "黄海海洋边界层、海风环流与沿海雾" in rksi.priority_mechanisms
    assert rkpk.policy_version == "rkpk-v1"
    assert rkpk.decision_architecture == "scientific_threshold_debate"
    assert rkpk.polymarket_city_name == "Busan"
    assert rkpk.timezone == "Asia/Seoul"
    assert rkpk.elevation_m == 4
    assert rkpk.expected_peak_local_hour_median is None
    assert rkpk.satellite_provider == "himawari"
    assert rkpk.minimum_evidence_products["radiation_cloud"] == ["CLOT"]
    assert rkpk.minimum_evidence_products["surface_radiation"] == ["SWR"]
    assert rkpk.allow_clear_sky_clot_substitution
    assert rkpk.minimum_semantic_success_groups == ["satellite_scene"]
    assert "upstream_surface_network" not in rkpk.minimum_evidence_groups
    assert (
        "三面近山与南侧海洋开口下的地形风和海洋边界层"
        in rkpk.priority_mechanisms
    )
    assert uuww.policy_version == "uuww-v1"
    assert uuww.decision_architecture == "scientific_threshold_debate"
    assert uuww.polymarket_city_name == "Moscow"
    assert uuww.timezone == "Europe/Moscow"
    assert uuww.elevation_m == 209
    assert uuww.expected_peak_local_hour_median is None
    assert uuww.himawari_supported is False
    assert uuww.satellite_provider == "meteosat"
    assert "forecast_context" in uuww.minimum_evidence_groups
    assert "satellite_scene" in uuww.minimum_evidence_groups
    assert "radiation_cloud" not in uuww.minimum_evidence_groups
    assert uuww.minimum_semantic_success_groups == []
    assert uuww.conditional_semantic_success_groups == ["satellite_scene"]
    assert "upstream_surface_network" not in uuww.minimum_evidence_groups
    assert (
        "按季节区分太阳升温窗口与日落后平流增温窗口"
        in uuww.priority_mechanisms
    )
    assert llbg.policy_version == "llbg-v1"
    assert llbg.decision_architecture == "scientific_threshold_debate"
    assert llbg.polymarket_city_name == "Tel Aviv"
    assert llbg.timezone == "Asia/Jerusalem"
    assert llbg.elevation_m == 50
    assert llbg.expected_peak_local_hour_median == 12
    assert llbg.dry_heating_dewpoint_depression_c is None
    assert llbg.himawari_supported is False
    assert llbg.satellite_provider == "meteosat"
    assert "forecast_context" in llbg.minimum_evidence_groups
    assert "satellite_scene" in llbg.minimum_evidence_groups
    assert "radiation_cloud" not in llbg.minimum_evidence_groups
    assert llbg.minimum_semantic_success_groups == []
    assert llbg.conditional_semantic_success_groups == ["satellite_scene"]
    assert "upstream_surface_network" not in llbg.minimum_evidence_groups
    assert (
        "地中海海风到站、延迟及本站风温湿协同响应"
        in llbg.priority_mechanisms
    )
    assert fact.policy_version == "fact-v1"
    assert fact.decision_architecture == "scientific_threshold_debate"
    assert fact.polymarket_city_name == "Cape Town"
    assert fact.timezone == "Africa/Johannesburg"
    assert fact.elevation_m == 46
    assert fact.expected_peak_local_hour_median == 13
    assert fact.dry_heating_dewpoint_depression_c is None
    assert fact.himawari_supported is False
    assert fact.satellite_provider == "meteosat"
    assert "forecast_context" in fact.minimum_evidence_groups
    assert "satellite_scene" in fact.minimum_evidence_groups
    assert "radiation_cloud" not in fact.minimum_evidence_groups
    assert fact.minimum_semantic_success_groups == []
    assert fact.conditional_semantic_success_groups == ["satellite_scene"]
    assert "upstream_surface_network" not in fact.minimum_evidence_groups
    assert (
        "Cape Flats强南至东南风、海洋边界层与本站风温湿协同响应"
        in fact.priority_mechanisms
    )
    assert lemd.policy_version == "lemd-v6"
    assert lemd.decision_architecture == "scientific_threshold_debate"
    assert lemd.polymarket_city_name == "Madrid"
    assert lemd.timezone == "Europe/Madrid"
    assert lemd.elevation_m == 609
    assert lemd.expected_peak_local_hour_median == 16
    assert lemd.dry_heating_dewpoint_depression_c == 12
    assert lemd.wind_shift_watch_degrees == 45
    assert lemd.himawari_supported is False
    assert lemd.satellite_provider == "meteosat"
    assert "forecast_context" in lemd.minimum_evidence_groups
    assert "satellite_scene" in lemd.minimum_evidence_groups
    assert "radiation_cloud" not in lemd.minimum_evidence_groups
    assert lemd.minimum_semantic_success_groups == []
    assert lemd.conditional_semantic_success_groups == ["satellite_scene"]
    assert kdal.policy_version == "kdal-v4"
    assert kdal.decision_architecture == "scientific_threshold_debate"
    assert kdal.polymarket_city_name == "Dallas"
    assert kdal.timezone == "America/Chicago"
    assert kdal.expected_peak_local_hour_median == 16
    assert kdal.himawari_supported is False
    assert kdal.satellite_provider == "goes"
    assert kdal.radar_site == "KFWS"
    assert kdal.radar_range_km == 230
    assert "satellite_scene" in kdal.minimum_evidence_groups
    assert "radar_scene" in kdal.minimum_evidence_groups
    assert kdal.minimum_semantic_success_groups == []
    assert kdal.conditional_semantic_success_groups == [
        "satellite_scene",
        "radar_scene",
    ]
    assert sbgr.policy_version == "sbgr-v4"
    assert sbgr.decision_architecture == "scientific_threshold_debate"
    assert sbgr.polymarket_city_name == "Sao Paulo"
    assert sbgr.timezone == "America/Sao_Paulo"
    assert sbgr.elevation_m == 745
    assert sbgr.expected_peak_local_hour_median == 16
    assert sbgr.satellite_provider == "goes"
    assert sbgr.radar_site is None
    assert "satellite_scene" in sbgr.minimum_evidence_groups
    assert sbgr.conditional_semantic_success_groups == ["satellite_scene"]
    assert "upstream_surface_network" not in sbgr.minimum_evidence_groups
    assert saez.policy_version == "saez-v1"
    assert saez.decision_architecture == "scientific_threshold_debate"
    assert saez.polymarket_city_name == "Buenos Aires"
    assert saez.timezone == "America/Argentina/Buenos_Aires"
    assert saez.elevation_m == 20
    assert saez.expected_peak_local_hour_median is None
    assert saez.himawari_supported is False
    assert saez.satellite_provider == "goes"
    assert saez.radar_site is None
    assert "forecast_context" in saez.minimum_evidence_groups
    assert "satellite_scene" in saez.minimum_evidence_groups
    assert "radiation_cloud" not in saez.minimum_evidence_groups
    assert saez.minimum_semantic_success_groups == []
    assert saez.conditional_semantic_success_groups == ["satellite_scene"]
    assert "upstream_surface_network" not in saez.minimum_evidence_groups
    assert (
        "Río de la Plata海风锋及SAEZ本站风温湿协同响应"
        in saez.priority_mechanisms
    )
