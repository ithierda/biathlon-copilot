"""Data-quality report for data/warehouse/*.parquet.

Usage: uv run python scripts/check_warehouse.py
"""

from __future__ import annotations

from pathlib import Path

import polars as pl

WH = Path(__file__).resolve().parents[1] / "data" / "warehouse"


def t(name: str) -> pl.DataFrame:
    return pl.read_parquet(WH / f"{name}.parquet")


def main() -> None:
    races, results, bouts, an = t("races"), t("results"), t("bouts"), t("analytics")
    cond, log = t("conditions"), t("extraction_log")
    pl.Config.set_tbl_rows(40)

    print("== Races per season (final / total)")
    print(races.group_by("season").agg(
        pl.len().alias("races"), pl.col("is_final").sum().alias("final")).sort("season"))

    print("\n== Individual races: coverage of totals (CRST) among ranked athletes")
    ranked = results.filter(~pl.col("is_team") & pl.col("rank").is_not_null() & (pl.col("leg") == 0))
    crst = an.filter(pl.col("metric") == "CRST").select("race_id", "entity").unique()
    joined = ranked.join(crst.with_columns(pl.lit(True).alias("has")), on=["race_id", "entity"],
                         how="left")
    print(joined.group_by("season").agg(
        pl.len().alias("ranked"), pl.col("has").fill_null(False).mean().alias("crst_coverage"),
    ).sort("season"))

    print("\n== Consistency: total = course + range + penalty loops (sprints, seconds)")
    sp = races.filter(pl.col("discipline") == "SP").select("race_id")
    wide = (an.filter(pl.col("metric").is_in(["CRST", "RNGT"]) & ~pl.col("is_team"))
            .pivot(on="metric", index=["race_id", "entity", "leg"], values="value_s"))
    chk = (ranked.join(sp, on="race_id").join(wide, on=["race_id", "entity", "leg"])
           .with_columns((pl.col("total_s") - pl.col("CRST") - pl.col("RNGT")).alias("rest_s"))
           .with_columns((pl.col("rest_s") / pl.col("penalties").clip(lower_bound=1))
                         .alias("rest_per_penalty_s")))
    print(chk["rest_s"].describe())
    print("residual per penalty loop (athletes with >=1 penalty):")
    print(chk.filter(pl.col("penalties") >= 1)["rest_per_penalty_s"].describe())

    print("\n== Shooting: overall hit rate by position (individual races)")
    ind = bouts.join(races.select("race_id", "discipline", "season"), on="race_id").filter(
        ~pl.col("discipline").is_in(["RL", "SR"]))
    print(ind.group_by("position").agg(
        pl.len().alias("bouts"), (1 - pl.col("misses").sum() / (5 * pl.len())).alias("hit_rate"),
        (pl.col("misses") == 0).mean().alias("p_clean"),
    ).sort("position"))

    print("\n== Shot-by-shot (live snapshots) vs official per-bout misses (individual races)")
    shots = t("shots")
    ind_races = races.filter(~pl.col("discipline").is_in(["RL", "SR"]) & pl.col("is_final"))
    off = bouts.join(ind_races.select("race_id", "season"), on="race_id").rename(
        {"entity": "ibu_id"})
    mine = shots.group_by("race_id", "ibu_id", "bout").agg(
        (~pl.col("hit")).sum().alias("m"), pl.len().alias("n"))
    agree = off.join(mine, on=["race_id", "ibu_id", "bout"], how="left")
    print(agree.group_by("season").agg(
        pl.len().alias("bouts"),
        ((pl.col("m") == pl.col("misses")) & (pl.col("n") == 5)).fill_null(False).mean()
        .alias("exact_match"),
        pl.col("m").is_null().mean().alias("missing"),
    ).sort("season"))

    print("\n== PDF extraction (C82, rules)")
    print(log.group_by("status").len())
    errs = log.filter(pl.col("status") == "error")
    if errs.height:
        print(errs.select("race_id", "error").head(10))
    print("\nnull rate per condition field:")
    print(cond.select([pl.col(c).is_null().mean().alias(c) for c in cond.columns
                       if c not in ("race_id", "moment")]))
    print("\nsnow conditions:", cond["snow_condition"].value_counts().sort("count", descending=True)
          .head(8).to_dicts())
    at_start = cond.filter(pl.col("moment") == "start")
    print("\nat start:", at_start.select(
        pl.col("air_temp_c").min().alias("air_min"), pl.col("air_temp_c").max().alias("air_max"),
        pl.col("snow_temp_c").min().alias("snow_min"), pl.col("wind_ms").max().alias("wind_max"),
    ).to_dicts())


if __name__ == "__main__":
    main()
