import numpy as np

from copilot.game.facts import Draws, happens, market_id, odds, suggest


def _one(ranks, misses, totals, nats=None, started=None) -> Draws:
    k = len(ranks)
    return Draws(ids=[f"A{i}" for i in range(k)], nats=nats or ["FRA"] * k,
                 rank=np.array([ranks], float), misses=np.array([misses], float),
                 total=np.array([totals], float),
                 started=np.array(started if started is not None else [True] * k))


def test_official_result_settles_each_kind():
    inf = np.inf
    d = _one([1, 2, 3, inf, inf], [0, 1, 2, 0, 0], [100, 103, 110, inf, inf],
             nats=["NOR", "FRA", "FRA", "SWE", "ITA"], started=[True, True, True, True, False])
    assert happens(d, "win", {"a": "A0"})[0]
    assert happens(d, "podium", {"a": "A2"})[0] and not happens(d, "podium", {"a": "A3"})[0]
    assert happens(d, "clean", {"a": "A0"})[0]
    assert not happens(d, "clean", {"a": "A3"})[0]          # abandoned: not a clean race
    assert happens(d, "win", {"a": "A4"}) is None            # did not start: refunded
    assert happens(d, "ahead", {"a": "A1", "b": "A3"})[0]    # finished ahead of a DNF
    assert happens(d, "ahead", {"a": "A1", "b": "A4"}) is None
    assert happens(d, "nation_podium", {"nat": "FRA"})[0]
    assert not happens(d, "nation_podium", {"nat": "SWE"})[0]
    assert happens(d, "nation_podium", {"nat": "ITA"}) is None
    assert happens(d, "winner_clean", {})[0]
    assert happens(d, "margin_under", {"s": "5"})[0] and not happens(d, "margin_under", {"s": "2"})[0]


def test_odds_follow_the_model_with_a_margin_and_bounds():
    assert odds(0.5) == 1.84
    assert odds(0.99) == 1.05 and odds(0.001) == 50.0


def test_suggestions_are_priced_from_the_draws():
    rng = np.random.default_rng(0)
    n, k = 4000, 12
    total = rng.normal(np.linspace(0, 30, k), 15, size=(n, k)) + 1500
    d = Draws(ids=[f"A{i}" for i in range(k)], nats=["FRA", "NOR"] * 6,
              rank=total.argsort(1).argsort(1) + 1.0, misses=rng.integers(0, 3, (n, k)).astype(float),
              total=total, started=np.ones(k, bool))
    got = suggest(d, {f"A{i}": f"NAME{i} Given" for i in range(k)})
    win = {m["params"]["a"]: m for m in got if m["kind"] == "win"}
    assert win["A0"]["p_model"] > win["A5"]["p_model"] and win["A0"]["odds"] < win["A5"]["odds"]
    duels = [frozenset(m["params"].values()) for m in got if m["kind"] == "ahead"]
    assert len(duels) == len(set(duels))                     # never the same duel twice
    assert all(0.01 <= m["p_model"] <= 0.97 for m in got)
    assert market_id("R", "ahead", {"b": "X", "a": "Y"}) == "R:ahead:Y:X"
