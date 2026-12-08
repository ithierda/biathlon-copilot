import json
from datetime import UTC, datetime

import numpy as np
import polars as pl

from copilot.predict.backtest import Row, _scores, report
from copilot.predict.model import AthleteRating, Params, Ratings
from copilot.predict.relay import (
    RelayHistory,
    RelayParams,
    RelaySpec,
    _shoot,
    lineups,
    simulate_relay,
)
from copilot.predict.run import _write_if_changed
from copilot.predict.simulate import RaceSpec, simulate


def _ratings(**athletes: AthleteRating) -> Ratings:
    avg = AthleteRating(0.0, 10, 0.0, 0.85, 0.80, 500)
    return Ratings(
        as_of="2026-12-01", params=Params(), athletes={"avg": avg, **athletes}, newcomer=avg,
        ski_sd={"SP": 0.02, "PU": 0.02}, ski_slope={"SP": 1.0, "PU": 0.8},
        ski_ref_s={"SP/SM": 1400.0, "PU/SM": 1700.0}, range_ref_s={"SP": 50.0, "PU": 50.0},
        range_sd_s=3.0, penalty_s={"SP/SM": 25.0, "PU/SM": 25.0}, kappa=100.0,
    )


def test_probabilities_are_consistent_and_reproducible():
    r = _ratings()
    spec = RaceSpec("SP", "SM", "PS", [("avg", 0.0), ("x", 0.0), ("y", 0.0)])
    a, b = simulate(r, spec, n=2000, seed=1), simulate(r, spec, n=2000, seed=1)
    assert np.array_equal(a.rank, b.rank)
    s = a.summary()
    assert abs(sum(x["p_win"] for x in s) - 1) < 1e-9
    assert all(x["p_win"] <= x["p_podium"] <= x["p_top10"] for x in s)


def test_faster_skier_and_better_shooter_win_more():
    fast = AthleteRating(-0.04, 10, 0.0, 0.85, 0.80, 500)
    sharp = AthleteRating(0.0, 10, 0.0, 0.99, 0.99, 500)
    r = _ratings(fast=fast, sharp=sharp)
    s = {x["ibu_id"]: x for x in simulate(
        r, RaceSpec("SP", "SM", "PS", [("avg", 0), ("fast", 0), ("sharp", 0)]), n=4000).summary()}
    assert s["fast"]["p_win"] > s["avg"]["p_win"]
    assert s["sharp"]["p_win"] > s["avg"]["p_win"]
    assert s["sharp"]["misses_mean"] < s["avg"]["misses_mean"]


def test_pursuit_start_gap_counts():
    r = _ratings(twin=AthleteRating(0.0, 10, 0.0, 0.85, 0.80, 500))
    s = {x["ibu_id"]: x for x in simulate(
        r, RaceSpec("PU", "SM", "PPSS", [("avg", 0.0), ("twin", 60.0)]), n=4000).summary()}
    assert s["avg"]["p_win"] > 0.7  # same athlete, 60 s ahead


def test_scores():
    y = np.array([1.0, 0.0, 0.0])
    assert _scores(y, y)["brier"] == 0
    assert _scores(np.full(3, 0.5), y)["brier"] == 0.25


def test_baseline_learns_from_reference_seasons():
    # one scored season where rank 1 never wins; in the reference seasons it always does
    scored = [Row("a", "2425", "SP", "x", 2, {"win": 0.5}, 1.0),
              Row("a", "2425", "SP", "y", 1, {"win": 0.5}, 2.0)]
    ref = [Row(f"r{k}", "2324", "SP", i, rk, {}, float(rk))
           for k in range(20) for i, rk in (("x", 1), ("y", 2))]
    alone = report(scored, {"win": 1})["targets"]["win"]["all"]["baseline"]["brier"]
    helped = report(scored, {"win": 1}, ref)["targets"]["win"]["all"]["baseline"]["brier"]
    assert alone < 0.2    # in-sample: the baseline has seen the answer
    assert helped > 0.8   # learned elsewhere: it backs rank 1, which loses here


def test_no_rewrite_when_only_timestamp_changes(tmp_path):
    p = tmp_path / "f.json"
    assert _write_if_changed(p, {"a": 1, "generated_at": "t1"})
    assert not _write_if_changed(p, {"a": 1, "generated_at": "t2"})
    assert json.loads(p.read_text())["generated_at"] == "t1"
    assert _write_if_changed(p, {"a": 2, "generated_at": "t3"})


def _relay_params() -> RelayParams:
    return RelayParams(
        ski_ref_s={f"RL/7.5/M/{leg}": 1100.0 for leg in (1, 2)}, ski_slope={"RL/1": 0.7, "RL/2": 1.0},
        ski_sd={"RL": 0.015}, range_ref_s={"RL": 100.0}, range_sd_s={"RL": 5.0},
        spare_s={"RL": 9.0}, loop_s={"RL": 26.0}, const_s={"RL": 10.0},
        shift={"P": -0.2, "S": -0.3}, kappa=60.0, n_relays=40)


def test_relay_bout_rules():
    rng = np.random.default_rng(0)
    used, left = _shoot(np.ones(1000), rng)
    assert used.sum() == 0 and left.sum() == 0     # clean bout: no spare, no loop
    used, left = _shoot(np.zeros(1000), rng)
    assert (used == 3).all() and (left == 5).all()  # 3 spares at most, 5 targets standing
    used, left = _shoot(np.full(20000, 0.8), rng)
    assert ((left > 0) <= (used == 3)).all()        # a loop only after the three spares


def test_relay_better_team_wins_more_and_is_reproducible():
    fast = AthleteRating(-0.03, 20, -2.0, 0.92, 0.88, 800)
    r = _ratings(BTAAA1x=fast, BTAAA1y=fast)
    spec = RelaySpec("RL", "7.5", [("1", ["BTAAA1x", "BTAAA1y"]), ("2", ["BTBBB1x", "BTBBB1y"]),
                                   ("3", ["BTCCC1x", "BTCCC1y"])])
    a, b = (simulate_relay(r, _relay_params(), spec, n=4000, seed=3) for _ in range(2))
    assert np.array_equal(a.rank, b.rank)
    win = (a.rank == 1).mean(axis=0)
    assert abs(win.sum() - 1) < 1e-9 and win[0] > 0.6 and abs(win[1] - win[2]) < 0.05
    assert (np.diff(a.leg_total, axis=2) > 0).all()  # cumulative time grows leg after leg
    assert np.allclose(a.leg_total[:, :, -1], a.total)


def test_relay_needs_a_known_format():
    spec = RelaySpec("SR", "6", [("1", ["BTAAA1x", "BTAAA2y"])])
    assert simulate_relay(_ratings(), _relay_params(), spec, n=10) is None


def _relay_history(with_start_list: bool) -> tuple[RelayHistory, dict]:
    nats = [f"N{k:02d}" for k in range(9)]
    day = lambda d: datetime(2026, 12, d, tzinfo=UTC)
    races = pl.DataFrame({"race_id": ["old", "new"], "season": ["2627"] * 2, "discipline": ["RL"] * 2,
                          "category": ["SM"] * 2, "km": ["4x7.5"] * 2, "start": [day(1), day(8)],
                          "final": [True, False]})
    def rows(race: str, suffix: str) -> list[dict]:
        return [{"race_id": race, "bib": str(b + 1), "nat": n, "leg": leg, "ibu_id": f"BT{n}1{leg}{suffix}",
                 "name": f"{n} {leg}"} for b, n in enumerate(nats) for leg in (1, 2)]
    legs = rows("old", "a") + (rows("new", "b") if with_start_list else [])
    teams = [{"race_id": r, "bib": str(b + 1), "nat": n, "name": n, "rank": None, "wc_points": None}
             for r in ("old", "new") for b, n in enumerate(nats)]
    rh = RelayHistory(races, pl.DataFrame(teams), pl.DataFrame(legs), pl.DataFrame())
    return rh, races.row(1, named=True)


def test_relay_lineups_official_then_provisional():
    rh, race = _relay_history(with_start_list=True)
    spec, _, _, taken_from = lineups(rh, race)
    assert taken_from is None and spec.teams[0] == ("N00", ["BTN0011b", "BTN0012b"])
    rh, race = _relay_history(with_start_list=False)
    spec, _, legs, taken_from = lineups(rh, race)   # no start list: the last relay of the same kind
    assert taken_from == "old" and len(spec.teams) == 9
    assert spec.teams[0] == ("N00", ["BTN0011a", "BTN0012a"]) and set(legs["race_id"]) == {"old"}
    assert lineups(rh, {**race, "category": "SW"}) is None   # never raced in that format
