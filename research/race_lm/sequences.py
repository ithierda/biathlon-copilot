"""Warehouse -> one token sequence per (race, athlete), for individual races.

A race reads like a sentence: ski lap, 5 shots, ski lap, 5 shots, ..., last ski lap.
Each event carries a kind (ski / prone / standing), a value (how slow the athlete was
compared with the field on that same event) and, for a shot, hit or miss.

Durations are log-ratios to the race median of the same event. This removes the track, the
snow and the day, and also the constant range-entry seconds our reconstructed laps include.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import polars as pl

ROOT = Path(__file__).resolve().parents[2]
WAREHOUSE = ROOT / "data" / "warehouse"

INDIVIDUAL = ("SP", "PU", "MS", "IN", "SI")
TIME_PENALTY = ("IN", "SI")          # misses cost added time, not a skied loop
SKI, PRONE, STANDING = 0, 1, 2
SHOTS = 5
MAX_LEN = 4 * (1 + SHOTS) + 1        # 25 events with four shootings, 13 in a sprint

# Frozen so that the daily data refresh does not move the published results.
CUTOFF = "2026-12-20T00:00:00Z"
SPLITS = {"2223": "train", "2324": "train", "2425": "val", "2526": "test", "2627": "test"}

KEY = ["race_id", "ibu_id"]
MAX_LOG_RATIO = {SKI: 0.5, PRONE: 1.5, STANDING: 1.5}   # beyond: timing glitch or incident


@dataclass
class Sequences:
    """Arrays of shape (n, MAX_LEN), padded on the right; `meta` has one row per sequence."""

    meta: pl.DataFrame
    kind: np.ndarray        # -1 on padding
    shot_nr: np.ndarray     # 1..5 on shots, 0 on ski laps
    value: np.ndarray       # log-ratio to the race median, 0 when unknown
    known: np.ndarray       # False where the duration is missing or implausible
    hit: np.ndarray         # 1 / 0 on shots, -1 elsewhere

    @property
    def is_shot(self) -> np.ndarray:
        return self.hit >= 0


def _races(warehouse: Path) -> pl.DataFrame:
    start = pl.col("start_time_utc").str.to_datetime("%Y-%m-%dT%H:%M:%SZ", time_zone="UTC")
    cutoff = pl.lit(CUTOFF).str.to_datetime("%Y-%m-%dT%H:%M:%SZ", time_zone="UTC")
    return (
        pl.read_parquet(warehouse / "races.parquet")
        .filter(pl.col("discipline").is_in(INDIVIDUAL) & pl.col("is_final"))
        .with_columns(start=start)
        .filter(pl.col("start") < cutoff)
        .select("race_id", "season", "discipline", "category", "start", "nr_shootings",
                "penalty_seconds", positions="shooting_positions")
        .sort("start", "race_id")
    )


def ski_laps(warehouse: Path, races: pl.DataFrame) -> pl.DataFrame:
    """Ski seconds per lap, from range arrival / departure clocks (official laps: 2025-26 on)."""
    results = (
        pl.read_parquet(warehouse / "results.parquet")
        .filter(~pl.col("is_team"))
        .rename({"entity": "ibu_id", "start_time_utc": "own_start"})
        .join(races, on="race_id", suffix="_race")
        .with_columns(
            own_start=pl.col("own_start").str.to_datetime("%Y-%m-%dT%H:%M:%SZ", time_zone="UTC"))
        .with_columns(
            # Staggered starts have an own start time; a pursuit starts at race start + gap.
            start_s=pl.coalesce("own_start", "start").dt.epoch("us") / 1e6
            + pl.col("pursuit_start_gap_s").fill_null(0.0),
            # total_s counts from the start of the race (pursuit) or of the athlete, and
            # includes the added minutes in individual races.
            finish_s=pl.coalesce("own_start", "start").dt.epoch("us") / 1e6 + pl.col("total_s")
            - pl.when(pl.col("discipline").is_in(TIME_PENALTY))
            .then(pl.col("misses") * pl.col("penalty_seconds")).otherwise(0),
        )
        .select(*KEY, "nr_shootings", "start_s", "finish_s")
    )
    bouts = (
        pl.read_parquet(warehouse / "live_bouts.parquet")
        .join(races.select("race_id", "discipline"), on="race_id")
        .select(
            *KEY, "bout",
            arrival_s=pl.col("arrival_daytime_us") / 1e6,
            # Time at which skiing resumes on the course: after the penalty loop, if any.
            resume_s=pl.col("departure_daytime_us") / 1e6
            + pl.when(pl.col("discipline").is_in(TIME_PENALTY))
            .then(0.0).otherwise(pl.col("penalty_time_s").fill_null(0.0)),
        )
        .unique([*KEY, "bout"], keep="first", maintain_order=True)
    )
    laps = (
        results.with_columns(lap=pl.int_ranges(1, pl.col("nr_shootings") + 2)).explode("lap")
        .join(bouts.select(*KEY, lap="bout", arrival_s="arrival_s"), on=[*KEY, "lap"], how="left")
        .join(bouts.select(*KEY, lap=pl.col("bout") + 1, resume_s="resume_s"),
              on=[*KEY, "lap"], how="left")
        .with_columns(
            seconds=pl.when(pl.col("lap") > pl.col("nr_shootings"))
            .then(pl.col("finish_s")).otherwise(pl.col("arrival_s"))
            - pl.when(pl.col("lap") == 1).then(pl.col("start_s")).otherwise(pl.col("resume_s")))
    )
    return laps.select(*KEY, bout="lap", seconds="seconds")


def event_table(warehouse: Path = WAREHOUSE) -> tuple[pl.DataFrame, pl.DataFrame]:
    """(events, races): one row per event, for athletes who completed every shooting."""
    races = _races(warehouse)
    shots = (
        pl.read_parquet(warehouse / "shots.parquet")
        .join(races.select("race_id", "nr_shootings", "positions"), on="race_id")
        .filter(pl.col("shot_nr").is_between(1, SHOTS)
                & (pl.col("bout") <= pl.col("nr_shootings")))
        .unique([*KEY, "bout", "shot_nr"], keep="first", maintain_order=True)
        .with_columns(position=pl.col("positions").str.slice(pl.col("bout") - 1, 1))
        .with_columns(kind=pl.col("position").replace_strict({"P": PRONE, "S": STANDING},
                                                             return_dtype=pl.Int64))
    )
    complete = (
        shots.group_by(*KEY, "nr_shootings").len()
        .filter(pl.col("len") == SHOTS * pl.col("nr_shootings")).select(KEY)
    )
    ski = ski_laps(warehouse, races).with_columns(
        kind=pl.lit(SKI, pl.Int64), shot_nr=pl.lit(0, pl.Int64), hit=pl.lit(-1, pl.Int64))
    columns = [*KEY, "bout", "shot_nr", "kind", "seconds", "hit"]
    events = pl.concat([
        ski.select(columns),
        shots.with_columns(seconds=pl.col("interval_s"),
                           hit=pl.col("hit").cast(pl.Int64)).select(columns),
    ]).join(complete, on=KEY)

    log_s = pl.when(pl.col("seconds") > 0).then(pl.col("seconds")).log()
    events = (
        events.with_columns(log_s=log_s)
        .with_columns(ratio=pl.col("log_s") - pl.col("log_s").median().over(
            "race_id", "bout", "shot_nr"))
        .with_columns(known=(pl.col("ratio").abs() <= pl.col("kind").replace_strict(
            MAX_LOG_RATIO, return_dtype=pl.Float64)).fill_null(False))
        .with_columns(value=pl.when("known").then("ratio").otherwise(0.0))
        .join(races.select("race_id", "start"), on="race_id")
        .sort("start", *KEY, "bout", "shot_nr")     # shot_nr 0 puts the lap before its shots
    )
    return events, races


def build(warehouse: Path = WAREHOUSE) -> Sequences:
    events, races = event_table(warehouse)
    events = events.with_columns(t=pl.int_range(pl.len()).over(KEY))
    meta = (
        events.select(KEY).unique(maintain_order=True)
        .join(races, on="race_id", maintain_order="left")
        .join(pl.read_parquet(warehouse / "athletes.parquet").select("ibu_id", "name", "nat"),
              on="ibu_id", how="left", maintain_order="left")
        .with_columns(split=pl.col("season").replace_strict(SPLITS))
        .with_row_index("seq")
    )
    events = events.join(meta.select(*KEY, "seq"), on=KEY, maintain_order="left")
    at = (events["seq"].to_numpy(), events["t"].to_numpy())

    def grid(column: str, fill, dtype) -> np.ndarray:
        out = np.full((meta.height, MAX_LEN), fill, dtype=dtype)
        out[at] = events[column].to_numpy()
        return out

    return Sequences(
        meta=meta, kind=grid("kind", -1, np.int64), shot_nr=grid("shot_nr", 0, np.int64),
        value=grid("value", 0.0, np.float32), known=grid("known", False, bool),
        hit=grid("hit", -1, np.int64),
    )


def check_against_official(warehouse: Path = WAREHOUSE) -> dict:
    """How well do our reconstructed laps and shots match the official tables?"""
    events, _ = event_table(warehouse)
    official = (
        pl.read_parquet(warehouse / "analytics.parquet")
        .filter(pl.col("metric").str.contains(r"^CRS\d$") & (pl.col("value_s") > 0))
        .select("race_id", ibu_id="entity", bout=pl.col("metric").str.slice(3).cast(pl.Int64),
                official=pl.col("value_s").log())
        .with_columns(official=pl.col("official")
                      - pl.col("official").median().over("race_id", "bout"))
    )
    laps = events.filter((pl.col("kind") == SKI) & pl.col("known")).join(
        official, on=[*KEY, "bout"])
    bouts = (
        events.filter(pl.col("kind") != SKI).group_by(*KEY, "bout")
        .agg(misses=(1 - pl.col("hit")).sum())
        .join(pl.read_parquet(warehouse / "bouts.parquet").select(
            "race_id", "bout", ibu_id="entity", official="misses"), on=[*KEY, "bout"])
    )
    return {
        "laps_compared": laps.height,
        "lap_correlation": laps.select(pl.corr("value", "official")).item(),
        "lap_median_abs_error_pct":
            100 * laps.select((pl.col("value") - pl.col("official")).abs().median()).item(),
        "lap_correlation_by_lap": {
            str(k): v for k, v in laps.group_by("bout").agg(
                pl.corr("value", "official").alias("c")).sort("bout").iter_rows()},
        "bouts_compared": bouts.height,
        "bouts_same_misses": (bouts["misses"] == bouts["official"]).mean(),
    }
