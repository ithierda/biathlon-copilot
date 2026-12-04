"""Collect shot-by-shot data for every race (see session.py) into the warehouse.

One snapshot usually covers several races of the stage, so we download the
snapshot of the first race still missing, extract every race it contains, and
repeat. Extracted races are cached as Parquet under data/cache/shots/; raw
snapshots are never stored.
"""

from __future__ import annotations

import time
from pathlib import Path

import polars as pl

from .ibu import IBUClient
from .session import extract_shots, fetch_changeset
from .warehouse import ROOT, WAREHOUSE, _is_final

SHOT_CACHE = ROOT / "data" / "cache" / "shots"
PAUSE_S = 2.0  # between snapshot downloads (10-15 MB each)


def _paths(season: str, race_id: str) -> tuple[Path, Path]:
    d = SHOT_CACHE / season
    return d / f"{race_id}.shots.parquet", d / f"{race_id}.bouts.parquet"


def _save(season: str, race_id: str, bouts: list[dict], shots: list[dict]) -> None:
    ps, pb = _paths(season, race_id)
    ps.parent.mkdir(parents=True, exist_ok=True)
    pl.DataFrame(shots, infer_schema_length=None).write_parquet(ps)
    pl.DataFrame(bouts, infer_schema_length=None).write_parquet(pb)


def collect_event(client: IBUClient, season: str, event_id: str, verbose: bool = True) -> None:
    comps = sorted((c for c in client.competitions(event_id) if _is_final(c) and c.get("RSC")),
                   key=lambda c: c["StartTime"])
    rsc = {c["RSC"]: c["RaceId"] for c in comps}
    pending = [c["RaceId"] for c in comps if not _paths(season, c["RaceId"])[0].exists()]
    while pending:
        target = pending[-1]  # snapshots are cumulative: the latest race holds the most
        try:
            changeset = fetch_changeset(target, client.get_uncached)
        except Exception as exc:  # noqa: BLE001 - logged, the race is skipped
            if verbose:
                print(f"    {target}: snapshot unavailable ({exc!r:.120})")
            _save(season, target, [], [])
            pending.pop()
            continue
        bouts, shots = extract_shots(changeset, rsc)
        found = {r["race_id"] for r in shots}
        for rid in found & set(pending):
            _save(season, rid, [b for b in bouts if b["race_id"] == rid],
                  [s for s in shots if s["race_id"] == rid])
        if target not in found:  # its own snapshot has no shots: don't loop
            _save(season, target, [], [])
        if verbose:
            print(f"    snapshot {target}: {len(found)} races, {len(shots)} shots")
        pending = [r for r in pending if r not in found and r != target]
        time.sleep(PAUSE_S)


def collect_shots(seasons: list[str], verbose: bool = True) -> dict[str, int]:
    client = IBUClient()
    for season in seasons:
        events = client.events(season, level=1)
        for e in events:
            if verbose:
                print(f"== {season} {e['ShortDescription']}")
            collect_event(client, season, e["EventId"], verbose)
    return write_shots()


def write_shots(out_dir: Path = WAREHOUSE) -> dict[str, int]:
    out_dir.mkdir(parents=True, exist_ok=True)
    counts = {}
    for kind, name in (("shots", "shots"), ("bouts", "live_bouts")):
        files = sorted(SHOT_CACHE.glob(f"*/*.{kind}.parquet"))
        frames = [f for f in (pl.read_parquet(p) for p in files) if f.height]
        df = pl.concat(frames, how="diagonal_relaxed") if frames else pl.DataFrame()
        df.write_parquet(out_dir / f"{name}.parquet")
        counts[name] = df.height
    return counts
