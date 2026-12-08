"""Backtest: replay past races, predicting each one with only the data available before it.

Compared with a naive baseline, the World Cup ranking: athletes are ranked by their World Cup
points over the previous 365 days, and a rank is turned into a probability using how often
that rank won, made the podium or the top 10 in *all the other* seasons of the history, scored
or not (no leakage, and enough races for the baseline to be a fair opponent).

Scores (lower is better): Brier score and log-loss for three events (win, podium, top 10),
plus a calibration table (announced probability vs. observed frequency).
"""

from __future__ import annotations

import itertools
import zlib
from dataclasses import dataclass
from datetime import timedelta

import numpy as np
import polars as pl

from .data import History
from .model import Params, fit
from .simulate import RaceSpec, simulate

TARGETS = {"win": 1, "podium": 3, "top10": 10}
EPS = 1e-4


def race_spec(h: History, race: dict) -> tuple[RaceSpec, pl.DataFrame]:
    e = h.entries.filter((pl.col("race_id") == race["race_id"]) & pl.col("started"))
    spec = RaceSpec(race["discipline"], race["category"], race["positions"],
                    list(zip(e["ibu_id"], e["gap_s"].to_list())))
    return spec, e


def wc_ranking(h: History, race: dict, ids: list[str]) -> np.ndarray:
    """Rank (1 = best) by World Cup points over the 365 days before the race."""
    past = h.races.filter((pl.col("start") < race["start"])
                          & (pl.col("start") >= race["start"] - timedelta(days=365)))
    pts = (h.entries.filter(pl.col("race_id").is_in(past["race_id"].implode()))
           .group_by("ibu_id").agg(pl.col("wc_points").fill_null(0).sum()))
    p = dict(zip(pts["ibu_id"], pts["wc_points"]))
    score = np.array([p.get(i, 0) for i in ids], dtype=float)
    # ties (e.g. 0 points) share the mean rank
    return pl.Series(-score).rank("average").to_numpy()


@dataclass
class Row:
    race_id: str
    season: str
    discipline: str
    ibu_id: str
    rank: int | None
    model: dict[str, float]
    wc_rank: float


def run(h: History, seasons: list[str], params: Params | None = None, n: int = 4000,
        log: bool = False) -> list[Row]:
    rows: list[Row] = []
    todo = h.races.filter(pl.col("final") & pl.col("season").is_in(seasons))
    for race in todo.iter_rows(named=True):
        spec, e = race_spec(h, race)
        if len(spec.entries) < 10:
            continue
        r = fit(h.before(race["start"]), race["start"], params or Params())
        if not r.can_predict(spec.discipline, spec.category):
            continue  # first race of its kind in the history (e.g. short individual)
        sim = simulate(r, spec, n=n, seed=zlib.crc32(race["race_id"].encode()))
        wc = wc_ranking(h, race, sim.ids)
        rank_of = dict(zip(e["ibu_id"], e["rank"]))
        for j, i in enumerate(sim.ids):
            rk = sim.rank[:, j]
            rows.append(Row(race["race_id"], race["season"], race["discipline"], i,
                            rank_of.get(i), {t: float((rk <= c).mean()) for t, c in TARGETS.items()},
                            float(wc[j])))
        if log:
            print(f"  {race['race_id']}  {len(spec.entries)} athletes")
    return rows


def reference_rows(h: History, seasons: list[str]) -> list[Row]:
    """Rows the baseline can learn from: real rank and World Cup rank, no model run (cheap).

    Scored seasons alone are too few: a single tuning season is in-sample, and a season that has
    just started gives the other test season a baseline learned on a handful of races."""
    rows: list[Row] = []
    todo = h.races.filter(pl.col("final") & pl.col("season").is_in(seasons))
    for race in todo.iter_rows(named=True):
        spec, e = race_spec(h, race)
        if len(spec.entries) < 10:
            continue
        ids = [i for i, _ in spec.entries]
        rank_of = dict(zip(e["ibu_id"], e["rank"]))
        rows += [Row(race["race_id"], race["season"], race["discipline"], i, rank_of.get(i), {},
                     float(w)) for i, w in zip(ids, wc_ranking(h, race, ids))]
    return rows


def _baseline(rows: list[Row], targets: dict[str, int] = TARGETS) -> list[dict[str, float]]:
    """P(event | WC rank), learned on the other seasons (leave-one-season-out)."""
    df = pl.DataFrame({
        "season": [r.season for r in rows],
        "b": [min(round(r.wc_rank), 60) for r in rows],
        **{t: [r.rank is not None and r.rank <= c for r in rows] for t, c in targets.items()},
    })
    out: list[dict[str, float]] = [{} for _ in rows]
    for s in df["season"].unique():
        train = df.filter(pl.col("season") != s)
        if train.is_empty():  # a single season: in-sample, which flatters the baseline
            train = df
        tab = train.group_by("b").agg([((pl.col(t).sum() + 0.1) / (pl.len() + 1)).alias(t)
                                       for t in targets])
        look = {b: row for b, *row in tab.iter_rows()}
        prior = {t: float(train[t].mean()) for t in targets}
        for j in np.flatnonzero((df["season"] == s).to_numpy()):
            b = df["b"][int(j)]
            out[j] = ({t: look[b][k] for k, t in enumerate(targets)} if b in look else prior)
    return out


def _scores(p: np.ndarray, y: np.ndarray) -> dict[str, float]:
    pc = np.clip(p, EPS, 1 - EPS)
    return {
        "brier": float(np.mean((p - y) ** 2)),
        "log_loss": float(-np.mean(y * np.log(pc) + (1 - y) * np.log(1 - pc))),
    }


def _calibration(p: np.ndarray, y: np.ndarray, bins=(0, .02, .05, .1, .2, .35, .5, .7, 1.01)):
    out = []
    for lo, hi in itertools.pairwise(bins):
        m = (p >= lo) & (p < hi)
        if m.sum():
            out.append({"from": lo, "to": min(hi, 1.0), "n": int(m.sum()),
                        "predicted": float(p[m].mean()), "observed": float(y[m].mean())})
    return out


def report(rows: list[Row], targets: dict[str, int] = TARGETS,
           reference: list[Row] | None = None) -> dict:
    """`reference`: rows of other seasons (rank and baseline rank only) that the baseline may
    learn from. Without them a short season is scored against a baseline learned on too little."""
    base = _baseline(rows + (reference or []), targets)[:len(rows)]
    res: dict = {"n_races": len({r.race_id for r in rows}), "n_rows": len(rows), "targets": {}}
    groups = {"all": np.ones(len(rows), bool)}
    for d in sorted({r.discipline for r in rows}):
        groups[d] = np.array([r.discipline == d for r in rows])
    for t, c in targets.items():
        y = np.array([r.rank is not None and r.rank <= c for r in rows], dtype=float)
        pm = np.array([r.model[t] for r in rows])
        pb = np.array([b[t] for b in base])
        tr = {}
        for g, m in groups.items():
            sm, sb = _scores(pm[m], y[m]), _scores(pb[m], y[m])
            tr[g] = {"model": sm, "baseline": sb, "n": int(m.sum()),
                     "brier_skill": 1 - sm["brier"] / sb["brier"]}
        tr["calibration"] = {"model": _calibration(pm, y), "baseline": _calibration(pb, y)}
        res["targets"][t] = tr
    return res
