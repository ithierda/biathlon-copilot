"""Warehouse -> the long tables the prediction engine learns from.

Only individual races are used (sprint, pursuit, mass start, individual, short individual).
A finish time breaks down as: start gap + ski time (CRST) + range time (RNGT) + cost per miss
+ a small constant. On 5 seasons the residual of that breakdown is 10-15 s (see D13).
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import polars as pl

from ..collect.warehouse import WAREHOUSE

INDIVIDUAL = ("SP", "PU", "MS", "IN", "SI")
SHOTS_PER_BOUT = 5


@dataclass
class History:
    """Everything the models need, one row per (race, athlete) or (race, athlete, bout)."""

    races: pl.DataFrame     # race_id, season, discipline, category, start (datetime), positions, ...
    entries: pl.DataFrame   # race_id, ibu_id, name, nat, bib, rank, irm, gap_s, started, finished
    ski: pl.DataFrame       # race_id, ibu_id, ski_s (CRST), log_ski
    range_: pl.DataFrame    # race_id, ibu_id, range_s (RNGT), per_bout_s
    bouts: pl.DataFrame     # race_id, ibu_id, bout, position (P/S), misses
    times: pl.DataFrame     # race_id, ibu_id, total_s, gap_s, ski_s, range_s, misses

    def before(self, cutoff) -> History:
        """Rows of finished races that started strictly before `cutoff` (no leakage)."""
        ids = self.races.filter(pl.col("final") & (pl.col("start") < cutoff))["race_id"]
        keep = pl.col("race_id").is_in(ids.implode())
        return History(
            races=self.races.filter(keep), entries=self.entries.filter(keep),
            ski=self.ski.filter(keep), range_=self.range_.filter(keep),
            bouts=self.bouts.filter(keep), times=self.times.filter(keep),
        )


def load_history(warehouse: Path = WAREHOUSE) -> History:
    def t(name: str) -> pl.DataFrame:
        return pl.read_parquet(warehouse / f"{name}.parquet")

    races = (
        t("races")
        .filter(pl.col("discipline").is_in(INDIVIDUAL))
        .with_columns(
            start=pl.col("start_time_utc").str.to_datetime("%Y-%m-%dT%H:%M:%SZ", time_zone="UTC"),
            final=pl.col("is_final"),
            positions=pl.col("shooting_positions"),
        )
        .select("race_id", "season", "event_id", "discipline", "category", "km", "start",
                "final", "positions", "nr_shootings", "penalty_seconds")
        .sort("start")
    )
    ids = races["race_id"].implode()
    res = t("results").filter(pl.col("race_id").is_in(ids) & ~pl.col("is_team"))
    entries = res.select(
        "race_id", pl.col("entity").alias("ibu_id"), "name", "nat", "bib", "rank", "irm",
        "wc_points", "is_start_list",
        gap_s=pl.col("pursuit_start_gap_s").fill_null(0.0),
        started=pl.col("irm").fill_null("") != "DNS",
        finished=pl.col("rank").is_not_null(),
    )
    an = (
        t("analytics")
        .filter(pl.col("race_id").is_in(ids) & pl.col("metric").is_in(["CRST", "RNGT"]))
        .pivot(on="metric", index=["race_id", "entity"], values="value_s",
               aggregate_function="first")
        .rename({"entity": "ibu_id", "CRST": "ski_s", "RNGT": "range_s"})
    )
    ski = an.filter(pl.col("ski_s") > 0).select(
        "race_id", "ibu_id", "ski_s", log_ski=pl.col("ski_s").log())
    range_ = (
        an.filter(pl.col("range_s") > 0)
        .join(races.select("race_id", "nr_shootings"), on="race_id")
        .select("race_id", "ibu_id", "range_s",
                per_bout_s=pl.col("range_s") / pl.col("nr_shootings"))
    )
    bouts = (
        t("bouts")
        .filter(pl.col("race_id").is_in(ids))
        .select("race_id", pl.col("entity").alias("ibu_id"), "bout", "position", "misses")
        .filter(pl.col("misses").is_between(0, SHOTS_PER_BOUT))
    )
    times = (
        res.filter(pl.col("total_s").is_not_null() & pl.col("rank").is_not_null())
        .select("race_id", pl.col("entity").alias("ibu_id"), "total_s", "misses",
                gap_s=pl.col("pursuit_start_gap_s").fill_null(0.0))
        .join(an, on=["race_id", "ibu_id"])
        .drop_nulls()
    )
    return History(races, entries, ski, range_, bouts, times)
