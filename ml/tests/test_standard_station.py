from zbaa_tmax.package_station import hour_range_tag
from zbaa_tmax.train_standard_station import range_tag


def test_station_hour_range_is_dynamic_and_consecutive():
    assert range_tag(list(range(7, 20))) == "07_19"
    assert hour_range_tag(list(range(7, 16))) == "07_15"
