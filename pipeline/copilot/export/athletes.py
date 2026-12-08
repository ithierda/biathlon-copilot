"""Athlete sheets: warehouse + ratings -> web/public/data/athletes/*.json.

Every number shown on an athlete page is computed here, in Python. No LLM is involved:
the debrief agent (later) will only narrate these facts.

Files:
    athletes/index.json       one line per athlete of the season (the sortable list)
    athletes/<ibu_id>.json    the full sheet

An athlete is in the season's field once they have started an individual race this season.
Ranks ("3rd on skis out of 98") compare the athlete with that field, same gender.

Relays are kept apart (`relay_blocks`): the rules differ (three spare rounds, then a penalty
loop), so relay shooting is shown next to the individual figures, never mixed with them.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import polars as pl

from ..predict.data import History
from ..predict.model import Ratings
from ..predict.relay import SHOTS, RelayHistory

SHOT_WINDOW = timedelta(days=730)   # shot-by-shot habits: last two years
RECENT = 12                         # races listed on the sheet
RECENT_RELAYS = 6                   # relay legs listed on the sheet
GENDER = {"SW": "W", "SM": "M"}


@dataclass
class Tables:
    """The raw warehouse tables the sheets read besides `History`."""

    results: pl.DataFrame
    events: pl.DataFrame
    analytics: pl.DataFrame
    shots: pl.DataFrame
    live_bouts: pl.DataFrame


def _rank(values: dict[str, float], lower_is_better: bool = True) -> dict[str, int]:
    """Competition ranking (ties share the best place)."""
    order = sorted(values.values(), reverse=not lower_is_better)
    return {k: order.index(v) + 1 for k, v in values.items()}


def _median(xs: list[float]) -> float:
    s = sorted(xs)
    m = len(s) // 2
    return s[m] if len(s) % 2 else (s[m - 1] + s[m]) / 2


def _measure(values: dict[str, float], who: str, lower_is_better: bool, digits: int) -> dict | None:
    """Where one athlete stands in the field for one quantity."""
    if who not in values or len(values) < 2:
        return None
    xs = list(values.values())
    return {
        "value": round(values[who], digits),
        "rank": _rank(values, lower_is_better)[who],
        "of": len(xs),
        "median": round(_median(xs), digits),
        "best": round(min(xs) if lower_is_better else max(xs), digits),
        "worst": round(max(xs) if lower_is_better else min(xs), digits),
    }


def build(h: History, t: Tables, ratings: Ratings, season: str, now: datetime | None = None,
          label=None) -> tuple[list[dict], dict[str, dict]]:
    """Returns (index rows, {ibu_id: sheet}). `h` holds individual races only."""
    now = now or datetime.now(UTC)
    label = label or (lambda d, c, km: f"{d} {c}")
    races = h.races.join(
        t.events.select("event_id", venue="name"), on="event_id", how="left")
    done = races.filter(pl.col("final") & (pl.col("start") < now))
    started = (
        h.entries.filter(pl.col("started") & ~pl.col("is_start_list"))
        .join(done.select("race_id", "season", "category", "discipline", "km", "start", "venue",
                          "positions"), on="race_id")
    )
    this = started.filter(pl.col("season") == season)
    if this.is_empty():
        return [], {}

    # ---- the season: points, places ---------------------------------------------------
    agg = this.group_by("ibu_id").agg(
        name=pl.col("name").last(), nat=pl.col("nat").last(),
        gender=pl.col("category").replace_strict(GENDER, default=None).last(),
        races=pl.len(), points=pl.col("wc_points").fill_null(0).sum(),
        best=pl.col("rank").min(), wins=(pl.col("rank") == 1).sum(),
        podiums=(pl.col("rank") <= 3).sum(), top10=(pl.col("rank") <= 10).sum(),
    ).drop_nulls("gender")
    people = {r["ibu_id"]: r for r in agg.iter_rows(named=True)}
    field = {g: [i for i, r in people.items() if r["gender"] == g] for g in ("W", "M")}

    # ---- levels from the prediction model (same ratings as the forecasts) ----------------
    ski_ref = {g: _median([ratings.get(i).ski for i in ids]) for g, ids in field.items() if ids}
    rng_ref = {g: _median([ratings.get(i).range_s for i in ids]) for g, ids in field.items() if ids}
    levels: dict[str, dict[str, dict[str, float]]] = {}
    for g, ids in field.items():
        if not ids:
            continue
        levels[g] = {
            # % of ski time vs the middle of the field (negative = faster)
            "ski": {i: (math.exp(ratings.get(i).ski - ski_ref[g]) - 1) * 100 for i in ids},
            # seconds per range visit vs the middle of the field (negative = faster)
            "range": {i: ratings.get(i).range_s - rng_ref[g] for i in ids},
            "prone": {i: ratings.get(i).p_prone * 100 for i in ids},
            "standing": {i: ratings.get(i).p_standing * 100 for i in ids},
        }
    wc = {g: _rank({i: people[i]["points"] for i in ids}, lower_is_better=False)
          for g, ids in field.items() if ids}

    # ---- shot-by-shot habits (last two years, individual races) --------------------------
    recent_ids = done.filter(pl.col("start") >= now - SHOT_WINDOW)["race_id"].implode()
    pos = (done.select("race_id", "positions")
           .with_columns(bout=pl.int_ranges(1, pl.col("positions").str.len_chars() + 1))
           .explode("bout")
           .with_columns(position=pl.col("positions").str.slice(pl.col("bout") - 1, 1))
           .select("race_id", "bout", "position"))
    ids_all = list(people)
    shots = (t.shots.filter(pl.col("race_id").is_in(recent_ids) & pl.col("ibu_id").is_in(ids_all)
                            & pl.col("shot_nr").is_between(1, 5))
             .join(pos, on=["race_id", "bout"]))
    by_shot = shots.group_by("ibu_id", "position", "shot_nr").agg(
        hits=pl.col("hit").sum(), n=pl.len())
    per_shot: dict[tuple[str, str], list[dict]] = {}
    for (i, p), g in by_shot.sort("shot_nr").group_by(["ibu_id", "position"], maintain_order=True):
        per_shot[(i, p)] = [{"shot": r["shot_nr"], "hits": r["hits"], "n": r["n"]}
                            for r in g.iter_rows(named=True)]
    timing = shots.filter(pl.col("interval_s").is_between(0.3, 60)).group_by(
        "ibu_id", "position").agg(
        first=pl.col("interval_s").filter(pl.col("shot_nr") == 1).median(),
        cadence=pl.col("interval_s").filter(pl.col("shot_nr") > 1).median(),
    )
    live = (t.live_bouts.filter(pl.col("race_id").is_in(recent_ids) & pl.col("ibu_id").is_in(ids_all)
                                & pl.col("shooting_time_s").is_between(5, 120))
            .join(pos, on=["race_id", "bout"])
            .group_by("ibu_id", "position").agg(bout_s=pl.col("shooting_time_s").median(), n=pl.len()))
    tempo: dict[str, dict[str, dict[str, float]]] = {"bout_s": {}, "first": {}, "cadence": {}}
    for r in live.iter_rows(named=True):
        if r["n"] >= 4:
            tempo["bout_s"].setdefault(r["position"], {})[r["ibu_id"]] = r["bout_s"]
    for r in timing.iter_rows(named=True):
        for k in ("first", "cadence"):
            if r[k] is not None:
                tempo[k].setdefault(r["position"], {})[r["ibu_id"]] = r[k]

    # ---- observed shooting this season (raw counts, next to the model's estimate) --------
    season_ids = done.filter(pl.col("season") == season)["race_id"].implode()
    raw = (h.bouts.filter(pl.col("race_id").is_in(season_ids))
           .group_by("ibu_id", "position").agg(shots=pl.len() * 5, misses=pl.col("misses").sum()))
    observed = {(r["ibu_id"], r["position"]): {"hits": r["shots"] - r["misses"], "shots": r["shots"]}
                for r in raw.iter_rows(named=True)}

    # ---- last races -----------------------------------------------------------------------
    ski_rank = {(r["race_id"], r["entity"]): r["rank"] for r in t.analytics.filter(
        (pl.col("metric") == "CRST") & pl.col("entity").is_in(ids_all)).iter_rows(named=True)}
    extra = {(r["race_id"], r["entity"]): r for r in t.results.filter(
        pl.col("entity").is_in(ids_all) & ~pl.col("is_team")).select(
        "race_id", "entity", "shootings", "behind_s", "total_s").iter_rows(named=True)}
    hit_str: dict[tuple[str, str], dict[int, str]] = {}
    last_ids = (started.filter(pl.col("ibu_id").is_in(ids_all)).sort("start")
                .group_by("ibu_id", maintain_order=True).tail(RECENT))
    wanted = last_ids.select("race_id", "ibu_id").unique()
    for (race, i, bout), g in (t.shots.join(wanted, on=["race_id", "ibu_id"]).sort("shot_nr")
                               .group_by(["race_id", "ibu_id", "bout"])):
        hit_str.setdefault((race, i), {})[bout] = "".join(
            "1" if x else "0" for x in g["hit"].to_list()[:5])
    recent: dict[str, list[dict]] = {}
    for r in last_ids.sort("start", descending=True).iter_rows(named=True):
        key = (r["race_id"], r["ibu_id"])
        x = extra.get(key, {})
        bouts = hit_str.get(key, {})
        recent.setdefault(r["ibu_id"], []).append({
            "race_id": r["race_id"], "start": r["start"].strftime("%Y-%m-%dT%H:%M:%SZ"),
            "season": r["season"], "venue": r["venue"],
            "label": label(r["discipline"], r["category"], r["km"]),
            "positions": r["positions"], "rank": r["rank"], "irm": r["irm"],
            "behind": x.get("behind_s"), "shootings": x.get("shootings"),
            "ski_rank": ski_rank.get(key),
            "hits": [bouts.get(b) for b in range(1, len(r["positions"]) + 1)] if bouts else None,
        })

    # ---- assemble -------------------------------------------------------------------------
    index, sheets = [], {}
    for i, p in people.items():
        g = p["gender"]
        lv = levels[g]
        rating = ratings.get(i)
        shooting = {}
        for code, key in (("P", "prone"), ("S", "standing")):
            shooting[key] = {
                "estimate": _measure(lv[key], i, lower_is_better=False, digits=1),
                "season": observed.get((i, code)),
                "by_shot": per_shot.get((i, code), []),
                "bout_s": _measure({k: v for k, v in tempo["bout_s"].get(code, {}).items()
                                    if people[k]["gender"] == g}, i, True, 1),
                "first_shot_s": _measure({k: v for k, v in tempo["first"].get(code, {}).items()
                                          if people[k]["gender"] == g}, i, True, 1),
                "cadence_s": _measure({k: v for k, v in tempo["cadence"].get(code, {}).items()
                                       if people[k]["gender"] == g}, i, True, 2),
            }
        head = {
            "id": i, "name": p["name"], "nat": p["nat"], "gender": g,
            "wc_rank": wc[g][i], "points": p["points"], "races": p["races"], "best": p["best"],
            "wins": p["wins"], "podiums": p["podiums"], "top10": p["top10"],
        }
        ski = _measure(lv["ski"], i, True, 2)
        rng = _measure(lv["range"], i, True, 1)
        index.append({**head, "ski_rank": ski["rank"] if ski else None,
                      "hit_prone": round(rating.p_prone, 4),
                      "hit_standing": round(rating.p_standing, 4)})
        sheets[i] = {
            **head, "season": season, "field": len(field[g]),
            "known_races": round(rating.ski_races, 1),   # weight of evidence behind the ski level
            "ski": ski, "range": rng, "shooting": shooting,
            "recent": recent.get(i, []),
        }
    index.sort(key=lambda r: (r["gender"], r["wc_rank"], r["name"]))
    return index, sheets


def relay_blocks(rh: RelayHistory, season: str, now: datetime, venues: dict[str, str] | None = None,
                 label=None) -> dict[str, dict]:
    """{ibu_id: relay shooting of the last two years and the last relay legs}.

    A relay bout is 5 rounds plus the spares used, and leaves `loops` targets standing, so the
    hit rate is exact without the shot-by-shot data: (5 - loops) / (5 + spares)."""
    venues = venues or {}
    label = label or (lambda d, c, km: f"{d} {c}")
    races = rh.races.filter(pl.col("final") & (pl.col("start") < now))
    bouts = rh.bouts.join(races.select("race_id", "season", "start"), on="race_id")
    window = bouts.filter(pl.col("start") >= now - SHOT_WINDOW)
    agg = window.group_by("ibu_id", "position").agg(
        bouts=pl.len(), hits=(SHOTS - pl.col("loops")).sum(), shots=(SHOTS + pl.col("spares")).sum(),
        clean=(pl.col("spares") == 0).sum(), spares=pl.col("spares").sum(),
        with_loop=(pl.col("loops") > 0).sum(), loops=pl.col("loops").sum())
    out: dict[str, dict] = {}
    for r in agg.iter_rows(named=True):
        side = {"P": "prone", "S": "standing"}.get(r["position"])
        if side:
            out.setdefault(r["ibu_id"], {})[side] = {k: v for k, v in r.items()
                                                     if k not in ("ibu_id", "position")}
    counts = window.group_by("ibu_id").agg(
        legs=pl.struct("race_id", "leg").n_unique(),
        season_legs=pl.struct("race_id", "leg").filter(pl.col("season") == season).n_unique())
    for r in counts.iter_rows(named=True):
        out.setdefault(r["ibu_id"], {}).update(legs=r["legs"], season_legs=r["season_legs"])

    team_rank = {(r["race_id"], r["nat"]): r["rank"] for r in rh.teams.iter_rows(named=True)}
    shot = {}
    for r in bouts.sort("position").iter_rows(named=True):   # P before S
        shot.setdefault((r["race_id"], r["ibu_id"], r["leg"]), []).append(
            {"position": r["position"], "loops": r["loops"], "spares": r["spares"]})
    legs = (rh.legs.join(races, on="race_id").filter(pl.col("ibu_id").is_in(list(out)))
            .sort("start", "leg", descending=True))
    for r in legs.iter_rows(named=True):
        recent = out[r["ibu_id"]].setdefault("recent", [])
        key = (r["race_id"], r["ibu_id"], r["leg"])
        if len(recent) < RECENT_RELAYS and key in shot:
            recent.append({
                "race_id": r["race_id"], "start": r["start"].strftime("%Y-%m-%dT%H:%M:%SZ"),
                "season": r["season"], "venue": venues.get(r["race_id"], ""),
                "label": label(r["discipline"], r["category"], r["km"]), "leg": r["leg"],
                "nat": r["nat"], "team_rank": team_rank.get((r["race_id"], r["nat"])),
                "bouts": shot[key]})
    return out
