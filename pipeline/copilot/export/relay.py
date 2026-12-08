"""Relay results: what each leg did, and where the team stood at each exchange.

Pure arithmetic on the official results (no model, no LLM). The feed gives, for every leg, the
cumulative team time at the exchange; the leg's own time is the difference with the previous one.
"""

from __future__ import annotations

import polars as pl


def _bouts(shootings: str | None) -> list[dict]:
    """'0+1 2+3' -> per bout: penalty loops and spare rounds used."""
    out = []
    for part in (shootings or "").split():
        loops, _, spares = part.partition("+")
        if loops.isdigit() and spares.isdigit():
            out.append({"loops": int(loops), "spares": int(spares)})
    return out


def team_legs(rr: pl.DataFrame, analytics: pl.DataFrame) -> dict[str, list[dict]]:
    """Legs of every team in one relay, keyed by bib (athletes can race for another nation
    than the one in their id, so the bib is the only safe link between a team and its legs)."""
    legs = rr.filter(pl.col("leg") > 0).sort(["bib", "leg"])
    if legs.is_empty():
        return {}
    ski = analytics.filter((pl.col("metric") == "CRST") & (pl.col("leg") > 0)).select(
        "entity", "leg", pl.col("value_s").alias("ski_s"))
    legs = legs.join(ski, on=["entity", "leg"], how="left").sort(["bib", "leg"]).with_columns(
        (pl.col("total_s") - pl.col("total_s").shift(1).over("bib").fill_null(0.0)).alias("leg_s"))
    # A lapped team has no time from the leg where it was stopped: nothing to rank after that.
    legs = legs.with_columns(
        pl.when(pl.col("total_s").is_null()).then(None).otherwise(pl.col("leg_s")).alias("leg_s"))
    legs = legs.with_columns(
        pl.col("total_s").rank("min").over("leg").cast(pl.Int64).alias("position"),
        pl.col("leg_s").rank("min").over("leg").cast(pl.Int64).alias("leg_rank"),
        pl.col("ski_s").rank("min").over("leg").cast(pl.Int64).alias("ski_rank"))
    out: dict[str, list[dict]] = {}
    for x in legs.iter_rows(named=True):
        out.setdefault(x["bib"], []).append({
            "leg": x["leg"], "name": x["name"], "id": x["entity"],
            "time": None if x["leg_s"] is None else round(x["leg_s"], 1), "time_rank": x["leg_rank"],
            "position": x["position"], "behind": x["behind_s"],
            "ski": x["ski_s"], "ski_rank": x["ski_rank"], "bouts": _bouts(x["shootings"]),
        })
    return out
