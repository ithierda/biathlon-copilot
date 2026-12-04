import json
from pathlib import Path

from copilot.collect.conditions import parse_course, parse_weather_block

FIX = Path(__file__).parent / "fixtures"


def load(name):
    return json.loads((FIX / f"{name}.json").read_text())


def test_weather_block_multiword_cells_2526():
    m = parse_weather_block(load("c82_2526_ost_women_sprint")["words"])
    assert [x.moment for x in m] == ["before_30", "start", "after_30", "end"]
    assert m[0].weather == "Light snow"
    assert m[1].weather == "Overcast"
    assert all(x.snow_condition == "Hard packed variable" for x in m)
    assert [x.snow_temp_c for x in m] == [-0.5, -0.7, -0.7, -0.7]
    assert [x.air_temp_c for x in m] == [-0.3, -0.6, -0.8, -0.6]
    assert [x.humidity_pct for x in m] == [88, 87, 88, 88]
    assert [(x.wind_dir, x.wind_ms) for x in m] == [("SW", 0.6), ("E", 0.9), ("NE", 0.5), ("E", 0.3)]


def test_weather_block_2223_format_is_stable():
    m = parse_weather_block(load("c82_2223_ann_men_sprint")["words"])
    assert [x.weather for x in m] == ["Overcast", "Overcast", "Light rain", "Light rain"]
    assert m[0].air_temp_c == 2.8 and m[3].wind_ms == 1.0


def test_course_info():
    c = parse_course(load("c82_2526_ost_women_sprint")["text"])
    assert (c.total_length_m, c.height_difference_m, c.max_climb_m, c.total_climb_m) == (
        7611, 29, 18, 273)
