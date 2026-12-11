"""Prediction agent: forecasts for upcoming races, and the backtest report.

Outputs (static JSON for the site):
    web/public/data/predictions/index.json        list of forecasts of the season
    web/public/data/predictions/<race_id>.json    one RaceForecast
    web/public/data/evals/predictions.json        backtest vs. the World Cup ranking

A forecast is recomputed at each run until the race starts, then frozen: after the race the
site shows what was announced *before* it, next to the result.
"""

from __future__ import annotations

import json
import zlib
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
import polars as pl

from ..collect.warehouse import current_season
from ..export.site import OUT, ROOT, race_label  # noqa: F401 (ROOT re-exported)
from ..game.facts import Draws, suggest
from . import relay
from .backtest import reference_rows, report, run
from .contracts import AthleteForecast, LegForecast, RaceForecast, RelayForecast, TeamForecast
from .data import History, load_history
from .model import Params, Ratings, fit
from .simulate import RaceSpec, simulate

MODEL_VERSION = "ski-tir-montecarlo/1"
RELAY_MODEL_VERSION = "relais-montecarlo/1"
N_SIMS = 10000
HORIZON_D = 10
TUNING, TEST = ["2425"], ["2526", "2627"]
PROVISIONAL_OK = {"SP", "IN", "SI"}   # open fields; pursuit and mass start need the start list


def _write_if_changed(path: Path, data: dict) -> bool:
    """Skip the write when only `generated_at` would change (no empty data commits)."""
    if path.exists():
        old = json.loads(path.read_text())
        if {**old, "generated_at": None} == {**data, "generated_at": None}:
            return False
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    return True


def _field(h: History, race: dict) -> tuple[pl.DataFrame, str] | None:
    e = h.entries.filter((pl.col("race_id") == race["race_id"]) & pl.col("started"))
    if e.height:
        return e, "start_list"
    if race["discipline"] not in PROVISIONAL_OK:
        return None
    last = h.races.filter(pl.col("final") & (pl.col("category") == race["category"])
                          & (pl.col("start") < race["start"])).tail(1)
    if last.is_empty():
        return None
    prev = h.entries.filter((pl.col("race_id") == last["race_id"][0]) & pl.col("started"))
    return prev.with_columns(gap_s=pl.lit(0.0), bib=pl.lit(None, pl.String)), "provisional"


def _recent(h: History, ids: list[str], before: datetime, n: int = 3) -> dict[str, list]:
    past = h.races.filter(pl.col("final") & (pl.col("start") < before)).select("race_id", "start")
    e = (h.entries.filter(pl.col("ibu_id").is_in(ids) & pl.col("started"))
         .join(past, on="race_id").sort("start", descending=True)
         .group_by("ibu_id", maintain_order=True).head(n))
    out: dict[str, list] = {}
    for i, rk, irm in zip(e["ibu_id"], e["rank"], e["irm"]):
        out.setdefault(i, []).append(rk if rk is not None else (irm or "?"))
    return out


def _dense_rank(values: list[float]) -> list[int]:
    return [int(x) for x in pl.Series(values).rank("min").to_list()]


def forecast(h: History, race: dict, r: Ratings, n: int = N_SIMS,
             keep: dict | None = None) -> RaceForecast | None:
    """`keep`, if given, receives the raw simulations (the game prices its bets from them)."""
    got = _field(h, race)
    if got is None or not r.can_predict(race["discipline"], race["category"]):
        return None
    e, source = got
    spec = RaceSpec(race["discipline"], race["category"], race["positions"],
                    list(zip(e["ibu_id"], e["gap_s"].to_list())))
    sim = simulate(r, spec, n=n, seed=zlib.crc32(race["race_id"].encode()))
    summ = sim.summary()
    if keep is not None:
        keep["sim"] = sim
    info = {x["ibu_id"]: x for x in e.iter_rows(named=True)}
    rat = [r.get(i) for i in sim.ids]
    ski_rank = _dense_rank([a.ski for a in rat])
    rng_rank = _dense_rank([a.range_s for a in rat])
    recent = _recent(h, sim.ids, race["start"])
    athletes = []
    for j, (s, a) in enumerate(zip(summ, rat)):
        x = info[s["ibu_id"]]
        athletes.append(AthleteForecast(
            **{k: (round(v, 4) if isinstance(v, float) else v) for k, v in s.items()},
            name=x["name"], nat=x["nat"], bib=x["bib"], start_gap_s=float(x["gap_s"]),
            hit_prone=round(a.p_prone, 4), hit_standing=round(a.p_standing, 4),
            ski_rank_field=ski_rank[j], range_rank_field=rng_rank[j],
            races_known=round(a.ski_races, 1), recent=recent.get(s["ibu_id"], []),
        ))
    athletes.sort(key=lambda a: (-a.p_win, -a.p_podium, a.rank_median))
    return RaceForecast(
        race_id=race["race_id"], label=race_label(race["discipline"], race["category"], race["km"]),
        discipline=race["discipline"], category=race["category"],
        start=race["start"].strftime("%Y-%m-%dT%H:%M:%SZ"), field_source=source, n_sims=n,
        generated_at=datetime.now(UTC).isoformat(timespec="seconds"),
        model_version=MODEL_VERSION, athletes=athletes,
    )


def forecast_relay(h: History, rh: relay.RelayHistory, race: dict,
                   n: int = N_SIMS) -> RelayForecast | None:
    """Forecast of one relay from what is known before its start (ratings, relay rules, line-ups)."""
    r = fit(h.before(race["start"]), race["start"])
    rp = relay.fit_relay(rh.before(race["start"]), r)
    got = rp and relay.lineups(rh, race)
    if not got:
        return None
    spec, info, legs, taken_from = got
    sim = relay.simulate_relay(r, rp, spec, n=n, seed=relay.seed_of(race["race_id"]))
    if sim is None:
        return None
    team = {x["nat"]: x for x in info.iter_rows(named=True)}
    name = dict(zip(legs["ibu_id"], legs["name"]))
    behind = sim.total - sim.total.min(axis=1, keepdims=True)
    exchange = sim.leg_total.argsort(axis=1).argsort(axis=1) + 1   # rank at each exchange
    n_legs = sim.leg_total.shape[2]
    ski_rank = [_dense_rank([r.get(ids[leg]).ski for _, ids in spec.teams]) for leg in range(n_legs)]
    teams = []
    for j, (nat, ids) in enumerate(spec.teams):
        rk = sim.rank[:, j]
        legs_out = []
        for leg, i in enumerate(ids):
            a = r.get(i)
            legs_out.append(LegForecast(
                leg=leg + 1, ibu_id=i, name=name.get(i, i), hit_prone=round(a.p_prone, 4),
                hit_standing=round(a.p_standing, 4), ski_rank_leg=ski_rank[leg][j],
                races_known=round(a.ski_races, 1)))
        teams.append(TeamForecast(
            nat=nat, name=team[nat]["name"], bib=None if taken_from else team[nat]["bib"],
            **{f"p_{t}": round(float((rk <= c).mean()), 4) for t, c in relay.TARGETS.items()},
            rank_median=float(np.median(rk)), rank_p10=float(np.percentile(rk, 10)),
            rank_p90=float(np.percentile(rk, 90)),
            spares_mean=round(float(sim.spares[:, j].mean()), 2),
            p_loop=round(float((sim.loops[:, j] > 0).mean()), 4),
            behind_median_s=round(float(np.median(behind[:, j])), 1),
            exchange_rank=[float(np.median(exchange[:, j, leg])) for leg in range(n_legs)],
            legs=legs_out))
    teams.sort(key=lambda t: (-t.p_win, -t.p_podium, t.rank_median))
    return RelayForecast(
        race_id=race["race_id"], label=race_label(race["discipline"], race["category"], race["km"]),
        discipline=race["discipline"], category=race["category"],
        start=race["start"].strftime("%Y-%m-%dT%H:%M:%SZ"),
        field_source="provisional" if taken_from else "start_list", lineup_from=taken_from,
        n_sims=n, generated_at=datetime.now(UTC).isoformat(timespec="seconds"),
        model_version=RELAY_MODEL_VERSION, teams=teams)


def game_markets(f: RaceForecast, sim) -> dict:
    """The bets the game offers on this race (D27), priced from the same simulations."""
    meta = {a.ibu_id: a for a in f.athletes}
    d = Draws(ids=sim.ids, nats=[meta[i].nat for i in sim.ids], rank=sim.rank, misses=sim.misses,
              total=sim.total, started=np.ones(len(sim.ids), bool))
    return {"race_id": f.race_id, "label": f.label, "discipline": f.discipline, "category": f.category,
            "start": f.start, "model_version": f.model_version,
            "entries": [{"ibu_id": a.ibu_id, "name": a.name, "nat": a.nat} for a in f.athletes],
            "markets": suggest(d, {a.ibu_id: a.name for a in f.athletes})}


def predict_upcoming(now: datetime | None = None, out: Path = OUT) -> dict[str, int]:
    now = now or datetime.now(UTC)
    h = load_history()
    season = current_season()
    todo = h.races.filter((pl.col("season") == season) & ~pl.col("final")
                          & (pl.col("start") > now)
                          & (pl.col("start") < now + timedelta(days=HORIZON_D)))
    pdir = out / "predictions"
    written = skipped = 0
    for race in todo.iter_rows(named=True):
        r = fit(h.before(race["start"]), race["start"])  # same as the backtest; stable output
        kept: dict = {}
        f = forecast(h, race, r, keep=kept)  # every lookup in `forecast` stops before the race start
        if f is None:
            skipped += 1
            continue
        written += _write_if_changed(pdir / f"{race['race_id']}.json", f.model_dump())
        _write_if_changed(out / "markets" / f"{race['race_id']}.json", game_markets(f, kept["sim"]))
    rh = relay.load_relays()
    relays = rh.races.filter((pl.col("season") == season) & ~pl.col("final")
                             & (pl.col("start") > now)
                             & (pl.col("start") < now + timedelta(days=HORIZON_D)))
    for race in relays.iter_rows(named=True):
        f = forecast_relay(h, rh, race)
        if f is None:
            skipped += 1
            continue
        written += _write_if_changed(pdir / f"{race['race_id']}.json", f.model_dump())
    # index: every forecast file of the season (frozen ones included)
    index = []
    for p in sorted(pdir.glob(f"BT{season}*.json")):
        d = json.loads(p.read_text())
        top = (d.get("teams") or d.get("athletes"))[:3]
        index.append({"race_id": d["race_id"], "label": d["label"], "start": d["start"],
                      "field_source": d["field_source"], "category": d["category"],
                      "kind": d.get("kind", "individual"),
                      "favourites": [{"name": a["name"], "nat": a["nat"], "p_win": a["p_win"]}
                                     for a in top]})
    index.sort(key=lambda d: d["start"])
    _write_if_changed(pdir / "index.json", {"season": season, "generated_at": None,
                                            "races": index})
    return {"upcoming": todo.height + relays.height, "written": written, "no_field_yet": skipped}


def _relay_backtest(h: History, n: int) -> dict:
    """Same protocol for relays; the baseline is the nation's relay results over 365 days."""
    rh = relay.load_relays()
    seasons = rh.races["season"].unique().to_list()

    def scored(which: list[str]) -> dict:
        others = [s for s in seasons if s not in which]
        return report(relay.run_relays(h, rh, which, n=n), relay.TARGETS,
                      relay.relay_reference_rows(rh, others))

    return {"baseline": "résultats de la nation en relais sur 365 jours, convertis en "
                        "probabilités sur toutes les autres saisons de l'historique",
            "tuning": scored(TUNING), "test": scored(TEST)}


def backtest(out: Path = OUT, n: int = 4000) -> dict:
    """`make eval`: tuning season and test seasons, scored against the World Cup ranking."""
    h = load_history()
    seasons = h.races["season"].unique().to_list()

    def scored(which: list[str]) -> dict:
        # the baseline learns on every season of the history that is not being scored
        others = [s for s in seasons if s not in which]
        return report(run(h, which, n=n), reference=reference_rows(h, others))

    res = {"model_version": MODEL_VERSION, "params": Params().__dict__,
           "tuning_seasons": TUNING, "test_seasons": TEST,
           "baseline": "classement Coupe du monde sur 365 jours, converti en probabilités "
                       "sur toutes les autres saisons de l'historique",
           "tuning": scored(TUNING), "test": scored(TEST),
           "relay": _relay_backtest(h, n),
           "generated_at": datetime.now(UTC).isoformat(timespec="seconds")}
    _write_if_changed(out / "evals" / "predictions.json", res)
    return res


def _fmt(rep: dict) -> str:
    lines = [f"{rep['n_races']} courses, {rep['n_rows']} lignes"]
    for t, v in rep["targets"].items():
        a = v["all"]
        lines.append(f"  {t:7s} Brier modèle {a['model']['brier']:.4f} · référence "
                     f"{a['baseline']['brier']:.4f} · gain {a['brier_skill']:+.1%}"
                     f" · log-loss {a['model']['log_loss']:.4f} vs {a['baseline']['log_loss']:.4f}")
    return "\n".join(lines)


def print_backtest(res: dict) -> None:
    print("Réglage", res["tuning_seasons"], "\n" + _fmt(res["tuning"]))
    print("Test", res["test_seasons"], "\n" + _fmt(res["test"]))
    print("Relais, réglage", res["tuning_seasons"], "\n" + _fmt(res["relay"]["tuning"]))
    print("Relais, test", res["test_seasons"], "\n" + _fmt(res["relay"]["test"]))
