import itertools

import numpy as np

from copilot.predict.live import Athlete, RaceLive, at_progress, frame, moments
from copilot.predict.model import AthleteRating, Params, Ratings

T0 = 1_800_000_000.0


def _ratings() -> Ratings:
    avg = AthleteRating(0.0, 10, 0.0, 0.85, 0.80, 500)
    return Ratings(as_of="2026-12-01", params=Params(), athletes={}, newcomer=avg,
                   ski_sd={"SP": 0.02}, ski_slope={"SP": 1.0}, ski_ref_s={"SP/SW": 1200.0},
                   range_ref_s={"SP": 30.0}, range_sd_s=3.0, penalty_s={"SP/SW": 25.0}, kappa=100.0)


def _athlete(i: str, start: float, misses: list[int], speed: float = 1.0) -> Athlete:
    # 3 loops of 400 s x speed, 30 s per range visit, a 25 s loop per miss, run after leaving
    t, arrive, leave = start, [], []
    for m in misses:
        t += 400 * speed
        arrive.append(t)
        t += 30
        leave.append(t)
        t += 25 * m
    t += 400 * speed
    return Athlete(i, f"NAME {i}", "FRA", 0.0, start, t - start, None, arrive, leave, misses, [30.0] * len(misses))


def _race(*athletes: Athlete) -> RaceLive:
    ranked = sorted(athletes, key=lambda a: a.total)
    for k, a in enumerate(ranked):
        a.rank = k + 1
    return RaceLive("R", "2627", "SP", "SW", "PS", T0, list(athletes))


def test_before_the_start_equal_athletes_share_the_win():
    rl = _race(_athlete("a", T0, [0, 0]), _athlete("b", T0 + 30, [0, 0]), _athlete("c", T0 + 60, [0, 0]))
    f = frame(rl, _ratings(), T0 - 10, n=6000)
    assert abs(f.p_win.sum() - 1) < 1e-9 and np.all(np.abs(f.p_win - 1 / 3) < 0.04)


def test_misses_already_shot_cost_the_win():
    rl = _race(_athlete("a", T0, [0, 0]), _athlete("b", T0, [3, 0]))
    f = frame(rl, _ratings(), T0 + 431, n=4000)   # both just left the first range
    assert f.p_win[0] > 0.9                         # 3 loops = 75 s behind, with 2 loops to go


def test_penalty_loop_counted_once():
    # same pace, b missed once at the first bout; seen from the second range, b is 25 s behind
    rl = _race(_athlete("a", T0, [0, 0]), _athlete("b", T0, [1, 0]))
    mid = frame(rl, _ratings(), T0 + 860, n=4000)   # both have arrived at the second range
    end = frame(rl, _ratings(), T0 + 2000, n=10)    # both finished: the official order
    assert mid.p_win[0] > 0.8 and end.p_win[0] == 1.0 and end.p_win[1] == 0.0


def test_a_slow_day_slows_those_not_started_too():
    # 30 athletes ski 15 % slower than the model (snow); the last one starts later, not started yet
    def race(speed: float) -> RaceLive:
        early = [_athlete(str(i), T0, [0, 0], speed=speed) for i in range(30)]
        return _race(*early, _athlete("late", T0 + 900, [0, 0], speed=speed))
    t = T0 + 1.15 * 400 + 1     # the early ones are at the range either way
    slow = frame(race(1.15), _ratings(), t, n=2000).total_mean[-1]
    normal = frame(race(1.0), _ratings(), t, n=2000).total_mean[-1]
    assert slow - normal > 0.08 * 1200


def test_moments_and_progress_follow_the_clock():
    rl = _race(_athlete("a", T0, [0, 0]), _athlete("b", T0 + 30, [1, 0]))
    ms = moments(rl, step=15)
    assert ms == sorted(ms) and all(b - a >= 15 for a, b in itertools.pairwise(ms))
    assert at_progress(rl, 0) < T0 < at_progress(rl, 0.5) < at_progress(rl, 0.9)
