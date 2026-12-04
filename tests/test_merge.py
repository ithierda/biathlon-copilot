import polars as pl

from copilot.collect.warehouse import merge_table


def test_merge_table_replaces_only_given_seasons():
    old = pl.DataFrame({"race_id": ["BT2526A", "BT2627A"], "v": [1, 2]})
    new = pl.DataFrame({"race_id": ["BT2627A", "BT2627B"], "v": [3, 4]})
    out = merge_table(old, new, {"2627"}).sort("race_id")
    assert out.to_dicts() == [{"race_id": "BT2526A", "v": 1}, {"race_id": "BT2627A", "v": 3},
                              {"race_id": "BT2627B", "v": 4}]


def test_merge_table_keeps_other_seasons_when_nothing_new():
    old = pl.DataFrame({"race_id": ["BT2526A", "BT2627A"], "v": [1, 2]})
    out = merge_table(old, pl.DataFrame(), {"2627"})
    assert out["race_id"].to_list() == ["BT2526A"]


def test_merge_table_by_key_for_athletes():
    old = pl.DataFrame({"ibu_id": ["a", "b"], "nat": ["FRA", "NOR"]})
    new = pl.DataFrame({"ibu_id": ["b", "c"], "nat": ["SWE", "ITA"]})
    out = merge_table(old, new, {"2627"}, key="ibu_id").sort("ibu_id")
    assert out["nat"].to_list() == ["FRA", "SWE", "ITA"]
