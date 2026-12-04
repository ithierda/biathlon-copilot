"""Rule-based extraction of race conditions from the IBU 'Competition Data Summary' PDF (C82).

The weather block is a 4-column table (30 min before start, at start, 30 min
after start, at end). Cells can hold several words ('Hard packed variable'),
so we use word coordinates: words are merged into phrases, and each phrase is
assigned to the nearest column header. Every extraction is validated by a
Pydantic contract; anything out of range fails loudly instead of being stored.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Literal

import pdfplumber
from pydantic import BaseModel, Field

MOMENTS = ("before_30", "start", "after_30", "end")
ROW_LABELS = {
    "Weather": "weather",
    "Snow Condition": "snow_condition",
    "Snow Temperature": "snow_temp_c",
    "Air Temperature": "air_temp_c",
    "Humidity": "humidity_pct",
    "Wind Direction/Speed": "wind",
}
PHRASE_GAP_PX = 8.0


class ConditionsAt(BaseModel):
    moment: Literal["before_30", "start", "after_30", "end"]
    weather: str | None = None
    snow_condition: str | None = None
    snow_temp_c: float | None = Field(None, ge=-40, le=15)
    air_temp_c: float | None = Field(None, ge=-40, le=30)
    humidity_pct: float | None = Field(None, ge=0, le=100)
    wind_dir: str | None = None
    wind_ms: float | None = Field(None, ge=0, le=40)


class CourseInfo(BaseModel):
    total_length_m: int | None = Field(None, ge=1000, le=30000)
    height_difference_m: int | None = Field(None, ge=0, le=200)
    max_climb_m: int | None = Field(None, ge=0, le=200)
    total_climb_m: int | None = Field(None, ge=0, le=2000)


class RaceConditions(BaseModel):
    """Output contract of the extraction step."""

    race_id: str
    method: Literal["rules", "llm"] = "rules"
    moments: list[ConditionsAt]
    course: CourseInfo


def _phrases(words: list[dict], gap: float = PHRASE_GAP_PX) -> list[tuple[str, float]]:
    """Merge horizontally adjacent words into phrases: (text, x_center)."""
    words = sorted(words, key=lambda w: w["x0"])
    groups: list[list[dict]] = []
    for w in words:
        if groups and w["x0"] - groups[-1][-1]["x1"] <= gap:
            groups[-1].append(w)
        else:
            groups.append([w])
    return [(" ".join(w["text"] for w in g), (g[0]["x0"] + g[-1]["x1"]) / 2) for g in groups]


def _num(text: str | None) -> float | None:
    if not text:
        return None
    m = re.search(r"-?\d+(?:\.\d+)?", text)
    return float(m.group()) if m else None


def parse_weather_block(words: list[dict]) -> list[ConditionsAt]:
    """Parse the weather table from pdfplumber words (dicts with text/x0/x1/top)."""
    # Header row: the line holding 'before' and 'after'
    header_top = next((w["top"] for w in words if w["text"] == "before"), None)
    if header_top is None:
        raise ValueError("weather header not found")
    header = [w for w in words if abs(w["top"] - header_top) < 2]
    centers = [c for _, c in _phrases(header, gap=20.0)]
    if len(centers) != 4:
        raise ValueError(f"expected 4 weather columns, got {len(centers)}")
    label_limit = min(w["x0"] for w in header) - 5

    # Group following lines by vertical position
    rows: dict[float, list[dict]] = {}
    for w in words:
        if w["top"] <= header_top + 2:
            continue
        key = next((k for k in rows if abs(k - w["top"]) < 2), w["top"])
        rows.setdefault(key, []).append(w)

    cells: dict[str, list[str | None]] = {}
    for top in sorted(rows):
        line = rows[top]
        label = " ".join(w["text"] for w in sorted(line, key=lambda w: w["x0"])
                         if w["x1"] <= label_limit)
        field = ROW_LABELS.get(label)
        if field is None:
            if cells:  # first unknown line after the table ends it
                break
            continue
        values: list[str | None] = [None] * 4
        for text, cx in _phrases([w for w in line if w["x0"] > label_limit]):
            col = min(range(4), key=lambda i: abs(centers[i] - cx))
            values[col] = text
        cells[field] = values

    result = []
    for i, moment in enumerate(MOMENTS):
        wind = (cells.get("wind") or [None] * 4)[i]
        wind_dir, wind_ms = None, None
        if wind:
            m = re.match(r"\s*([A-Z-]*)\s*/\s*([\d.]+)\s*m/s", wind)
            if m:
                wind_dir, wind_ms = (m.group(1) or None), float(m.group(2))
        result.append(ConditionsAt(
            moment=moment,
            weather=(cells.get("weather") or [None] * 4)[i],
            snow_condition=(cells.get("snow_condition") or [None] * 4)[i],
            snow_temp_c=_num((cells.get("snow_temp_c") or [None] * 4)[i]),
            air_temp_c=_num((cells.get("air_temp_c") or [None] * 4)[i]),
            humidity_pct=_num((cells.get("humidity_pct") or [None] * 4)[i]),
            wind_dir=wind_dir,
            wind_ms=wind_ms,
        ))
    return result


def parse_course(text: str) -> CourseInfo:
    def grab(label: str) -> int | None:
        m = re.search(label + r"\s+(\d+)\s*m\b", text)
        return int(m.group(1)) if m else None

    return CourseInfo(
        total_length_m=grab(r"Total Course Length"),
        height_difference_m=grab(r"Height Difference"),
        max_climb_m=grab(r"Max\. Climb"),
        total_climb_m=grab(r"Total Climb"),
    )


def extract_conditions(pdf_path: Path, race_id: str) -> RaceConditions:
    with pdfplumber.open(pdf_path) as pdf:
        page = pdf.pages[0]
        words = page.extract_words()
        text = page.extract_text() or ""
    return RaceConditions(race_id=race_id, moments=parse_weather_block(words),
                          course=parse_course(text))
