"""Athlete ratings: ski speed, range time and hit rates, learned from past races only.

Three small statistical models, no LLM involved (the LLM never computes numbers):

* **Ski**: log(course time) = race effect + athlete effect + noise. The two-way fit removes
  the effect of the course, the snow and the field (a mass start only has the top 30).
* **Range**: seconds per range visit = race effect + athlete effect + noise.
* **Shooting**: hit rate per athlete and position (prone / standing), Beta-Binomial with
  recency weights. Misses cluster within a bout (a gust, a bad rhythm), so a bout's hit rate
  is itself drawn from a Beta distribution whose concentration `kappa` is estimated from data.

Every average is weighted by recency (exponential half-life) and shrunk towards the level of
a newcomer, so an athlete with two races is not rated like one with a hundred.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime

import numpy as np
import polars as pl

from .data import SHOTS_PER_BOUT, History

DAY_S = 86400.0


@dataclass(frozen=True)
class Params:
    """Tuned on the 2024-25 season only (log-loss); 2025-26 and 2026-27 are the test set."""

    ski_half_life_d: float = 180.0
    range_half_life_d: float = 365.0
    shoot_half_life_d: float = 730.0
    ski_prior_races: float = 1.0      # shrinkage strength, in full-weight races
    range_prior_races: float = 3.0
    shoot_prior_shots: float = 30.0   # shrinkage strength, in shots
    noise_scale: float = 0.8          # multiplies the race-day ski noise


@dataclass
class AthleteRating:
    ski: float               # log ski time vs. an average World Cup field (negative = faster)
    ski_races: float         # effective number of races behind the estimate
    range_s: float           # seconds per range visit vs. average
    p_prone: float           # probability of hitting one target, prone
    p_standing: float
    shots: float             # effective number of shots behind the hit rates


@dataclass
class Ratings:
    as_of: str
    params: Params
    athletes: dict[str, AthleteRating]
    newcomer: AthleteRating
    ski_sd: dict[str, float]          # race-day noise on log ski time, per discipline
    ski_slope: dict[str, float]       # mass start / pursuit compress ski gaps (drafting)
    ski_ref_s: dict[str, float]       # typical ski time, per "discipline/category"
    range_ref_s: dict[str, float]     # typical seconds per range visit, per discipline
    range_sd_s: float                 # race-day noise on one range visit
    penalty_s: dict[str, float]       # cost of one miss, per "discipline/category"
    kappa: float                      # concentration of the bout-level hit rate
    names: dict[str, str] = field(default_factory=dict)

    def can_predict(self, discipline: str, category: str) -> bool:
        key = f"{discipline}/{category}"
        return key in self.ski_ref_s and key in self.penalty_s and discipline in self.range_ref_s

    def get(self, ibu_id: str) -> AthleteRating:
        return self.athletes.get(ibu_id, self.newcomer)

    def to_json(self) -> dict:
        d = asdict(self)
        d["params"] = asdict(self.params)
        return d


def _weights(df: pl.DataFrame, races: pl.DataFrame, as_of: datetime, half_life: float) -> np.ndarray:
    start = df.join(races.select("race_id", "start"), on="race_id", how="left")["start"]
    age_d = (as_of - start).dt.total_seconds().to_numpy() / DAY_S
    return 0.5 ** (np.maximum(age_d, 0.0) / half_life)


def _codes(s: pl.Series) -> tuple[np.ndarray, list[str]]:
    uniq = s.unique(maintain_order=True).to_list()
    idx = s.replace_strict(uniq, list(range(len(uniq))), return_dtype=pl.Int64)
    return idx.to_numpy(), uniq


def _two_way(df: pl.DataFrame, y_col: str, w: np.ndarray, prior: float,
             target: float = 0.0, iters: int = 12):
    """Weighted alternating fit of y = race + athlete, athletes shrunk towards `target`."""
    y = df[y_col].to_numpy().astype(float)
    a_idx, a_ids = _codes(df["ibu_id"])
    r_idx, r_ids = _codes(df["race_id"])
    na, nr = len(a_ids), len(r_ids)
    a = np.full(na, target)
    wsum_a = np.bincount(a_idx, w, na)
    cnt_r = np.bincount(r_idx, minlength=nr)
    for _ in range(iters):
        race = np.bincount(r_idx, y - a[a_idx], nr) / np.maximum(cnt_r, 1)
        a = (np.bincount(a_idx, w * (y - race[r_idx]), na) + prior * target) / (wsum_a + prior)
    resid = y - race[r_idx] - a[a_idx]
    return dict(zip(a_ids, a)), dict(zip(a_ids, wsum_a)), dict(zip(r_ids, race)), resid, a_idx, a


def _first_races(df: pl.DataFrame, races: pl.DataFrame, n: int = 3) -> pl.DataFrame:
    return (df.join(races.select("race_id", "start"), on="race_id")
              .sort("start").group_by("ibu_id", maintain_order=True).head(n))


def fit(h: History, as_of: datetime, p: Params = Params()) -> Ratings:
    races = h.races.with_columns(key=pl.col("discipline") + "/" + pl.col("category"))
    disc_of = dict(zip(races["race_id"], races["discipline"]))

    # --- ski ---------------------------------------------------------------------------
    w = _weights(h.ski, races, as_of, p.ski_half_life_d)
    _, _, race0, *_ = _two_way(h.ski, "log_ski", w, prior=0.0, iters=8)
    first = _first_races(h.ski, races)
    newbie_ski = float(np.mean([y - race0[r] for r, y in zip(first["race_id"], first["log_ski"])]))
    ski, ski_n, race_eff, resid, a_idx, a_vec = _two_way(
        h.ski, "log_ski", w, prior=p.ski_prior_races, target=newbie_ski)
    discs = np.array([disc_of[r] for r in h.ski["race_id"]], dtype=object)
    ski_sd, ski_slope = {}, {}
    for d in np.unique(discs):
        m = discs == d
        rel = resid[m] + a_vec[a_idx[m]]          # y - race effect
        x = a_vec[a_idx[m]] - np.average(a_vec[a_idx[m]], weights=w[m])
        slope = float(np.sum(w[m] * x * rel) / max(np.sum(w[m] * x * x), 1e-12))
        ski_slope[d] = slope
        ski_sd[d] = float(np.sqrt(np.average(resid[m] ** 2, weights=w[m]))) * p.noise_scale
    # In-sample slopes are inflated by shrinkage; keep only how much each format compresses
    # gaps relative to the sprint (drafting in pursuit and mass start).
    base = ski_slope.get("SP", 1.0)
    ski_slope = {d: float(np.clip(v / base, 0.5, 1.0)) for d, v in ski_slope.items()}
    ski_sd = {str(d): v for d, v in ski_sd.items()}
    ref = (pl.DataFrame({"race_id": list(race_eff), "eff": list(race_eff.values())})
           .join(races.select("race_id", "key", "start"), on="race_id")
           .sort("start").group_by("key").tail(12)
           .group_by("key").agg(pl.col("eff").median().exp()))
    ski_ref_s = dict(zip(ref["key"], ref["eff"]))

    # --- range ---------------------------------------------------------------------------
    w = _weights(h.range_, races, as_of, p.range_half_life_d)
    _, _, rrace0, *_ = _two_way(h.range_, "per_bout_s", w, prior=0.0, iters=8)
    first = _first_races(h.range_, races)
    newbie_rng = float(np.mean([y - rrace0[r] for r, y in zip(first["race_id"], first["per_bout_s"])]))
    rng, _, rrace, rresid, *_ = _two_way(
        h.range_, "per_bout_s", w, prior=p.range_prior_races, target=newbie_rng)
    range_sd_s = float(np.sqrt(np.average(rresid ** 2, weights=w)))
    rr = (pl.DataFrame({"race_id": list(rrace), "eff": list(rrace.values())})
          .join(races.select("race_id", "discipline"), on="race_id")
          .group_by("discipline").agg(pl.col("eff").median()))
    range_ref_s = dict(zip(rr["discipline"], rr["eff"]))

    # --- shooting -------------------------------------------------------------------------
    b = h.bouts.with_columns(w=_weights(h.bouts, races, as_of, p.shoot_half_life_d))
    b = b.with_columns(hits=(SHOTS_PER_BOUT - pl.col("misses")) * pl.col("w"),
                       shots=SHOTS_PER_BOUT * pl.col("w"))
    first = _first_races(h.bouts.select("race_id", "ibu_id").unique(), races)
    fb = b.join(first.select("race_id", "ibu_id"), on=["race_id", "ibu_id"])
    newbie_p = {pos: float(1 - g["misses"].sum() / (SHOTS_PER_BOUT * len(g)))
                for (pos,), g in fb.group_by("position")}
    agg = b.group_by("ibu_id", "position").agg(pl.col("hits").sum(), pl.col("shots").sum())
    n0 = p.shoot_prior_shots
    agg = agg.with_columns(
        p=(pl.col("hits") + n0 * pl.col("position").replace_strict(newbie_p, return_dtype=pl.Float64))
        / (pl.col("shots") + n0))
    phat = {(i, pos): v for i, pos, v in zip(agg["ibu_id"], agg["position"], agg["p"])}
    shots_n = agg.group_by("ibu_id").agg(pl.col("shots").sum())
    shots_n = dict(zip(shots_n["ibu_id"], shots_n["shots"]))
    # Over-dispersion of misses within a bout -> Beta-Binomial concentration (method of moments).
    pb = np.array([phat[(i, pos)] for i, pos in zip(b["ibu_id"], b["position"])])
    x, wb, n = b["misses"].to_numpy(), b["w"].to_numpy(), SHOTS_PER_BOUT
    ratio = np.sum(wb * (x - n * (1 - pb)) ** 2) / np.sum(wb * n * pb * (1 - pb))
    kappa = float(np.clip((n - 1) / max(ratio - 1, 1e-3) - 1, 2.0, 500.0))

    # --- cost of a miss (penalty loop or minute), per discipline/category -----------------
    t = h.times.join(races.select("race_id", "key"), on="race_id")
    penalty_s = {}
    for (key,), g in t.group_by("key"):
        y = (g["total_s"] - g["gap_s"] - g["ski_s"] - g["range_s"]).to_numpy()
        X = np.c_[np.ones(len(g)), g["misses"].to_numpy()]
        penalty_s[key] = float(np.linalg.lstsq(X, y, rcond=None)[0][1])

    ids = set(ski) | set(rng) | {i for i, _ in phat}
    newcomer = AthleteRating(newbie_ski, 0.0, newbie_rng, newbie_p.get("P", 0.8),
                             newbie_p.get("S", 0.75), 0.0)
    athletes = {
        i: AthleteRating(
            ski=float(ski.get(i, newbie_ski)), ski_races=float(ski_n.get(i, 0.0)),
            range_s=float(rng.get(i, newbie_rng)),
            p_prone=float(phat.get((i, "P"), newcomer.p_prone)),
            p_standing=float(phat.get((i, "S"), newcomer.p_standing)),
            shots=float(shots_n.get(i, 0.0)),
        )
        for i in ids
    }
    return Ratings(
        as_of=as_of.isoformat(), params=p, athletes=athletes, newcomer=newcomer,
        ski_sd=ski_sd, ski_slope=ski_slope, ski_ref_s=ski_ref_s, range_ref_s=range_ref_s,
        range_sd_s=range_sd_s, penalty_s=penalty_s, kappa=kappa,
    )
