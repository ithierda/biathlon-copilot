"""Pronostic narrator: explains a forecast in French, from computed facts only.

Flow:  facts (Python)  ->  LLM writes JSON  ->  verifier checks every number and name
       -> on failure: one retry with the issues listed -> still failing: template text.

The template fallback is written from the same facts, so the site always shows a text,
and the explanation records which path produced it (model, attempts, fallback).
"""

from __future__ import annotations

import hashlib
import json

from pydantic import BaseModel, Field

from ..llm.client import LLMClient, TemplateEngine, load_prompt
from ..predict.contracts import AthleteForecast, RaceForecast
from . import verifier

N_FAVOURITES = 3


class FavouriteText(BaseModel):
    ibu_id: str
    text: str = Field(min_length=10, max_length=320)


class Narration(BaseModel):
    summary: str = Field(min_length=20, max_length=600)
    favourites: list[FavouriteText] = Field(min_length=1, max_length=8)


def _pct(p: float) -> str:
    return f"{round(p * 100)} %" if p >= 0.01 else "moins de 1 %"


def _place(n: int | str) -> str:
    if isinstance(n, str):
        return {"DNF": "abandon", "DSQ": "disqualifié·e", "LAP": "doublé·e"}.get(n, n)
    return "1er" if n == 1 else f"{n}e"


# The IBU feed is ASCII-only: restore the spellings fans expect. Kept short and explicit;
# the same list lives in web/src/lib/format.ts for names shown outside generated texts.
SPELLING = {"OEBERG": "Öberg", "LAEGREID": "Lægreid", "STROEMSHEIM": "Strømsheim", "SOERUM": "Sørum",
            "KUEHN": "Kühn", "Oceane": "Océane", "Emilien": "Émilien", "Smoerdal": "Smørdal"}


def display(name: str) -> str:
    parts = name.split()
    family = [p for p in parts if p.isupper()]
    given = [p for p in parts if p not in family]
    return " ".join([SPELLING.get(p, p) for p in given] + [SPELLING.get(p, p.title()) for p in family])


def family(name: str) -> str:
    return " ".join(p for p in name.split() if p.isupper())


def _athlete_facts(a: AthleteForecast, pursuit: bool) -> str:
    bits = [f"victoire {_pct(a.p_win)}", f"podium {_pct(a.p_podium)}",
            f"top 10 {_pct(a.p_top10)}"]
    if pursuit:
        bits.append("part en tête" if a.start_gap_s == 0
                    else f"part avec {a.start_gap_s:.0f} s de retard")
    bits += [f"ski : {_place(a.ski_rank_field)} du plateau",
             f"rapidité au pas de tir : {_place(a.range_rank_field)} du plateau",
             (f"réussite au tir couché {round(a.hit_prone * 100)} %, debout "
              f"{round(a.hit_standing * 100)} %")]
    if a.recent:
        bits.append("derniers résultats : " + ", ".join(_place(x) for x in a.recent))
    return f"- ibu_id={a.ibu_id} · {display(a.name)} ({a.nat}) : " + " ; ".join(bits)


def facts(f: RaceForecast) -> str:
    fav = f.athletes[:N_FAVOURITES]
    lines = [f"Course : {f.label}, {len(f.athletes)} partants."]
    if f.field_source == "provisional":
        lines.append("La liste de départ n'est pas publiée : plateau de la dernière course.")
    lines.append(f"Favoris (dans l'ordre), sur {f.n_sims} simulations :")
    lines += [_athlete_facts(a, f.discipline == "PU") for a in fav]
    others = f.athletes[N_FAVOURITES:N_FAVOURITES + 3]
    if others:
        lines.append("Suivants : " + ", ".join(
            f"{display(a.name)} (victoire {_pct(a.p_win)})" for a in others))
    return "\n".join(lines)


def template(f: RaceForecast) -> Narration:
    """Deterministic fallback, built from the same facts."""
    fav = f.athletes[:N_FAVOURITES]
    a0 = fav[0]
    fav_word = "favorite" if f.category == "SW" else "favori"
    summary = (f"{display(a0.name)} part {fav_word} avec {_pct(a0.p_win)} de chances de victoire"
               + (f", devant {display(fav[1].name)} ({_pct(fav[1].p_win)})." if len(fav) > 1
                  else "."))
    texts = []
    for a in fav:
        strong = "le ski" if a.ski_rank_field <= a.range_rank_field else "la vitesse au pas de tir"
        texts.append(FavouriteText(ibu_id=a.ibu_id, text=(
            f"{display(a.name)} : podium {_pct(a.p_podium)}, point fort : {strong} "
            f"({_place(min(a.ski_rank_field, a.range_rank_field))} du plateau), "
            f"tir couché {round(a.hit_prone * 100)} % et debout {round(a.hit_standing * 100)} %.")))
    return Narration(summary=summary, favourites=texts)


def facts_hash(text: str, prompt_version: str, model: str) -> str:
    return hashlib.sha1(f"{prompt_version}|{model}|{text}".encode()).hexdigest()[:12]


def narrate(f: RaceForecast, client: LLMClient, other_names: list[str],
            max_attempts: int = 2) -> dict:
    prompt = load_prompt("narrator")
    fx = facts(f)
    expected = [(a.ibu_id, family(a.name)) for a in f.athletes[:N_FAVOURITES]]
    field = [family(a.name) for a in f.athletes]
    key = facts_hash(fx, prompt.version, client.engine.name)
    issues: list[str] = []
    for attempt in range(1, max_attempts + 1):
        extra = "" if not issues else (
            "\n\nTa réponse précédente a été refusée par le vérificateur : "
            + " ; ".join(issues) + ". Corrige en n'utilisant que les FAITS.")
        res = client.json_call("narrator", prompt, Narration, record=False, facts=fx + extra)
        n = res.parsed
        if n is None:
            issues = [res.log.error or "JSON invalide"]
            res.log.extra = {"race_id": f.race_id, "attempt": attempt, "issues": issues}
            client.record(res.log)
            continue
        issues = verifier.check([n.summary, *(x.text for x in n.favourites)], fx, field,
                                other_names)
        issues += verifier.check_form(n.summary, [(x.ibu_id, x.text) for x in n.favourites],
                                      expected)
        res.log.extra = {"race_id": f.race_id, "attempt": attempt, "issues": issues}
        client.record(res.log)
        if not issues:
            return _explanation(n, client.engine.name, key, attempt, False, [], prompt.version)
    n = template(f)
    left = verifier.check([n.summary, *(x.text for x in n.favourites)], fx, field, other_names)
    left += verifier.check_form(n.summary, [(x.ibu_id, x.text) for x in n.favourites], expected)
    return _explanation(n, TemplateEngine.__name__, key, max_attempts, True, issues,
                        prompt.version, verified=not left)


def _explanation(n: Narration, model: str, key: str, attempts: int, fallback: bool,
                 rejected: list[str], version: str, verified: bool = True) -> dict:
    return {
        **json.loads(n.model_dump_json()),
        "verified": verified, "model": "gabarit sans LLM" if fallback else model,
        "prompt": f"narrator@{version}", "attempts": attempts, "fallback": fallback,
        "rejected_issues": rejected, "facts_hash": key,
    }


def narrate_forecasts(client: LLMClient, pdir, now_iso: str, force: bool = False) -> dict:
    """Add an explanation to every forecast of a race not started yet (skip if unchanged)."""
    import polars as pl

    from ..collect.warehouse import WAREHOUSE
    from ..predict.run import _write_if_changed

    names = pl.read_parquet(WAREHOUSE / "athletes.parquet")["family_name"].drop_nulls()
    others = sorted(set(names.to_list()))
    version = load_prompt("narrator").version
    stats = {"narrated": 0, "unchanged": 0, "fallback": 0}
    for p in sorted(pdir.glob("BT*.json")):
        if '"kind":"relay"' in p.read_text():
            continue  # relay forecasts are published without a text for now
        f = RaceForecast.model_validate_json(p.read_text())
        if f.start <= now_iso:
            continue  # frozen
        key = facts_hash(facts(f), version, client.engine.name)
        if not force and f.explanation and f.explanation.get("facts_hash") == key:
            stats["unchanged"] += 1
            continue
        f.explanation = narrate(f, client, others)
        stats["narrated"] += 1
        stats["fallback"] += f.explanation["fallback"]
        _write_if_changed(p, f.model_dump())
    return stats


def template_client() -> LLMClient:
    """Engine that answers the narrator prompt with the template text (no model)."""
    from ..predict.run import OUT

    def render(user: str) -> str:
        race_facts = user.split("\n\n", 1)[1]
        for p in (OUT / "predictions").glob("BT*.json"):
            if '"kind":"relay"' in p.read_text():
                continue
            f = RaceForecast.model_validate_json(p.read_text())
            if facts(f) in race_facts:
                return template(f).model_dump_json()
        return "{}"

    return LLMClient(TemplateEngine(render))


def narrate_cli(engine: str, force: bool = False) -> dict:
    from datetime import UTC, datetime

    from ..llm.client import make_engine
    from ..predict.run import OUT, ROOT

    log = ROOT / "data" / "llm_logs" / f"{datetime.now(UTC):%Y-%m}.jsonl"
    client = template_client() if engine == "template" else LLMClient(make_engine(engine), log)
    now = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    return narrate_forecasts(client, OUT / "predictions", now, force)
