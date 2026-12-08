"""Relay forecasts: each leg is simulated from the athlete's individual ratings, then summed.

    leg time = ski time + range time + spare rounds x cost of a spare + penalty loops x cost of a loop
    team time = sum of its legs

What a relay changes, all learned from past relays only (never from the race being predicted):

* **Shooting rules**: 5 targets, 5 rounds, then up to 3 spare rounds loaded by hand; a target
  still standing after that costs a penalty loop. Simulated shot by shot.
* **Shooting level**: athletes shoot faster and miss more in a relay than their individual hit
  rate says. A shift on the hit rate (per position) and a relay-specific concentration are
  fitted so that simulated spares and loops match the past relays.
* **Ski**: a typical ski time per discipline, distance, gender and leg; how much the format
  compresses gaps (packs in the first leg); race-day noise.

Not modelled: tactics, drafting within a leg, lapped teams being stopped, line-up changes.
"""

from __future__ import annotations

import zlib
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np
import polars as pl

from ..collect.warehouse import WAREHOUSE
from .model import Ratings

RELAYS = ("RL", "SR")
SHOTS, SPARES, VISITS = 5, 3, 2          # per bout, per bout, per leg (prone then standing)
TARGETS = {"win": 1, "podium": 3, "top6": 6}
MIN_PAST_RELAYS = 12                     # below that, nothing reliable to learn relay rules from


@dataclass
class RelayHistory:
    races: pl.DataFrame   # race_id, season, discipline, category, km, start, final
    teams: pl.DataFrame   # race_id, bib, nat, name, rank, wc_points
    legs: pl.DataFrame    # race_id, bib, nat, leg, ibu_id, name, gender, leg_s, ski_s, range_s, loops, spares
    bouts: pl.DataFrame   # race_id, ibu_id, leg, position, loops, spares

    def before(self, cutoff: datetime) -> RelayHistory:
        ids = self.races.filter(pl.col("final") & (pl.col("start") < cutoff))["race_id"]
        keep = pl.col("race_id").is_in(ids.implode())
        return RelayHistory(self.races.filter(keep), self.teams.filter(keep),
                            self.legs.filter(keep), self.bouts.filter(keep))


def load_relays(warehouse: Path = WAREHOUSE) -> RelayHistory:
    def t(name: str) -> pl.DataFrame:
        return pl.read_parquet(warehouse / f"{name}.parquet")

    races = (t("races").filter(pl.col("discipline").is_in(RELAYS))
             .with_columns(start=pl.col("start_time_utc").str.to_datetime(
                 "%Y-%m-%dT%H:%M:%SZ", time_zone="UTC"), final=pl.col("is_final"))
             .select("race_id", "season", "discipline", "category", "km", "start", "final")
             .sort("start"))
    ids = races["race_id"].implode()
    res = t("results").filter(pl.col("race_id").is_in(ids))
    teams = res.filter(pl.col("leg") == 0).select("race_id", "bib", "nat", "name", "rank", "wc_points")
    an = (t("analytics").filter(pl.col("race_id").is_in(ids) & (pl.col("leg") > 0)
                                & pl.col("metric").is_in(["CRST", "RNGT"]))
          .pivot(on="metric", index=["race_id", "entity", "leg"], values="value_s",
                 aggregate_function="first")
          .rename({"CRST": "ski_s", "RNGT": "range_s"}))
    bouts = (t("bouts").filter(pl.col("race_id").is_in(ids) & (pl.col("leg") > 0)
                               & pl.col("spares").is_not_null())
             .select("race_id", pl.col("entity").alias("ibu_id"), "leg", "position",
                     pl.col("penalties").alias("loops"), "spares"))
    per_leg = bouts.group_by("race_id", "ibu_id", "leg").agg(
        pl.col("loops").sum(), pl.col("spares").sum(), n_bouts=pl.len())
    legs = (res.filter(pl.col("leg") > 0).sort("race_id", "bib", "leg")
            .with_columns(leg_s=pl.col("total_s")
                          - pl.col("total_s").shift(1).over("race_id", "bib").fill_null(0.0))
            .join(an, left_on=["race_id", "entity", "leg"], right_on=["race_id", "entity", "leg"],
                  how="left")
            .select("race_id", "bib", "nat", "leg", pl.col("entity").alias("ibu_id"), "name",
                    # IBU ids carry the gender after the nation: BTFRA2... is a woman
                    pl.col("entity").str.slice(5, 1).replace_strict(
                        {"1": "M", "2": "W"}, default="M").alias("gender"),
                    "leg_s", "ski_s", "range_s")
            .join(per_leg.filter(pl.col("n_bouts") == VISITS).drop("n_bouts"),
                  on=["race_id", "ibu_id", "leg"], how="left"))
    return RelayHistory(races, teams, legs, bouts)


@dataclass
class RelayParams:
    ski_ref_s: dict[str, float]      # typical ski time, per "discipline/km/gender/leg"
    ski_slope: dict[str, float]      # per "discipline/leg": below 1 = gaps compressed (packs)
    ski_sd: dict[str, float]         # race-day noise on log ski time, per discipline
    range_ref_s: dict[str, float]    # seconds for the two range visits of a leg, per discipline
    range_sd_s: dict[str, float]
    spare_s: dict[str, float]        # cost of one spare round
    loop_s: dict[str, float]         # cost of one penalty loop
    const_s: dict[str, float]        # what is neither ski, range nor loops (exchange zone...)
    shift: dict[str, float]          # logit shift on the individual hit rate, per position
    kappa: float                     # concentration of the bout-level hit rate, in relays
    n_relays: int = 0
    fit_check: dict = field(default_factory=dict)

    def ski_key(self, discipline: str, km: str | None, gender: str, leg: int) -> str | None:
        for key in (f"{discipline}/{km}/{gender}/{leg}", f"{discipline}/*/{gender}/{leg}"):
            if key in self.ski_ref_s:
                return key
        return None


def _logit(p: np.ndarray) -> np.ndarray:
    p = np.clip(p, 1e-3, 1 - 1e-3)
    return np.log(p / (1 - p))


def _shoot(pb: np.ndarray, rng: np.random.Generator) -> tuple[np.ndarray, np.ndarray]:
    """One relay bout for each element of `pb` (hit rate of the bout): spares used, loops."""
    left = rng.binomial(SHOTS, 1 - pb)
    used = np.zeros(pb.shape, dtype=np.int64)
    for _ in range(SPARES):
        need = left > 0
        used += need
        left = left - (need & (rng.random(pb.shape) < pb))
    return used, left


def _fit_shooting(bouts: pl.DataFrame, r: Ratings, draws: int = 12) -> tuple[dict, float, dict]:
    """Shift and concentration that reproduce the spares and loops seen in past relays."""
    out_shift, best, check = {}, (np.inf, r.kappa), {}
    data = {}
    for pos in ("P", "S"):
        b = bouts.filter(pl.col("position") == pos)
        p = np.array([(r.get(i).p_prone if pos == "P" else r.get(i).p_standing)
                      for i in b["ibu_id"]])
        data[pos] = (_logit(p), b["spares"].to_numpy().mean(), b["loops"].to_numpy().mean())
    shifts = np.linspace(-0.9, 0.3, 13)
    for kappa in (15.0, 30.0, 60.0, 120.0, 240.0):
        err, sh, ck = 0.0, {}, {}
        for pos, (lg, spares, loops) in data.items():
            cand = []
            for s in shifts:
                rng = np.random.default_rng(7)  # common random numbers across candidates
                p = 1 / (1 + np.exp(-(lg + s)))
                pb = rng.beta(p * kappa, (1 - p) * kappa, size=(draws, len(p)))
                used, left = _shoot(pb, rng)
                e = ((used.mean() - spares) / spares) ** 2 + ((left.mean() - loops) / max(loops, 0.02)) ** 2
                cand.append((e, float(s), float(used.mean()), float(left.mean())))
            e, s, u, lf = min(cand)
            err += e
            sh[pos] = s
            ck[pos] = {"spares_seen": float(spares), "spares_sim": u, "loops_seen": float(loops), "loops_sim": lf}
        if err < best[0]:
            best, out_shift, check = (err, kappa), sh, ck
    return out_shift, best[1], check


def fit_relay(rh: RelayHistory, r: Ratings) -> RelayParams | None:
    """Relay-specific parameters, from finished relays in `rh` and individual ratings `r`."""
    n_relays = rh.races.filter(pl.col("final")).height
    if n_relays < MIN_PAST_RELAYS:
        return None
    legs = (rh.legs.join(rh.races.select("race_id", "discipline", "km", "start"), on="race_id")
            .filter(pl.col("ski_s") > 0))
    skill = np.array([r.get(i).ski for i in legs["ibu_id"]])
    off = np.array([r.get(i).range_s for i in legs["ibu_id"]])
    legs = legs.with_columns(skill=pl.Series(skill), off=pl.Series(off), y=pl.col("ski_s").log())
    grp = ["race_id", "leg", "gender"]
    legs = legs.with_columns(yc=pl.col("y") - pl.col("y").mean().over(grp),
                             xc=pl.col("skill") - pl.col("skill").mean().over(grp))
    ski_slope, ski_sd = {}, {}
    for (d, leg), g in legs.group_by("discipline", "leg"):
        x, y = g["xc"].to_numpy(), g["yc"].to_numpy()
        ski_slope[f"{d}/{leg}"] = float(np.clip(np.sum(x * y) / max(np.sum(x * x), 1e-12), 0.4, 1.1))
    legs = legs.with_columns(slope=(pl.col("discipline") + "/" + pl.col("leg").cast(pl.String))
                             .replace_strict(ski_slope, return_dtype=pl.Float64))
    legs = legs.with_columns(res=pl.col("yc") - pl.col("slope") * pl.col("xc"),
                             eff=pl.col("y") - pl.col("slope") * pl.col("skill"))
    for (d,), g in legs.group_by("discipline"):
        # robust: a fall or a broken pole is not race-day noise
        q = np.percentile(g["res"].to_numpy(), [16, 84])
        ski_sd[d] = float((q[1] - q[0]) / 2)
    eff = (legs.group_by("race_id", "discipline", "km", "gender", "leg", "start")
           .agg(pl.col("eff").mean()).sort("start"))
    ski_ref_s = {}
    for by, star in ((["discipline", "km", "gender", "leg"], False), (["discipline", "gender", "leg"], True)):
        for key, g in eff.group_by(by, maintain_order=True):
            k = f"{key[0]}/*/{key[1]}/{key[2]}" if star else f"{key[0]}/{key[1]}/{key[2]}/{key[3]}"
            ski_ref_s[k] = float(np.exp(g["eff"].tail(8).median()))

    full = legs.filter(pl.col("leg_s").is_not_null() & pl.col("range_s").is_not_null()
                       & pl.col("loops").is_not_null())
    range_ref_s, range_sd_s, spare_s, loop_s, const_s = {}, {}, {}, {}, {}
    for (d,), g in full.group_by("discipline"):
        y = (g["range_s"] - VISITS * g["off"]).to_numpy()
        X = np.c_[np.ones(len(g)), g["spares"].to_numpy(), g["loops"].to_numpy()]
        c = np.linalg.lstsq(X, y, rcond=None)[0]
        q = np.percentile(y - X @ c, [16, 84])
        range_ref_s[d], spare_s[d], range_sd_s[d] = float(c[0]), float(c[1]), float((q[1] - q[0]) / 2)
        y2 = (g["leg_s"] - g["ski_s"] - g["range_s"]).to_numpy()
        c2 = np.linalg.lstsq(X[:, [0, 2]], y2, rcond=None)[0]
        const_s[d], loop_s[d] = float(c2[0]), float(c2[1] + c[2])
    shift, kappa, check = _fit_shooting(rh.bouts, r)
    return RelayParams(ski_ref_s, ski_slope, ski_sd, range_ref_s, range_sd_s, spare_s, loop_s,
                       const_s, shift, kappa, n_relays, check)


@dataclass
class RelaySpec:
    discipline: str
    km: str | None
    teams: list[tuple[str, list[str]]]   # (team key, ibu ids in leg order)


@dataclass
class RelaySim:
    keys: list[str]
    total: np.ndarray    # (n, teams)
    rank: np.ndarray     # (n, teams), 1 = winner
    spares: np.ndarray   # (n, teams)
    loops: np.ndarray    # (n, teams)
    leg_total: np.ndarray  # (n, teams, legs) cumulative time at each exchange


def simulate_relay(r: Ratings, rp: RelayParams, spec: RelaySpec, n: int = 10000,
                   seed: int = 0) -> RelaySim | None:
    rng = np.random.default_rng(seed)
    d = spec.discipline
    n_legs = max(len(ids) for _, ids in spec.teams)
    k = len(spec.teams)
    cum = np.zeros((n, k, n_legs))
    spares_t, loops_t = np.zeros((n, k), dtype=np.int64), np.zeros((n, k), dtype=np.int64)
    total = np.zeros((n, k))
    for leg in range(1, n_legs + 1):
        ids = [t[1][leg - 1] for t in spec.teams]
        A = [r.get(i) for i in ids]
        gender = ["W" if i[5:6] == "2" else "M" for i in ids]
        keys = [rp.ski_key(d, spec.km, g, leg) for g in gender]
        if any(key is None for key in keys):
            return None
        ref = np.array([rp.ski_ref_s[key] for key in keys])
        skill = np.array([a.ski for a in A])
        ski = ref * np.exp(rp.ski_slope.get(f"{d}/{leg}", 1.0) * skill
                           + rp.ski_sd[d] * rng.standard_normal((n, k)))
        rng_off = np.array([a.range_s for a in A])
        t = ski + rp.range_ref_s[d] + VISITS * rng_off + rp.range_sd_s[d] * rng.standard_normal((n, k)) \
            + rp.const_s[d]
        for pos in ("P", "S"):
            p0 = np.array([a.p_prone if pos == "P" else a.p_standing for a in A])
            p = np.clip(1 / (1 + np.exp(-(_logit(p0) + rp.shift.get(pos, 0.0)))), 1e-3, 1 - 1e-3)
            pb = rng.beta(p * rp.kappa, (1 - p) * rp.kappa, size=(n, k))
            used, left = _shoot(pb, rng)
            spares_t += used
            loops_t += left
            t = t + rp.spare_s[d] * used + rp.loop_s[d] * left
        total = total + t
        cum[:, :, leg - 1] = total
    rank = total.argsort(axis=1).argsort(axis=1) + 1
    return RelaySim([t[0] for t in spec.teams], total, rank, spares_t, loops_t, cum)


def relay_spec(rh: RelayHistory, race: dict) -> tuple[RelaySpec, pl.DataFrame] | None:
    """Teams with a complete line-up, as listed for the race."""
    legs = rh.legs.filter(pl.col("race_id") == race["race_id"]).sort("bib", "leg")
    n_legs = legs["leg"].max()
    if n_legs is None:
        return None
    teams = []
    for (bib,), g in legs.group_by("bib", maintain_order=True):
        if g.height == n_legs:
            teams.append((bib, g["ibu_id"].to_list()))
    info = rh.teams.filter(pl.col("race_id") == race["race_id"])
    return RelaySpec(race["discipline"], race["km"], teams), info


MIN_TEAMS = 8


def lineups(rh: RelayHistory, race: dict) -> tuple[RelaySpec, pl.DataFrame, pl.DataFrame, str | None] | None:
    """Line-ups to simulate: (spec, teams, legs, race they were taken from or None if official).

    Before the start list is out, each nation is given the line-up of the last finished relay
    of the same kind (same athletes, same order). Teams are keyed by nation."""
    src = race
    got = relay_spec(rh, race)
    if got is None or len(got[0].teams) < MIN_TEAMS:
        last = rh.races.filter(pl.col("final") & (pl.col("start") < race["start"])
                               & (pl.col("discipline") == race["discipline"])
                               & (pl.col("category") == race["category"])).tail(1)
        if last.is_empty():
            return None
        src = last.row(0, named=True)
        got = relay_spec(rh, src)
        if got is None or len(got[0].teams) < MIN_TEAMS:
            return None
    spec, info = got
    nat = dict(zip(info["bib"], info["nat"]))
    spec = RelaySpec(race["discipline"], race["km"], [(nat[b], ids) for b, ids in spec.teams if b in nat])
    legs = rh.legs.filter(pl.col("race_id") == src["race_id"])
    return spec, info, legs, (None if src is race else src["race_id"])


def nation_form(rh: RelayHistory, race: dict, nats: list[str]) -> np.ndarray:
    """Naive baseline: rank (1 = best) of each nation by its relay results over the last 365 days
    in the same kind of relay. A nation's score is the mean share of teams it beat."""
    past = rh.races.filter(pl.col("final") & (pl.col("start") < race["start"])
                           & (pl.col("start") >= race["start"] - timedelta(days=365))
                           & (pl.col("discipline") == race["discipline"])
                           & (pl.col("category") == race["category"]))
    t = (rh.teams.filter(pl.col("race_id").is_in(past["race_id"].implode()) & pl.col("rank").is_not_null())
         .with_columns(beat=1 - (pl.col("rank") - 1) / pl.len().over("race_id")))
    # a nation absent from a relay scores 0 for it: divide by the number of relays, not of starts
    n_past = max(past.height, 1)
    s = dict(zip(*t.group_by("nat").agg(pl.col("beat").sum() / n_past).get_columns()))
    score = np.array([s.get(x, 0.0) for x in nats], dtype=float)
    return pl.Series(-score).rank("average").to_numpy()


def relay_reference_rows(rh: RelayHistory, seasons: list[str]) -> list:
    """Rows the baseline can learn from (real rank and nation-form rank), without the model."""
    from .backtest import Row

    rows = []
    for race in rh.races.filter(pl.col("final") & pl.col("season").is_in(seasons)).iter_rows(named=True):
        info = rh.teams.filter(pl.col("race_id") == race["race_id"])
        base = nation_form(rh, race, info["nat"].to_list())
        rows += [Row(race["race_id"], race["season"], race["discipline"], nat, rk, {}, float(b))
                 for nat, rk, b in zip(info["nat"], info["rank"], base)]
    return rows


def seed_of(race_id: str) -> int:
    return zlib.crc32(race_id.encode())


def run_relays(h, rh: RelayHistory, seasons: list[str], n: int = 4000, log: bool = False) -> list:
    """Backtest rows (same shape as the individual backtest): each relay is predicted with the
    individual ratings and the relay parameters known before its start, and its real line-ups."""
    from .backtest import Row
    from .model import fit

    rows = []
    todo = rh.races.filter(pl.col("final") & pl.col("season").is_in(seasons))
    for race in todo.iter_rows(named=True):
        got = relay_spec(rh, race)
        if got is None or len(got[0].teams) < 8:
            continue
        spec, info = got
        r = fit(h.before(race["start"]), race["start"])
        rp = fit_relay(rh.before(race["start"]), r)
        sim = rp and simulate_relay(r, rp, spec, n=n, seed=seed_of(race["race_id"]))
        if not sim:
            continue
        nat, rank = dict(zip(info["bib"], info["nat"])), dict(zip(info["bib"], info["rank"]))
        base = nation_form(rh, race, [nat[b] for b in sim.keys])
        for j, b in enumerate(sim.keys):
            rk = sim.rank[:, j]
            rows.append(Row(race["race_id"], race["season"], race["discipline"], nat[b], rank.get(b),
                            {t: float((rk <= c).mean()) for t, c in TARGETS.items()}, float(base[j])))
        if log:
            print(f"  {race['race_id']}  {len(spec.teams)} équipes")
    return rows
