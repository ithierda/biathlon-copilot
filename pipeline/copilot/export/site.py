"""Export agent: warehouse -> static JSON for the website (web/public/data/).

Files:
    meta.json                 generation time, row counts
    calendar.json             current season: stages and races (with podiums)
    races/<race_id>.json      full results of a finished race, with shot-by-shot hits
    athletes/index.json       the season's athletes; athletes/<ibu_id>.json: one sheet each
"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

import polars as pl

from ..collect.warehouse import WAREHOUSE, current_season
from ..predict.data import load_history
from ..predict.model import fit
from ..predict.relay import load_relays
from ..whatif import TIME_PENALTY, loop_costs
from .athletes import Tables, build, relay_blocks
from .relay import team_legs

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "web" / "public" / "data"

DISCIPLINE_FR = {
    "SP": "Sprint", "PU": "Poursuite", "IN": "Individuel", "SI": "Individuel court",
    "MS": "Mass start", "RL": "Relais", "SR": "Relais mixte simple",
}
CATEGORY_FR = {"SW": "Femmes", "SM": "Hommes", "MX": "Mixte"}


def _t(name: str) -> pl.DataFrame:
    return pl.read_parquet(WAREHOUSE / f"{name}.parquet")


def race_label(discipline: str, category: str, km: str | None) -> str:
    base = DISCIPLINE_FR.get(discipline, discipline)
    if discipline == "RL" and category == "MX":
        base = "Relais mixte"
    if category == "MX":
        return base
    dist = f" {km.replace('.', ',')} km" if km and discipline not in ("RL", "SR") else ""
    return f"{base}{dist} {CATEGORY_FR.get(category, '').lower()}".strip()


def _write(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))


def export(season: str | None = None, out: Path = OUT) -> dict[str, int]:
    season = season or current_season()
    races, events, results = _t("races"), _t("events"), _t("results")
    shots, live, analytics = _t("shots"), _t("live_bouts"), _t("analytics")

    ev = events.filter(pl.col("season") == season).sort("start_date")
    rs = races.filter(pl.col("season") == season).sort("start_time_utc")
    res = results.filter(pl.col("season") == season)

    calendar = {"season": season, "stages": []}
    n_race_files = 0
    for e in ev.iter_rows(named=True):
        stage = {
            "id": e["event_id"], "name": e["name"], "nat": e["nat"],
            "start": e["start_date"], "end": e["end_date"],
            "altitude": int(e["altitude_m"]) if e["altitude_m"] else None,
            "championship": e["event_id"].endswith("CH__") or e["event_id"].endswith("OG__"),
            "races": [],
        }
        for r in rs.filter(pl.col("event_id") == e["event_id"]).iter_rows(named=True):
            race = {
                "id": r["race_id"], "discipline": r["discipline"], "category": r["category"],
                "label": race_label(r["discipline"], r["category"], r["km"]),
                "start": r["start_time_utc"], "final": r["is_final"],
                "status": r["status"],
            }
            rr = res.filter(pl.col("race_id") == r["race_id"])
            if r["is_final"] and rr.height:
                top = (rr.filter((pl.col("leg") == 0) & pl.col("rank").is_not_null())
                       .sort("rank").head(3))
                race["podium"] = [
                    {"name": x["name"], "nat": x["nat"], "behind": x["behind_s"]}
                    for x in top.iter_rows(named=True)
                ]
                _write(out / "races" / f"{r['race_id']}.json",
                       race_detail(race, r, rr, shots.filter(pl.col("race_id") == r["race_id"]),
                                   live.filter(pl.col("race_id") == r["race_id"]),
                                   analytics.filter(pl.col("race_id") == r["race_id"])))
                n_race_files += 1
            elif rr.height:  # start list published
                race["start_list"] = rr.filter(pl.col("leg") == 0).height
            if (out / "predictions" / f"{r['race_id']}.json").exists():
                race["forecast"] = True
            stage["races"].append(race)
        calendar["stages"].append(stage)

    _write(out / "calendar.json", calendar)
    n_athletes = export_athletes(season, out, Tables(results, events, analytics, shots, live))
    meta = {
        "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "season": season, "races": rs.height, "race_files": n_race_files,
        "warehouse": json.loads((WAREHOUSE / "manifest.json").read_text()).get("rows", {}),
    }
    _write(out / "meta.json", meta)
    return {"stages": ev.height, "races": rs.height, "race_files": n_race_files,
            "athletes": n_athletes}


def _venues(events: pl.DataFrame) -> dict[str, str]:
    races = pl.read_parquet(WAREHOUSE / "races.parquet").select("race_id", "event_id")
    j = races.join(events.select("event_id", "name"), on="event_id", how="left")
    return {r: (n or "") for r, n in zip(j["race_id"], j["name"])}


def export_athletes(season: str, out: Path, tables: Tables) -> int:
    """One sheet per athlete of the season, from the same ratings as the forecasts."""
    now = datetime.now(UTC)
    h = load_history()
    past = h.before(now)
    if past.ski.is_empty():
        return 0
    index, sheets = build(h, tables, fit(past, now), season, now, label=race_label)
    folder = out / "athletes"
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob("BT*.json"):
        if old.stem not in sheets:
            old.unlink()
    # A race of the sheet gets `debrief: true` when the coach agent wrote about this athlete.
    done = {(p.stem, x["ibu_id"]) for p in (out / "debriefs").glob("BT*.json")
            for x in json.loads(p.read_text())["items"]}
    relays = relay_blocks(load_relays(), season, now, _venues(tables.events), label=race_label)
    for ibu_id, sheet in sheets.items():
        sheet["relay"] = relays.get(ibu_id)   # None: no relay in the last two years
        for r in sheet["recent"]:
            if (r["race_id"], ibu_id) in done:
                r["debrief"] = True
        _write(folder / f"{ibu_id}.json", sheet)
    _write(folder / "index.json", {"season": season, "athletes": index})
    return len(sheets)


def race_detail(race: dict, r: dict, rr: pl.DataFrame, shots: pl.DataFrame,
                live: pl.DataFrame | None = None, analytics: pl.DataFrame | None = None) -> dict:
    """Full ranking; each athlete gets per-bout hit strings like '11011' (1 = hit), and the
    cost of one miss for « Et si » (see whatif.py)."""
    team_race = r["discipline"] in ("RL", "SR")
    default, loops = (0.0, {}) if team_race or live is None else loop_costs(
        live, r["discipline"], r["penalty_seconds"])
    hits: dict[tuple[str, int], str] = {}
    for (ibu, bout), g in shots.sort("shot_nr").group_by(["ibu_id", "bout"]):
        hits[(ibu, bout)] = "".join("1" if h else "0" for h in g["hit"].to_list()[:5])
    legs = team_legs(rr, analytics) if team_race and analytics is not None else {}
    rows = []
    for x in rr.filter(pl.col("leg") == 0).sort("rank", nulls_last=True).iter_rows(named=True):
        n_bouts = len(x["shootings"].split("+" if r["discipline"] not in ("RL", "SR") else " "))\
            if x["shootings"] else 0
        rows.append({
            "rank": x["rank"], "bib": x["bib"], "name": x["name"], "nat": x["nat"],
            "id": x["entity"], "team": x["is_team"], "time": x["total_s"],
            "behind": x["behind_s"], "shootings": x["shootings"], "misses": x["misses"],
            "irm": x["irm"], "wc": x["wc_points"],
            "loop": None if team_race else loops.get(x["entity"], default),
            "hits": [hits.get((x["entity"], b)) for b in range(1, n_bouts + 1)]
            if not x["is_team"] else None,
            **({"legs": legs.get(x["bib"], [])} if team_race else {}),
        })
    return {**race, "positions": r["shooting_positions"], "results": rows,
            "penalty": None if team_race else {
                "kind": "minute" if r["discipline"] in TIME_PENALTY else "loop",
                "default_s": default}}
