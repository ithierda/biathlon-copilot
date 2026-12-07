"""Coach eval: the same 24 frozen (race, athlete) cases for every candidate model.

    copilot eval-debrief --build            (re)build the case file from last season's races
    copilot eval-debrief --engine qwen3-4b  score one engine -> data/evals/debrief/<engine>.json
    copilot eval-debrief --summary          merge all engines -> web/public/data/evals/debrief.json

Same measures as the narrator eval, so the two tables read the same way on the site.
"""

from __future__ import annotations

import json
from dataclasses import asdict
from datetime import UTC, datetime

import numpy as np
import polars as pl

from ..collect.warehouse import WAREHOUSE
from ..llm.client import LLMClient, make_engine
from ..predict.data import INDIVIDUAL
from ..predict.run import OUT, ROOT
from .debrief import Subject, debrief, race_subjects

CASES = ROOT / "data" / "evals" / "debrief_cases.jsonl"
RESULTS = ROOT / "data" / "evals" / "debrief"
N_CASES = 24
SEASON = "2526"   # a finished season: the cases never change


def build_cases(n: int = N_CASES) -> int:
    """8 races spread over disciplines and genders, 3 athletes each (winner, 4th, last picked)."""
    races = (pl.read_parquet(WAREHOUSE / "races.parquet")
             .filter((pl.col("season") == SEASON) & pl.col("is_final")
                     & pl.col("discipline").is_in(INDIVIDUAL))
             .sort("start_time_utc")
             .with_columns(k=pl.col("discipline") + pl.col("category"))
             .group_by("k", maintain_order=True).head(1).head(n // 3))
    CASES.parent.mkdir(parents=True, exist_ok=True)
    count = 0
    with CASES.open("w") as out:
        for race_id in races["race_id"]:
            subs = race_subjects(race_id, WAREHOUSE, OUT / "none")
            for s in [subs[0], subs[3], subs[-1]] if len(subs) >= 4 else subs[:3]:
                out.write(json.dumps(asdict(s), ensure_ascii=False) + "\n")
                count += 1
    return count


def load_cases() -> list[Subject]:
    out = []
    for line in CASES.read_text().splitlines():
        d = json.loads(line)
        d["bouts"] = [tuple(b) for b in d["bouts"]]
        out.append(Subject(**d))
    return out


def run_engine(spec: str) -> dict:
    cases = load_cases()
    client = LLMClient(make_engine(spec))
    names = pl.read_parquet(WAREHOUSE / "athletes.parquet")["family_name"].drop_nulls()
    others = sorted(set(names.to_list()))
    items = [debrief(s, client, others) for s in cases]
    logs = client.logs
    parsed = [g for g in logs if g.json_valid]

    def share(pred, xs) -> float:
        return round(sum(1 for x in xs if pred(x)) / max(len(xs), 1), 4)

    def has(word):
        return lambda g: any(word in i for i in g.extra.get("issues", []))

    lat = np.array([g.latency_ms for g in logs])
    tps = [g.completion_tokens / (g.latency_ms / 1000) for g in logs if g.latency_ms > 0]
    res = {
        "engine": spec, "model": client.engine.name, "cases": len(cases), "calls": len(logs),
        "json_valid": share(lambda g: g.json_valid, logs),
        "verified_first_try": share(lambda e: not e["fallback"] and e["attempts"] == 1, items),
        "llm_text_published": share(lambda e: not e["fallback"], items),
        "invented_number": share(has("nombre absent"), parsed),
        "athlete_not_in_race": share(has("athlète absent"), parsed),
        "latency_ms_p50": int(np.percentile(lat, 50)) if len(lat) else None,
        "latency_ms_p95": int(np.percentile(lat, 95)) if len(lat) else None,
        "tokens_per_s": round(float(np.median(tps)), 1) if tps else None,
        "examples": [{k: e[k] for k in ("name", "rank", "angle", "title", "text", "fallback")}
                     for e in items[:4]],
        "issues": [{"race_id": g.extra.get("race_id"), "ibu_id": g.extra.get("ibu_id"),
                    "attempt": g.extra.get("attempt"),
                    "issues": g.extra.get("issues") or ([g.error] if g.error else [])}
                   for g in logs if g.extra.get("issues") or g.error],
        "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
    }
    RESULTS.mkdir(parents=True, exist_ok=True)
    (RESULTS / f"{spec}.json").write_text(json.dumps(res, ensure_ascii=False, indent=1))
    return res


def summary() -> dict:
    rows = [json.loads(p.read_text()) for p in sorted(RESULTS.glob("*.json"))]
    out = {"cases": N_CASES, "engines": [{k: v for k, v in r.items() if k != "issues"}
                                         for r in rows]}
    p = OUT / "evals" / "debrief.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    return {r["engine"]: r["llm_text_published"] for r in rows}
