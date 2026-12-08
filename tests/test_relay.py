import polars as pl

from copilot.export.relay import _bouts, team_legs


def _row(bib, leg, entity, total, behind, shootings):
    return {"bib": bib, "leg": leg, "entity": entity, "name": entity, "total_s": total,
            "behind_s": behind, "shootings": shootings}


RR = pl.DataFrame([
    _row("1", 0, "TEAM_A", 2050.0, 0.0, "0+1 0+2"),
    _row("1", 1, "A1", 1000.0, 10.0, "0+1 0+0"), _row("1", 2, "A2", 2050.0, 0.0, "0+0 0+2"),
    _row("2", 0, "TEAM_B", 2100.0, 50.0, "0+0 1+3"),
    _row("2", 1, "B1", 990.0, 0.0, "0+0 0+0"), _row("2", 2, "B2", 2100.0, 50.0, "0+0 1+3"),
    # lapped: stopped during the second leg
    _row("3", 0, "TEAM_C", None, None, None),
    _row("3", 1, "C1", 1300.0, 310.0, "2+3 0+1"), _row("3", 2, "C2", None, None, None),
], schema_overrides={"total_s": pl.Float64, "behind_s": pl.Float64})
AN = pl.DataFrame([
    {"entity": "A1", "leg": 1, "metric": "CRST", "value_s": 900.0},
    {"entity": "B1", "leg": 1, "metric": "CRST", "value_s": 880.0},
    {"entity": "A1", "leg": 1, "metric": "RNGT", "value_s": 60.0},
])


def test_bouts_reads_loops_and_spares():
    assert _bouts("0+1 2+3") == [{"loops": 0, "spares": 1}, {"loops": 2, "spares": 3}]
    assert _bouts(None) == []


def test_leg_time_is_the_difference_and_positions_follow_cumulative_time():
    legs = team_legs(RR, AN)
    a, b, c = legs["1"], legs["2"], legs["3"]
    assert [x["time"] for x in a] == [1000.0, 1050.0]
    assert [x["position"] for x in a] == [2, 1] and [x["position"] for x in b] == [1, 2]
    assert a[1]["time_rank"] == 1 and b[1]["time_rank"] == 2   # 1050 s against 1110 s
    assert a[0]["ski_rank"] == 2 and b[0]["ski_rank"] == 1 and a[1]["ski_rank"] is None
    assert b[1]["bouts"] == [{"loops": 0, "spares": 0}, {"loops": 1, "spares": 3}]
    # the lapped team keeps its first leg and has nothing after
    assert c[0]["position"] == 3 and c[1]["time"] is None and c[1]["position"] is None
