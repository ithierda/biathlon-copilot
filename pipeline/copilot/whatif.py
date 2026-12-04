"""« Et si… ? » on a finished race: change targets, replay the ranking (reference version).

Everything else in the race is known, so the replay is exact and needs no randomness:

    new time = real time + (new misses - real misses) x cost of one miss for THIS athlete

* sprint, pursuit, mass start: a penalty loop. Its cost is measured per athlete in this race
  from live timing: time spent in the loop area, minus the ~5 s everyone spends there even
  with no miss, divided by the number of loops. Athletes with no loop that day get the race
  median.
* individual: the rule (60 s per miss, 45 s in the short individual).

Not modelled: in pursuit and mass start, changing one's time would also change who skis
behind whom. The site says so. The browser runs the same function (web/src/lib/whatif.ts);
tests/fixtures/whatif_cases.json keeps both in step.
"""

from __future__ import annotations

from dataclasses import dataclass

import polars as pl

TIME_PENALTY = {"IN", "SI"}


def loop_costs(live_bouts: pl.DataFrame, discipline: str, penalty_seconds: int | None
               ) -> tuple[float, dict[str, float]]:
    """(race default, per-athlete cost of one miss) in seconds."""
    if discipline in TIME_PENALTY:
        return float(penalty_seconds or 60), {}
    lb = live_bouts.filter(pl.col("penalty_time_s").is_not_null())
    if lb.is_empty():
        return 23.0, {}  # typical loop (measured on 5 seasons) when live timing is missing
    base = lb.filter(pl.col("penalties") == 0)["penalty_time_s"].median() or 5.7
    per = (lb.filter(pl.col("penalties") > 0)
           .group_by("ibu_id")
           .agg(((pl.col("penalty_time_s") - base).sum() / pl.col("penalties").sum())
                .alias("loop")))
    per = per.filter(pl.col("loop").is_between(10, 60))
    default = float(per["loop"].median()) if per.height else 23.0
    return round(default, 1), {i: round(v, 1) for i, v in zip(per["ibu_id"], per["loop"])}


@dataclass
class Row:
    id: str
    time: float | None   # finish time in seconds (None: DNF, DSQ...)
    misses: int
    loop: float          # cost of one miss for this athlete


def replay(rows: list[Row], delta: dict[str, int]) -> list[dict]:
    """New times and ranks after changing misses (delta: id -> +/- misses)."""
    out = []
    for r in rows:
        d = max(delta.get(r.id, 0), -r.misses)
        t = None if r.time is None else round(r.time + d * r.loop, 1)
        out.append({"id": r.id, "time": t, "misses": r.misses + d})
    timed = sorted(x["time"] for x in out if x["time"] is not None)
    for x in out:
        x["rank"] = None if x["time"] is None else 1 + sum(1 for t in timed if t < x["time"])
    return sorted(out, key=lambda x: (x["rank"] is None, x["rank"] or 0, x["id"]))
