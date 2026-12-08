import json

import numpy as np

from copilot.predict.backtest import Row, _scores, report
from copilot.predict.model import AthleteRating, Params, Ratings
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
