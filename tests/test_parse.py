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
