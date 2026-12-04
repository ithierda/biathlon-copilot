"""Narrator eval: same 24 frozen forecasts for every candidate model (D5).

    copilot eval-narrator --build            (re)build the case file from past races
    copilot eval-narrator --engine qwen3-4b  score one engine -> data/evals/narrator/<engine>.json
    copilot eval-narrator --summary          merge all engines -> web/public/data/evals/narrator.json

Measured per engine: JSON validity, verifier pass rate at first try, share of races that end
with an LLM text (not the template), invented numbers, athletes not in the race, shape issues,
latency and generation speed.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime

import numpy as np
import polars as pl

from ..collect.warehouse import WAREHOUSE
from ..llm.client import LLMClient, make_engine
from ..predict.contracts import RaceForecast
from ..predict.data import load_history
from ..predict.model import fit
from ..predict.run import OUT, ROOT, forecast
from .narrator import narrate

CASES = ROOT / "data" / "evals" / "narrator_cases.jsonl"
RESULTS = ROOT / "data" / "evals" / "narrator"
N_CASES = 24


def build_cases(n: int = N_CASES) -> int:
    """A fixed, varied sample of past races (test seasons), forecast as of their start."""
    h = load_history()
    races = h.races.filter(pl.col("final") & pl.col("season").is_in(["2526", "2627"]))
    # spread over disciplines and genders, deterministic
    picked = (races.with_columns(k=pl.col("discipline") + pl.col("category"))
              .group_by("k", maintain_order=True).head(n // 8 + 1).head(n))
    CASES.parent.mkdir(parents=True, exist_ok=True)
    with CASES.open("w") as out:
        for race in picked.iter_rows(named=True):
            f = forecast(h, race, fit(h.before(race["start"]), race["start"]), n=4000)
            if f:
                out.write(f.model_dump_json() + "\n")
    return picked.height


def _other_names() -> list[str]:
    names = pl.read_parquet(WAREHOUSE / "athletes.parquet")["family_name"].drop_nulls()
    return sorted(set(names.to_list()))


def run_engine(spec: str) -> dict:
    cases = [RaceForecast.model_validate_json(x) for x in CASES.read_text().splitlines()]
    client = LLMClient(make_engine(spec))
    others = _other_names()
    explanations = [narrate(f, client, others) for f in cases]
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
        "verified_first_try": share(lambda e: not e["fallback"] and e["attempts"] == 1,
                                    explanations),
        "llm_text_published": share(lambda e: not e["fallback"], explanations),
        "invented_number": share(has("nombre absent"), parsed),
        "athlete_not_in_race": share(has("athlète absent"), parsed),
        "shape_issue": share(lambda g: any(not i.startswith(("nombre", "athlète", "json"))
                                           for i in g.extra.get("issues", [])), parsed),
        "latency_ms_p50": int(np.percentile(lat, 50)) if len(lat) else None,
        "latency_ms_p95": int(np.percentile(lat, 95)) if len(lat) else None,
        "tokens_per_s": round(float(np.median(tps)), 1) if tps else None,
        "examples": [{"race": f.label, **{k: e[k] for k in ("summary", "favourites", "fallback")}}
                     for f, e in list(zip(cases, explanations))[:3]],
        "issues": [{"race_id": g.extra.get("race_id"), "attempt": g.extra.get("attempt"),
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
    p = OUT / "evals" / "narrator.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    return {r["engine"]: r["llm_text_published"] for r in rows}
