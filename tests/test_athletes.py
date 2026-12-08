"""Athlete sheets: every number on the page comes from `build`, so pin them on a tiny field."""
from datetime import UTC, datetime

import polars as pl

from copilot.export.athletes import Tables, _measure, _rank, build
from copilot.predict.data import History
from copilot.predict.model import AthleteRating, Params, Ratings

NOW = datetime(2026, 12, 7, tzinfo=UTC)
A, B, C = "BTAAA", "BTBBB", "BTCCC"


def _world():
    races = pl.DataFrame({
        "race_id": ["R1", "R2"], "season": ["2627", "2627"], "event_id": ["E1", "E1"],
        "discipline": ["SP", "SP"], "category": ["SW", "SW"], "km": ["7.5", "7.5"],
        "start": [datetime(2026, 11, 28, 12, tzinfo=UTC), datetime(2026, 12, 4, 12, tzinfo=UTC)],
        "final": [True, True], "positions": ["PS", "PS"], "nr_shootings": [2, 2],
        "penalty_seconds": [0, 0],
    })
    rows = [  # race, athlete, rank, points
        ("R1", A, 1, 90), ("R1", B, 2, 75), ("R1", C, 3, 60),
        ("R2", A, 2, 75), ("R2", B, 1, 90), ("R2", C, None, None),
    ]
    entries = pl.DataFrame({
        "race_id": [r[0] for r in rows], "ibu_id": [r[1] for r in rows],
        "name": [f"NAME {r[1]}" for r in rows], "nat": ["FRA"] * 6, "bib": ["1"] * 6,
        "rank": [r[2] for r in rows], "irm": [None, None, None, None, None, "DNS"],
        "wc_points": [r[3] for r in rows], "is_start_list": [False] * 6,
        "gap_s": [0.0] * 6, "started": [True, True, True, True, True, False],
        "finished": [r[2] is not None for r in rows],
    }, schema_overrides={"irm": pl.String, "rank": pl.Int64, "wc_points": pl.Int64})
    bouts = pl.DataFrame({
        "race_id": ["R1", "R1", "R2", "R2"], "ibu_id": [A] * 4, "bout": [1, 2, 1, 2],
        "position": ["P", "S", "P", "S"], "misses": [0, 1, 0, 2],
    })
    empty = pl.DataFrame({"race_id": [], "ibu_id": []}, schema={"race_id": pl.String, "ibu_id": pl.String})
    h = History(races, entries, empty, empty, bouts, empty)
    shots = pl.DataFrame([
        {"race_id": race, "ibu_id": A, "bout": bout, "shot_nr": n, "hit": hit, "interval_s": 12.0 if n == 1 else 2.0}
        for race, bout, hits in (("R1", 1, "11111"), ("R1", 2, "11110"), ("R2", 1, "11111"), ("R2", 2, "01110"))
        for n, hit in enumerate((c == "1" for c in hits), start=1)
    ])
    t = Tables(
        results=pl.DataFrame({"race_id": ["R1", "R2"], "entity": [A, A], "is_team": [False, False],
                              "shootings": ["0+1", "0+2"], "behind_s": [0.0, 12.5], "total_s": [1200.0, 1212.5]}),
        events=pl.DataFrame({"event_id": ["E1"], "name": ["Testville"]}),
        analytics=pl.DataFrame({"race_id": ["R1", "R2"], "entity": [A, A], "metric": ["CRST", "CRST"], "rank": [3, 5]}),
        shots=shots,
        live_bouts=pl.DataFrame({"race_id": ["R1"], "ibu_id": [A], "bout": [1], "shooting_time_s": [25.0]}),
    )
    avg = AthleteRating(0.0, 10, 0.0, 0.85, 0.80, 500)
    ratings = Ratings(
        as_of="2026-12-07", params=Params(), newcomer=avg,
        athletes={A: AthleteRating(-0.02, 10, -3.0, 0.92, 0.80, 500),
                  B: AthleteRating(0.0, 10, 0.0, 0.85, 0.88, 500),
                  C: AthleteRating(0.03, 10, 4.0, 0.80, 0.70, 500)},
        ski_sd={}, ski_slope={}, ski_ref_s={}, range_ref_s={}, range_sd_s=3.0, penalty_s={}, kappa=100.0,
    )
    return h, t, ratings


def test_rank_shares_ties_and_respects_direction():
    assert _rank({"a": 1.0, "b": 1.0, "c": 2.0}) == {"a": 1, "b": 1, "c": 3}
    assert _rank({"a": 90, "b": 75}, lower_is_better=False) == {"a": 1, "b": 2}
    assert _measure({"a": 1.0}, "a", True, 1) is None  # a rank needs a field


def test_season_totals_and_world_cup_rank():
    index, sheets = build(*_world(), season="2627", now=NOW)
    by = {r["id"]: r for r in index}
    assert (by[A]["points"], by[B]["points"], by[C]["points"]) == (165, 165, 60)
    assert by[A]["wc_rank"] == by[B]["wc_rank"] == 1 and by[C]["wc_rank"] == 3
    assert by[C]["races"] == 1                      # the DNS does not count as a start
    assert (by[A]["wins"], by[A]["podiums"], by[A]["best"]) == (1, 2, 1)
    assert sheets[A]["field"] == 3


def test_levels_are_relative_to_the_field():
    _, sheets = build(*_world(), season="2627", now=NOW)
    a = sheets[A]
    assert a["ski"]["rank"] == 1 and a["ski"]["of"] == 3 and a["ski"]["value"] < 0 == a["ski"]["median"]
    assert a["range"]["value"] == -3.0 and sheets[C]["range"]["rank"] == 3
    assert a["shooting"]["prone"]["estimate"]["rank"] == 1
    assert a["shooting"]["standing"]["estimate"]["rank"] == 2   # B shoots better standing


def test_shooting_counts_and_shot_by_shot():
    _, sheets = build(*_world(), season="2627", now=NOW)
    s = sheets[A]["shooting"]
    assert s["prone"]["season"] == {"hits": 10, "shots": 10}
    assert s["standing"]["season"] == {"hits": 7, "shots": 10}
    assert [x["hits"] for x in s["standing"]["by_shot"]] == [1, 2, 2, 2, 0]
    assert all(x["n"] == 2 for x in s["standing"]["by_shot"])
    assert s["prone"]["bout_s"] is None             # one bout is not enough to rank a tempo


def test_recent_races_newest_first_with_hits():
    _, sheets = build(*_world(), season="2627", now=NOW)
    r = sheets[A]["recent"]
    assert [x["race_id"] for x in r] == ["R2", "R1"]
    assert r[0]["hits"] == ["11111", "01110"] and r[0]["ski_rank"] == 5 and r[0]["behind"] == 12.5
    assert r[0]["venue"] == "Testville"


def test_relay_shooting_counts_every_round_fired():
    from copilot.export.athletes import relay_blocks
    from copilot.predict.relay import RelayHistory

    day = datetime(2026, 12, 6, 12, tzinfo=UTC)
    races = pl.DataFrame({"race_id": ["RL1", "RL0"], "season": ["2627", "2324"], "discipline": ["RL"] * 2,
                          "category": ["SW"] * 2, "km": ["4x6"] * 2,
                          "start": [day, datetime(2023, 12, 1, 12, tzinfo=UTC)], "final": [True, True]})
    teams = pl.DataFrame({"race_id": ["RL1"], "bib": ["1"], "nat": ["FRA"], "name": ["FRANCE"], "rank": [2],
                          "wc_points": [75]})
    legs = pl.DataFrame({"race_id": ["RL1", "RL0"], "bib": ["1", "1"], "nat": ["FRA", "FRA"], "leg": [3, 1],
                         "ibu_id": [A, A]})
    bouts = pl.DataFrame({"race_id": ["RL1", "RL1", "RL0"], "ibu_id": [A] * 3, "leg": [3, 3, 1],
                          "position": ["P", "S", "P"], "loops": [0, 1, 2], "spares": [0, 3, 3]})
    block = relay_blocks(RelayHistory(races, teams, legs, bouts), "2627", NOW, {"RL1": "Testville"})[A]
    assert (block["legs"], block["season_legs"]) == (1, 1)            # RL0 is older than two years
    assert block["prone"] == {"bouts": 1, "hits": 5, "shots": 5, "clean": 1, "spares": 0,
                              "with_loop": 0, "loops": 0}
    assert block["standing"]["hits"] == 4 and block["standing"]["shots"] == 8   # 5 rounds + 3 spares
    last = block["recent"][0]
    assert (last["race_id"], last["leg"], last["team_rank"], last["venue"]) == ("RL1", 3, 2, "Testville")
    assert last["bouts"] == [{"position": "P", "loops": 0, "spares": 0},
                             {"position": "S", "loops": 1, "spares": 3}]
