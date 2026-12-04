from copilot.collect.parse import parse_rank, parse_shootings, parse_time


def test_parse_time():
    assert parse_time("1:11:17.9") == 4277.9
    assert parse_time("20:11.9") == 1211.9
    assert parse_time("+5:25.8") == 325.8
    assert parse_time("44.9") == 44.9
    assert parse_time("0.0") == 0.0
    assert parse_time("DNS") is None
    assert parse_time(None) is None


def test_parse_rank_handles_ties():
    assert parse_rank("=17") == 17
    assert parse_rank("3") == 3
    assert parse_rank(None) is None


def test_individual_shootings():
    bouts = parse_shootings("1+0+2+0", "PPSS", relay=False)
    assert [b.misses for b in bouts] == [1, 0, 2, 0]
    assert [b.position for b in bouts] == ["P", "P", "S", "S"]
    assert all(b.spares is None for b in bouts)


def test_relay_shootings_penalties_plus_spares():
    bouts = parse_shootings("0+1 1+3", "PS", relay=True)
    assert [(b.penalties, b.spares, b.misses) for b in bouts] == [(0, 1, 1), (1, 3, 4)]


def test_merge_table_replaces_only_given_seasons():
    import polars as pl

    from copilot.collect.warehouse import merge_table

    old = pl.DataFrame({"race_id": ["BT2526A", "BT2627A"], "v": [1, 2]})
    new = pl.DataFrame({"race_id": ["BT2627A", "BT2627B"], "v": [3, 4]})
    out = merge_table(old, new, {"2627"}).sort("race_id")
    assert out.to_dicts() == [{"race_id": "BT2526A", "v": 1}, {"race_id": "BT2627A", "v": 3},
                              {"race_id": "BT2627B", "v": 4}]


def test_merge_table_by_key_for_athletes():
    import polars as pl

    from copilot.collect.warehouse import merge_table

    old = pl.DataFrame({"ibu_id": ["a", "b"], "nat": ["FRA", "NOR"]})
    new = pl.DataFrame({"ibu_id": ["b", "c"], "nat": ["SWE", "ITA"]})
    out = merge_table(old, new, {"2627"}, key="ibu_id").sort("ibu_id")
    assert out["nat"].to_list() == ["FRA", "SWE", "ITA"]
