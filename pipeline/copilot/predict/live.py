"""Win probability during a race, replayed from the live timing of past races.

At any moment of a race each athlete is somewhere: not started yet, on a loop after the last
checkpoint passed (arrival at the range, departure from it), or finished. From that state the
rest of the race is simulated with the same pieces as the pre-race forecast (simulate.py):

* what is done is known: elapsed time at the last checkpoint, misses of the bouts already shot;
* what is left is drawn: remaining ski loops, range visits, shooting, penalties;
* today's conditions are read from the times so far: the median ratio of observed to expected
  elapsed time, over the athletes already timed, makes everyone's remaining race faster or
  slower (it applies to those not started yet too, which matters in interval starts);
* extra noise per remaining loop (`TAU`) was tried on the tuning season: once the conditions are
  read, the model's own race-day noise is enough, so it is 0.

A personal "form of the day" carried from the first loops to the next ones was tried and made
the tuning season worse (see D26), so it is not used.

Nothing about the race being replayed is used before the moment it is known: each frame only
sees the checkpoints whose clock time has passed.
"""

from __future__ import annotations

import itertools
import zlib
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import polars as pl

from ..collect.warehouse import WAREHOUSE
from ..whatif import TIME_PENALTY
from .data import SHOTS_PER_BOUT
from .model import Ratings

TIMED = ("SP", "PU", "MS", "IN", "SI")
TAU = 0.0            # extra log-sd per remaining loop: 0, 0.03, 0.06, 0.1 tried on 2024-25, 0 best
PRIOR_ATHLETES = 8   # the common form counts fully once ~this many athletes are timed


@dataclass
class Athlete:
    ibu_id: str
    name: str
    nat: str
    gap: float                      # start gap (pursuit), else 0
    start: float                    # own start, epoch seconds
    total: float | None             # official time from the race reference (None: DNF...)
    rank: int | None
    arrive: list[float | None]      # epoch seconds, per bout
    leave: list[float | None]
    misses: list[int | None]        # per bout
    range_s: list[float | None]     # seconds spent in the range, per bout

    def finish(self) -> float | None:
        return None if self.total is None else self.start + self.total - self.gap


@dataclass
class RaceLive:
    race_id: str
    season: str
    discipline: str
    category: str
    positions: str
    start: float                    # race start, epoch seconds
    athletes: list[Athlete] = field(default_factory=list)

    @property
    def end(self) -> float:
        f = [a.finish() for a in self.athletes if a.finish() is not None]
        return max(f) if f else self.start


def _ts(iso: str | None) -> float | None:
    return None if iso is None else datetime.fromisoformat(iso).timestamp()


def load_races(race_ids: list[str] | None = None, warehouse: Path = WAREHOUSE) -> dict[str, RaceLive]:
    """Live timing of finished individual races (only athletes who started)."""
    def t(name: str) -> pl.DataFrame:
        return pl.read_parquet(warehouse / f"{name}.parquet")

    races = t("races").filter(pl.col("is_final") & pl.col("discipline").is_in(TIMED))
    if race_ids is not None:
        races = races.filter(pl.col("race_id").is_in(race_ids))
    ids = races["race_id"].implode()
    res = t("results").filter(pl.col("race_id").is_in(ids) & ~pl.col("is_team") & (pl.col("leg") == 0)
                              & ~pl.col("irm").fill_null("").is_in(["DNS"]))
    lb = t("live_bouts").filter(pl.col("race_id").is_in(ids))
    bouts = {(r, i): g.sort("bout") for (r, i), g in lb.group_by("race_id", "ibu_id")}
    out = {}
    for race in races.iter_rows(named=True):
        start = _ts(race["start_time_utc"])
        rl = RaceLive(race["race_id"], race["season"], race["discipline"], race["category"],
                      race["shooting_positions"] or "", start)
        nb = len(rl.positions)
        for x in res.filter(pl.col("race_id") == race["race_id"]).iter_rows(named=True):
            b = bouts.get((race["race_id"], x["entity"]))
            gap = float(x["pursuit_start_gap_s"] or 0.0)
            own = (start + gap) if race["discipline"] == "PU" else (_ts(x["start_time_utc"]) or start)

            def col(name: str, scale: float = 1.0, b=b, nb=nb):
                vals = [None] * nb
                if b is not None:
                    for k, v in zip(b["bout"], b[name]):
                        if 1 <= k <= nb and v is not None:
                            vals[k - 1] = v / scale
                return vals
            arrive, leave = col("arrival_daytime_us", 1e6), col("departure_daytime_us", 1e6)
            rl.athletes.append(Athlete(
                x["entity"], x["name"], x["nat"], gap, own, x["total_s"], x["rank"], arrive, leave,
                [None if v is None else int(v) for v in col("missed")],
                [None if a is None or d is None else d - a for a, d in zip(arrive, leave)]))
        if rl.athletes and nb:
            out[rl.race_id] = rl
    return out


def coverage(rl: RaceLive) -> float:
    """Share of the range checkpoints that were timed (races with holes are not replayed)."""
    n = len(rl.athletes) * len(rl.positions)
    return sum(v is not None for a in rl.athletes for v in a.leave) / max(n, 1)


@dataclass
class Frame:
    t: float                         # epoch seconds
    p_win: np.ndarray                # per athlete, same order as RaceLive.athletes
    p_podium: np.ndarray
    rank_now: np.ndarray             # expected rank (median of the draws)
    total_mean: np.ndarray | None = None   # simulated final time, from the race reference
    total_sd: np.ndarray | None = None


def frame(rl: RaceLive, r: Ratings, t: float, n: int = 2000, tau: float = TAU,
          seed: int = 0) -> Frame:
    """Probabilities at clock time `t`, from what is known at `t` only."""
    rng = np.random.default_rng(seed)
    key = f"{rl.discipline}/{rl.category}"
    A = rl.athletes
    k, V = len(A), len(rl.positions)
    laps = V + 1
    pen = r.penalty_s[key]
    slope = r.ski_slope.get(rl.discipline, 1.0)
    sd = r.ski_sd.get(rl.discipline, 0.02)
    rate = [r.get(a.ibu_id) for a in A]
    exp_ski = np.array([r.ski_ref_s[key] * np.exp(slope * x.ski) for x in rate])
    visit = np.array([r.range_ref_s[rl.discipline] + x.range_s for x in rate])

    # ---- what each athlete has done by `t` --------------------------------------------
    done_t = np.zeros(k)          # own elapsed time at the last checkpoint passed
    bouts_done = np.zeros(k, int)  # bouts fully shot (misses known)
    at_range = np.zeros(k, bool)   # arrived at the next bout, not left yet
    finished = np.zeros(k, bool)
    ratio = np.full(k, np.nan)     # observed / expected elapsed time at the last checkpoint
    known_pen = np.zeros(k)
    time_penalty = rl.discipline in TIME_PENALTY
    for j, a in enumerate(A):
        f = a.finish()
        if f is not None and f <= t:
            finished[j], done_t[j] = True, a.total
            continue
        for b in range(V):
            if a.leave[b] is not None and a.leave[b] <= t:
                bouts_done[j], done_t[j] = b + 1, a.leave[b] - a.start
            elif a.arrive[b] is not None and a.arrive[b] <= t:
                at_range[j], done_t[j] = True, a.arrive[b] - a.start
                break
            else:
                break
        nb = bouts_done[j]
        shot = [m or 0 for m in a.misses[:nb]]
        if time_penalty:   # individual: penalties are added to the time, never run
            known_pen[j], run_pen = pen * sum(shot), 0.0
        else:              # loops: those of earlier bouts are already in the elapsed time
            run_pen = pen * sum(shot[:-1] if not at_range[j] else shot)
            known_pen[j] = pen * shot[-1] if nb and not at_range[j] else 0.0
        if nb or at_range[j]:   # same scale as the model: its ski and range times
            loops_done = nb + (1 if at_range[j] else 0)
            expected = exp_ski[j] * loops_done / laps + nb * visit[j] + run_pen
            ratio[j] = done_t[j] / expected

    timed = ~np.isnan(ratio)
    common = float(np.median(np.log(ratio[timed]))) if timed.any() else 0.0
    common *= timed.sum() / (timed.sum() + PRIOR_ATHLETES)

    # ---- the rest of the race, drawn ------------------------------------------------------
    loops_left = np.where(finished, 0, laps - bouts_done - at_range.astype(int))
    # race-day noise of the model, plus one independent draw per loop still to ski
    lap_sd = tau / np.sqrt(np.maximum(loops_left, 1))
    eps = np.sqrt(sd**2 + lap_sd**2) * rng.standard_normal((n, k))
    ski_left = exp_ski * np.exp(common + eps) * loops_left / laps
    visits_left = np.where(finished, 0, V - bouts_done)
    range_left = visits_left * visit * np.exp(common) + np.sqrt(visits_left) * r.range_sd_s * rng.standard_normal((n, k))
    misses_left = np.zeros((n, k))
    for b, pos in enumerate(rl.positions):
        todo = (~finished) & (bouts_done <= b)
        if not todo.any():
            continue
        p = np.clip(np.array([x.p_prone if pos == "P" else x.p_standing for x in rate]), 1e-3, 1 - 1e-3)
        pb = rng.beta(p * r.kappa, (1 - p) * r.kappa, size=(n, k))
        misses_left += np.where(todo, rng.binomial(SHOTS_PER_BOUT, 1 - pb), 0)
    gap = np.array([a.gap for a in A])
    elapsed_known = np.where(finished, 0.0, done_t + known_pen)
    started = np.array([a.start <= t for a in A])
    base = np.where(finished, np.array([a.total or 0 for a in A]),
                    np.where(started, gap + elapsed_known, gap))
    total = base + np.where(finished, 0, ski_left + range_left + pen * misses_left)
    rank = total.argsort(axis=1).argsort(axis=1) + 1
    return Frame(t, (rank == 1).mean(0), (rank <= 3).mean(0), np.median(rank, axis=0),
                 total.mean(0), total.std(0))


def seed_of(race_id: str, t: float) -> int:
    return zlib.crc32(f"{race_id}/{int(t)}".encode())


def moments(rl: RaceLive, step: float = 15.0) -> list[float]:
    """Clock times worth a frame: every checkpoint, merged within `step` seconds."""
    ev = sorted({x for a in rl.athletes for x in [*a.arrive, *a.leave, a.finish(), a.start]
                 if x is not None and rl.start - 1 <= x})
    out: list[float] = []
    for x in ev:
        if not out or x - out[-1] >= step:
            out.append(x)
    return out


# ---- evaluation --------------------------------------------------------------------------
PROGRESS = (0.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9)
CAL_BINS = (0.0, 0.05, 0.15, 0.35, 0.65, 0.9, 1.0001)


def at_progress(rl: RaceLive, q: float) -> float:
    """Clock time when a share `q` of all the race's checkpoints have been passed."""
    ev = sorted(x for a in rl.athletes for x in [*a.arrive, *a.leave, a.finish()] if x is not None)
    return rl.start - 1 if q <= 0 or not ev else ev[min(int(q * len(ev)), len(ev) - 1)]


def score(h, seasons: list[str], tau: float = TAU, n: int = 2000, min_coverage: float = 0.9,
          log: bool = False) -> dict:
    """Brier score of the win probability at each stage of the race, and calibration.

    Frames after the winner has crossed the line are left out: from then on the answer is known.
    `frozen` keeps the pre-race probabilities all along (what a forecast without live data says)."""
    from .model import fit

    races = load_races(h.races.filter(pl.col("season").is_in(seasons))["race_id"].to_list())
    by_q: dict[float, dict[str, list[float]]] = {q: {"live": [], "frozen": []} for q in PROGRESS}
    pairs: list[tuple[float, float]] = []
    n_races = 0
    for rid, rl in races.items():
        if coverage(rl) < min_coverage or not any(a.rank == 1 for a in rl.athletes):
            continue
        race = h.races.filter(pl.col("race_id") == rid).row(0, named=True)
        r = fit(h.before(race["start"]), race["start"])
        if not r.can_predict(rl.discipline, rl.category):
            continue
        y = np.array([a.rank == 1 for a in rl.athletes], dtype=float)
        win_t = min(a.finish() for a in rl.athletes if a.rank == 1)
        pre = None
        n_races += 1
        for q in PROGRESS:
            t = at_progress(rl, q)
            if t >= win_t:
                break
            f = frame(rl, r, t, n=n, tau=tau, seed=seed_of(rid, t))
            pre = f.p_win if pre is None else pre
            by_q[q]["live"].append(float(np.sum((f.p_win - y) ** 2)))
            by_q[q]["frozen"].append(float(np.sum((pre - y) ** 2)))
            pairs += list(zip(f.p_win.tolist(), y.tolist()))
        if log:
            print(f"  {rid}")
    p, y = (np.array(v) for v in zip(*pairs)) if pairs else (np.array([]), np.array([]))
    cal = []
    for lo, hi in itertools.pairwise(CAL_BINS):
        m = (p >= lo) & (p < hi)
        if m.sum():
            cal.append({"from": lo, "to": min(hi, 1.0), "n": int(m.sum()),
                        "predicted": float(p[m].mean()), "observed": float(y[m].mean())})
    stages = [{"progress": q, "races": len(v["live"]),
               "brier_live": float(np.mean(v["live"])), "brier_frozen": float(np.mean(v["frozen"]))}
              for q, v in by_q.items() if v["live"]]
    return {"seasons": seasons, "tau": tau, "n_races": n_races, "stages": stages, "calibration": cal,
            "brier_live": float(np.mean([x for v in by_q.values() for x in v["live"]])),
            "brier_frozen": float(np.mean([x for v in by_q.values() for x in v["frozen"]]))}


# ---- export for the site -----------------------------------------------------------------
MODEL_VERSION = "course-rejouee/2"
SHOWN_MIN_P = 0.02    # an athlete gets a curve once their chance of winning reaches 2 %


def replay(h, rl: RaceLive, n: int = 2000, tau: float = TAU) -> dict | None:
    """Every frame of one race, for the replay page. Times are seconds from the race start."""
    from .model import fit

    race = h.races.filter(pl.col("race_id") == rl.race_id).row(0, named=True)
    r = fit(h.before(race["start"]), race["start"])
    if not r.can_predict(rl.discipline, rl.category):
        return None
    frames = [frame(rl, r, t, n=n, tau=tau, seed=seed_of(rl.race_id, t)) for t in moments(rl)]
    best = np.max([f.p_win for f in frames], axis=0)
    keep = [j for j, a in enumerate(rl.athletes)
            if best[j] >= SHOWN_MIN_P or (a.rank is not None and a.rank <= 6)]
    fra = [j for j, a in enumerate(rl.athletes) if a.nat == "FRA" and a.rank is not None]
    if fra and min(fra, key=lambda j: rl.athletes[j].rank) not in keep:
        keep.append(min(fra, key=lambda j: rl.athletes[j].rank))
    rel = lambda x: None if x is None else round(x - rl.start, 1)
    athletes = []
    for j in keep:
        a = rl.athletes[j]
        athletes.append({
            "id": a.ibu_id, "name": a.name, "nat": a.nat, "rank": a.rank, "start": rel(a.start),
            "finish": rel(a.finish()),
            "bouts": [{"arrive": rel(x), "leave": rel(y), "misses": m}
                      for x, y, m in zip(a.arrive, a.leave, a.misses)],
        })
    return {
        "race_id": rl.race_id, "discipline": rl.discipline, "category": rl.category,
        "positions": rl.positions, "start": datetime.fromtimestamp(rl.start, UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "model_version": MODEL_VERSION, "n_sims": n, "tau": tau, "athletes": athletes,
        "frames": [{"t": rel(f.t), "p": [round(float(f.p_win[j]), 3) for j in keep]} for f in frames],
    }


def export_season(season: str, out: Path, n: int = 2000, force: bool = False,
                  log: bool = False) -> dict[str, int]:
    """One replay file per finished race of the season; a race already replayed is skipped."""
    import json

    from .data import load_history

    h = load_history()
    folder = out / "replay"
    folder.mkdir(parents=True, exist_ok=True)
    ids = h.races.filter((pl.col("season") == season) & pl.col("final"))["race_id"].to_list()
    stats = {"written": 0, "kept": 0, "skipped": 0}
    for rid, rl in load_races(ids).items():
        path = folder / f"{rid}.json"
        if path.exists() and not force and json.loads(path.read_text()).get("model_version") == MODEL_VERSION:
            stats["kept"] += 1
            continue
        d = replay(h, rl, n=n) if coverage(rl) >= 0.9 else None
        if d is None:
            stats["skipped"] += 1
            continue
        path.write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")))
        stats["written"] += 1
        if log:
            print(f"  {rid}  {len(d['frames'])} images, {len(d['athletes'])} courbes")
    return stats
