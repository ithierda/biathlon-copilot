"""Coach agent: after a race, explains one athlete's result in French, from computed facts.

Flow:  facts (Python: ranks, shooting, exact what-if, forecast vs result)
       -> angle and title picked by rules (playbooks/debrief.md)  -> LLM writes JSON {text}
       -> verifier checks every number and name -> one retry -> template text.

The LLM computes nothing and decides nothing: it words a reading that is already chosen.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path

import polars as pl
from pydantic import BaseModel, Field

from ..llm.client import LLMClient, load_prompt
from ..whatif import Row, loop_costs, replay
from . import verifier
from .narrator import display, facts_hash, family

PLAYBOOK = Path(__file__).resolve().parents[1] / "playbooks" / "debrief.md"
TOP = 6                 # debriefed: the first six...
HOME_NAT = "FRA"        # ...and the best French athlete (the site is written for French fans)
POSITION = {"P": "couché", "S": "debout"}


class DebriefText(BaseModel):
    """What the LLM writes. The title is not its job: it contradicted the angle too often."""

    text: str = Field(min_length=60, max_length=480)


class Debrief(DebriefText):
    title: str = Field(min_length=6, max_length=90)


# Titles follow the angle, so they cannot contradict it. Three wordings per angle, picked by
# rank, so that neighbours in a result list do not share a title. "{e}" is the feminine ending.
TITLES = {
    "tir_gagnant": ["Une course construite au tir", "La précision d'abord", "Le tir fait la différence"],
    "tir_couteux": ["Le tir coûte cher", "Des fautes qui pèsent", "Les fautes font l'écart"],
    "remontee": ["Une remontée en poursuite", "Des places gagnées en course", "Parti{e} de plus loin"],
    "ski_porteur": ["Porté{e} par le ski", "Les skis font la différence", "Fort{e} sur les skis"],
    "ski_en_retrait": ["En retrait sur les skis", "Le ski n'a pas suivi", "Moins vite qu'attendu"],
    "equilibre": ["Une course équilibrée", "Ski et tir au même niveau", "Du ski et du tir, à parts égales"],
}


def title_for(angle: str, rank: int, female: bool) -> str:
    options = TITLES[angle]
    return options[rank % len(options)].format(e="e" if female else "")


@dataclass
class Subject:
    """One athlete in one finished individual race: everything the text may say."""

    race_id: str
    ibu_id: str
    name: str
    nat: str
    female: bool
    label: str
    venue: str
    ranked: int
    rank: int
    behind_s: float
    winner: str | None            # display name, None when the subject won
    margin_s: float | None        # winner only: lead over the second
    ski_rank: int | None
    range_rank: int | None
    bouts: list[tuple[str, int]]  # (position, misses)
    misses: int
    field_misses: float
    lost_s: float | None          # seconds lost to penalties
    clean_rank: int | None        # exact replay with no miss (None when already clean)
    expected_rank: int | None     # forecast: median rank
    expected_lo: int | None
    expected_hi: int | None
    start_rank: int | None        # pursuit only: place at the start
    start_gap_s: float | None
    angle: str


def playbook() -> dict[str, str]:
    """`## key` sections of playbooks/debrief.md -> the coach's reading for that angle."""
    parts = re.split(r"^## (\w+)\s*$", PLAYBOOK.read_text(), flags=re.MULTILINE)
    return {k: v.strip() for k, v in zip(parts[1::2], parts[2::2])}


def pick_angle(rank: int, ski_rank: int | None, misses: int, field_misses: float,
               clean_rank: int | None, expected_rank: int | None,
               start_rank: int | None = None) -> str:
    """Rules, in order. Kept simple and documented in the playbook."""
    if clean_rank is not None and (rank - clean_rank >= 5 or (clean_rank <= 3 < rank)):
        return "tir_couteux"
    sharp = misses == 0 or misses <= field_misses - 2
    if sharp and ski_rank is not None and ski_rank - rank >= 4:
        return "tir_gagnant"
    if start_rank is not None and start_rank - rank >= 5:
        return "remontee"
    if ski_rank is not None and ski_rank <= 3 and misses > 0:
        return "ski_porteur"
    if (ski_rank is not None and expected_rank is not None and rank > expected_rank
            and ski_rank - expected_rank >= 10):
        return "ski_en_retrait"
    return "equilibre"


def _ord(n: int, female: bool) -> str:
    return ("1re" if female else "1er") if n == 1 else f"{n}e"


def _de(name: str) -> str:
    """French elision: "de Julia Simon", "d'Eric Perrot"."""
    return f"d'{name}" if name[:1].lower() in "aeiouyéèh" else f"de {name}"


def _s(x: float) -> str:
    return f"{x:.1f}".replace(".", ",")


def subjects(race: dict, results: pl.DataFrame, analytics: pl.DataFrame, bouts: pl.DataFrame,
             live: pl.DataFrame, venue: str, label: str, forecast: dict | None) -> list[Subject]:
    """The athletes to debrief in one race. All frames are already filtered to this race."""
    res = results.filter(~pl.col("is_team") & (pl.col("leg") == 0))
    ranked = res.filter(pl.col("rank").is_not_null()).sort("rank")
    if ranked.height < 3:
        return []
    default, loops = loop_costs(live, race["discipline"], race["penalty_seconds"])
    rows = [Row(r["entity"], r["total_s"] if r["rank"] is not None else None, r["misses"] or 0,
                loops.get(r["entity"], default)) for r in res.iter_rows(named=True)]
    by_row = {r.id: r for r in rows}
    rk = {m: {r["entity"]: r["rank"] for r in analytics.filter(pl.col("metric") == m)
              .iter_rows(named=True)} for m in ("CRST", "RNGT")}
    per_bout: dict[str, list[tuple[str, int]]] = {}
    for b in bouts.sort("bout").iter_rows(named=True):
        per_bout.setdefault(b["entity"], []).append((b["position"], b["misses"]))
    expected = {a["ibu_id"]: a for a in (forecast or {}).get("athletes", [])}
    people = ranked.to_dicts()
    gaps = sorted(r["pursuit_start_gap_s"] for r in res.iter_rows(named=True)
                  if r["pursuit_start_gap_s"] is not None) if race["discipline"] == "PU" else []
    field_misses = round(sum(p["misses"] or 0 for p in people) / len(people), 1)
    picked = people[:TOP]
    home = next((p for p in people if p["nat"] == HOME_NAT), None)
    if home and home not in picked:
        picked.append(home)
    female = race["category"] == "SW"
    out = []
    for p in picked:
        i, misses = p["entity"], p["misses"] or 0
        clean = None
        if misses:
            clean = next(x["rank"] for x in replay(rows, {i: -misses}) if x["id"] == i)
        e = expected.get(i)
        exp_rank = round(e["rank_median"]) if e else None
        gap = p["pursuit_start_gap_s"] if gaps else None
        start_rank = 1 + sum(1 for g in gaps if g < gap) if gap is not None else None
        out.append(Subject(
            race_id=race["race_id"], ibu_id=i, name=p["name"], nat=p["nat"], female=female,
            label=label, venue=venue, ranked=len(people), rank=p["rank"],
            behind_s=p["behind_s"] or 0.0,
            winner=None if p["rank"] == 1 else display(people[0]["name"]),
            margin_s=people[1]["behind_s"] if p["rank"] == 1 else None,
            ski_rank=rk["CRST"].get(i), range_rank=rk["RNGT"].get(i),
            bouts=per_bout.get(i, []), misses=misses, field_misses=field_misses,
            lost_s=round(misses * by_row[i].loop) if misses else None, clean_rank=clean,
            expected_rank=exp_rank,
            expected_lo=round(e["rank_p10"]) if e else None,
            expected_hi=round(e["rank_p90"]) if e else None,
            start_rank=start_rank, start_gap_s=gap,
            angle=pick_angle(p["rank"], rk["CRST"].get(i), misses, field_misses, clean, exp_rank,
                             start_rank),
        ))
    return out


def facts(s: Subject, readings: dict[str, str] | None = None) -> str:
    o = lambda n: _ord(n, s.female)
    who = display(s.name)
    lines = [f"Course : {s.label}, {s.venue}, {s.ranked} classés.",
             f"Athlète : {who} ({s.nat})."]
    if s.rank == 1:
        lines.append(f"Résultat : {o(1)}, vainqueur avec {_s(s.margin_s or 0)} s d'avance.")
    else:
        lines.append(f"Résultat : {o(s.rank)}, à {_s(s.behind_s)} s {_de(s.winner)}.")
    if s.start_rank:
        lines.append(f"Départ de la poursuite : {o(s.start_rank)}"
                     + (", en tête." if not s.start_gap_s else f", à {round(s.start_gap_s)} s de la tête."))
    if s.ski_rank:  # "temps" is masculine whatever the athlete
        lines.append(f"Ski : {_ord(s.ski_rank, False)} temps de ski.")
    if s.range_rank:
        lines.append(f"Pas de tir : {_ord(s.range_rank, False)} temps passé sur le pas de tir.")
    if s.bouts:
        detail = ", ".join(f"{POSITION.get(p, p)} {m} faute{'s' if m > 1 else ''}" for p, m in s.bouts)
        total = "sans-faute" if s.misses == 0 else f"{s.misses} faute{'s' if s.misses > 1 else ''} au total"
        lines.append(f"Tir, dans l'ordre : {detail} ; {total}. "
                     f"Moyenne du plateau : {_s(s.field_misses)} fautes.")
    if s.lost_s and s.clean_rank:
        lines.append(f"Coût des fautes : environ {s.lost_s} s."
                     + (f" Sans faute, toutes choses égales par ailleurs, le classement aurait "
                        f"été : {o(s.clean_rank)}." if s.clean_rank != s.rank else ""))
    if s.expected_rank:
        lines.append(f"Pronostic d'avant-course : autour de la {o(s.expected_rank)} place "
                     f"(8 fois sur 10 entre la {o(s.expected_lo or 1)} et la {o(s.expected_hi or 1)}).")
    lines.append("Lecture du coach : " + (readings or playbook())[s.angle])
    return "\n".join(lines)


def template(s: Subject) -> Debrief:
    """Deterministic fallback, from the same facts."""
    o = lambda n: _ord(n, s.female)
    who = display(s.name)
    first = (f"{who} gagne avec {_s(s.margin_s or 0)} s d'avance." if s.rank == 1
             else f"{who} termine {o(s.rank)}, à {_s(s.behind_s)} s {_de(s.winner)}.")
    ski = f" {_ord(s.ski_rank, False)} temps de ski" if s.ski_rank else ""
    shoot = "un sans-faute" if s.misses == 0 else f"{s.misses} faute{'s' if s.misses > 1 else ''} au tir"
    second = (f"Au programme :{ski}{' et' if ski else ''} {shoot}, pour une moyenne du plateau "
              f"de {_s(s.field_misses)} fautes.")
    third = (f" Sans faute, toutes choses égales par ailleurs, le classement aurait été : {o(s.clean_rank)}."
             if s.clean_rank and s.clean_rank != s.rank else "")
    return Debrief(title=title_for(s.angle, s.rank, s.female), text=f"{first} {second}{third}")


# Things the facts never contain: a text that mentions them is making something up.
OUTSIDE = re.compile(
    r"\b(chute|chuté|blessure|blessée?|malade|vent|rafales?|neige|météo|fartage|skis? mal|"
    r"n'a pas tiré|abandon|public|pression)\b", re.IGNORECASE)
MAX_SENTENCES = 4


def _copied(text: str, reading: str, n: int = 7) -> bool:
    """True when the text repeats `n` consecutive words of the coach's reading."""
    words = verifier._fold(reading).replace(",", " ").replace(":", " ").split()
    folded = " ".join(verifier._fold(text).replace(",", " ").replace(":", " ").split())
    return any(" ".join(words[i:i + n]) in folded for i in range(len(words) - n + 1))


def check(d: Debrief, s: Subject, fx: str, other_names: list[str]) -> list[str]:
    named = [family(s.name)] + ([p.upper() for p in s.winner.split()[1:]] if s.winner else [])
    issues = verifier.check([d.title, d.text], fx, named, other_names)
    fam = verifier._fold(family(s.name).split()[0])
    if fam not in verifier._fold(d.text):
        issues.append("le texte ne nomme pas l'athlète")
    if verifier.COPIED_INSTRUCTIONS.search(d.title + " " + d.text) or "lecture du coach" in d.text.lower():
        issues.append("consignes recopiées au lieu d'un texte")
    if verifier.numbers_in(d.title):
        issues.append("chiffre dans le titre")
    reading = fx.rsplit("Lecture du coach : ", 1)[-1]
    if _copied(d.text, reading):
        issues.append("lecture du coach recopiée mot pour mot au lieu d'être reformulée")
    m = OUTSIDE.search(d.title + " " + d.text)
    if m:
        issues.append(f"information absente des faits : « {m.group(0)} »")
    if len(re.findall(r"[.!?](?:\s|$)", d.text)) > MAX_SENTENCES:
        issues.append("texte trop long : trois phrases au plus")
    return issues


def debrief(s: Subject, client: LLMClient | None, other_names: list[str],
            max_attempts: int = 2) -> dict:
    prompt = load_prompt("debrief")
    fx = facts(s)
    model = client.engine.name if client else "gabarit sans LLM"
    key = facts_hash(fx, prompt.version, model)
    issues: list[str] = []
    for attempt in range(1, max_attempts + 1 if client else 1):
        extra = "" if not issues else (
            "\n\nTa réponse précédente a été refusée par le vérificateur : "
            + " ; ".join(issues) + ". Corrige en n'utilisant que les FAITS.")
        res = client.json_call("coach", prompt, DebriefText, record=False, facts=fx + extra)
        d = res.parsed and Debrief(title=title_for(s.angle, s.rank, s.female), text=res.parsed.text)
        issues = [res.log.error or "JSON invalide"] if d is None else check(d, s, fx, other_names)
        res.log.extra = {"race_id": s.race_id, "ibu_id": s.ibu_id, "attempt": attempt, "issues": issues}
        client.record(res.log)
        if d is not None and not issues:
            return _item(s, d, model, key, attempt, False, [], prompt.version, True)
    d = template(s)
    return _item(s, d, "gabarit sans LLM", key, max_attempts if client else 0, True, issues,
                 prompt.version, not check(d, s, fx, other_names))


def _item(s: Subject, d: Debrief, model: str, key: str, attempts: int, fallback: bool,
          rejected: list[str], version: str, verified: bool) -> dict:
    return {"ibu_id": s.ibu_id, "name": s.name, "nat": s.nat, "rank": s.rank, "angle": s.angle,
            **json.loads(d.model_dump_json()), "verified": verified, "model": model,
            "prompt": f"debrief@{version}", "attempts": attempts, "fallback": fallback,
            "rejected_issues": rejected, "facts_hash": key}


def race_subjects(race_id: str, warehouse: Path, pdir: Path) -> list[Subject]:
    """Load what one race needs from the warehouse."""
    from ..export.site import race_label

    def t(name: str) -> pl.DataFrame:
        return pl.read_parquet(warehouse / f"{name}.parquet").filter(pl.col("race_id") == race_id)

    race = pl.read_parquet(warehouse / "races.parquet").filter(pl.col("race_id") == race_id).to_dicts()[0]
    ev = pl.read_parquet(warehouse / "events.parquet").filter(pl.col("event_id") == race["event_id"])
    fp = pdir / f"{race_id}.json"
    return subjects(race, t("results"), t("analytics"), t("bouts"), t("live_bouts"),
                    ev["name"][0] if ev.height else "", race_label(race["discipline"], race["category"], race["km"]),
                    json.loads(fp.read_text()) if fp.exists() else None)


def debrief_races(client: LLMClient | None, out: Path, warehouse: Path, pdir: Path, season: str,
                  max_races: int = 3, force: bool = False) -> dict:
    """Debrief the latest finished individual races of the season; unchanged texts are kept.

    `max_races` bounds one run (about 40 s per text on the free runner): older races are
    picked up by the next runs.
    """
    from ..predict.data import INDIVIDUAL

    races = (pl.read_parquet(warehouse / "races.parquet")
             .filter((pl.col("season") == season) & pl.col("is_final")
                     & pl.col("discipline").is_in(INDIVIDUAL))
             .sort("start_time_utc", descending=True))
    names = pl.read_parquet(warehouse / "athletes.parquet")["family_name"].drop_nulls()
    others = sorted(set(names.to_list()))
    version = load_prompt("debrief").version
    model = client.engine.name if client else "gabarit sans LLM"
    stats = {"races": 0, "written": 0, "unchanged": 0, "fallback": 0}
    out.mkdir(parents=True, exist_ok=True)
    for r in races.iter_rows(named=True):
        subs = race_subjects(r["race_id"], warehouse, pdir)
        if not subs:
            continue
        path = out / f"{r['race_id']}.json"
        old = {x["ibu_id"]: x for x in json.loads(path.read_text())["items"]} if path.exists() else {}
        keys = {s.ibu_id: facts_hash(facts(s), version, model) for s in subs}
        todo = [s for s in subs if force or old.get(s.ibu_id, {}).get("facts_hash") != keys[s.ibu_id]]
        if not todo:
            stats["unchanged"] += len(subs)
            continue
        if stats["races"] >= max_races:
            continue
        stats["races"] += 1
        items = []
        for s in subs:
            if s in todo:
                item = debrief(s, client, others)
                stats["written"] += 1
                stats["fallback"] += item["fallback"]
            else:
                item = old[s.ibu_id]
                stats["unchanged"] += 1
            items.append(item)
        path.write_text(json.dumps({"race_id": r["race_id"], "label": subs[0].label,
                                    "venue": subs[0].venue, "start": r["start_time_utc"],
                                    "items": items}, ensure_ascii=False, separators=(",", ":")))
    return stats


def debrief_cli(engine: str, max_races: int = 3, force: bool = False) -> dict:
    from datetime import UTC, datetime

    from ..collect.warehouse import WAREHOUSE, current_season
    from ..llm.client import make_engine
    from ..predict.run import OUT, ROOT

    log = ROOT / "data" / "llm_logs" / f"{datetime.now(UTC):%Y-%m}.jsonl"
    client = None if engine == "template" else LLMClient(make_engine(engine), log)
    return debrief_races(client, OUT / "debriefs", WAREHOUSE, OUT / "predictions",
                         current_season(), max_races, force)
