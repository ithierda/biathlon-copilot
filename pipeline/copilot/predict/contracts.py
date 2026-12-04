"""Typed contracts of the prediction agent's output (what the site and the narrator read)."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

Prob = Field(ge=0.0, le=1.0)


class AthleteForecast(BaseModel):
    ibu_id: str
    name: str
    nat: str
    bib: str | None = None
    start_gap_s: float = 0.0
    p_win: float = Prob
    p_podium: float = Prob
    p_top10: float = Prob
    rank_median: float
    rank_p10: float
    rank_p90: float
    misses_mean: float = Field(ge=0.0)
    p_clean: float = Prob
    ski_rank_median: float
    behind_median_s: float = Field(ge=0.0)
    # Facts the narrator may quote (all computed here, never by the LLM)
    hit_prone: float = Prob
    hit_standing: float = Prob
    ski_rank_field: int = Field(ge=1, description="rank of the ski rating within this field")
    range_rank_field: int = Field(ge=1, description="rank of the range-time rating in the field")
    races_known: float = Field(ge=0.0, description="effective number of races behind the rating")
    recent: list[int | str] = Field(default_factory=list, description="last results, newest first")


class RaceForecast(BaseModel):
    race_id: str
    label: str
    discipline: str
    category: str
    start: str
    field_source: Literal["start_list", "provisional"]
    n_sims: int
    generated_at: str
    model_version: str
    athletes: list[AthleteForecast]
    explanation: dict | None = None   # filled by the narrator agent (batch LLM), then verified
