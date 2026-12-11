"""Publish the game's races and bets to Supabase, and settle them after the results (D27).

Runs in the data workflow with the service key (GitHub secret, never in the repo). Without
SUPABASE_URL and SUPABASE_SERVICE_KEY it does nothing, so the workflow keeps working before
the game is set up.
"""

from __future__ import annotations

import json
import os
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import polars as pl
import requests

from ..collect.warehouse import WAREHOUSE
from .facts import Draws, happens, market_id


class Supabase:
    def __init__(self, url: str, key: str):
        self.base = url.rstrip("/").removesuffix("/rest/v1") + "/rest/v1"
        self.s = requests.Session()
        self.s.headers.update({"apikey": key, "Content-Type": "application/json"})
        if key.startswith("eyJ"):   # legacy service_role JWT; new sb_secret_ keys go in apikey only
            self.s.headers["Authorization"] = f"Bearer {key}"

    def upsert(self, table: str, rows: list[dict], on: str) -> None:
        if not rows:
            return
        r = self.s.post(f"{self.base}/{table}", params={"on_conflict": on}, data=json.dumps(rows),
                        headers={"Prefer": "resolution=merge-duplicates,return=minimal"}, timeout=30)
        r.raise_for_status()

    def select(self, table: str, **filters: str) -> list[dict]:
        r = self.s.get(f"{self.base}/{table}", params={"select": "*", **filters}, timeout=30)
        r.raise_for_status()
        return r.json()

    def patch(self, table: str, values: dict, **filters: str) -> None:
        r = self.s.patch(f"{self.base}/{table}", params=filters, data=json.dumps(values),
                         headers={"Prefer": "return=minimal"}, timeout=30)
        r.raise_for_status()

    def rpc(self, fn: str, **args) -> object:
        r = self.s.post(f"{self.base}/rpc/{fn}", data=json.dumps(args), timeout=30)
        r.raise_for_status()
        return r.json() if r.content else None


def from_env() -> Supabase | None:
    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_KEY")
    return Supabase(url, key) if url and key else None


def publish(db: Supabase, out: Path, now: datetime | None = None) -> int:
    """Races not started yet: their entries and their bets, with the latest odds."""
    now = now or datetime.now(UTC)
    n = 0
    for path in sorted((out / "markets").glob("*.json")):
        m = json.loads(path.read_text())
        if datetime.fromisoformat(m["start"]) <= now:
            continue
        rid = m["race_id"]
        db.upsert("game_races", [{k: m[k] for k in ("race_id", "label", "discipline", "category", "start")}],
                  on="race_id")
        db.upsert("race_entries", [{"race_id": rid, **e} for e in m["entries"]], on="race_id,ibu_id")
        db.upsert("markets", [{"id": market_id(rid, x["kind"], x["params"]), "race_id": rid,
                               "kind": x["kind"], "params": x["params"], "label": x["label"],
                               "p_model": x["p_model"], "odds": x["odds"], "closes_at": m["start"]}
                              for x in m["markets"]], on="id")
        n += 1
    return n


def result_draws(race_id: str, warehouse: Path = WAREHOUSE) -> Draws | None:
    """The official result as a single draw; None until the race is final."""
    res = pl.read_parquet(warehouse / "results.parquet").filter(
        (pl.col("race_id") == race_id) & ~pl.col("is_team") & ~pl.col("is_start_list"))
    if res.is_empty() or not res["rank"].is_not_null().any():
        return None
    rows = res.to_dicts()
    ok = [r["rank"] is not None for r in rows]
    return Draws(
        ids=[r["entity"] for r in rows], nats=[r["nat"] for r in rows],
        rank=np.array([[r["rank"] if k else np.inf for r, k in zip(rows, ok)]], dtype=float),
        misses=np.array([[r["misses"] if r["misses"] is not None else 99 for r in rows]], dtype=float),
        total=np.array([[r["total_s"] if k and r["total_s"] is not None else np.inf
                         for r, k in zip(rows, ok)]], dtype=float),
        started=np.array([(r["irm"] or "") != "DNS" for r in rows]),
    )


def settle(db: Supabase, now: datetime | None = None, warehouse: Path = WAREHOUSE) -> dict[str, int]:
    """Every started race still open: pay its bets and challenges once the result is final."""
    now = now or datetime.now(UTC)
    final = set(pl.read_parquet(warehouse / "races.parquet").filter(pl.col("is_final"))["race_id"])
    stats = {"races": 0, "bets": 0, "challenges": 0}
    for race in db.select("game_races", status="eq.open", start=f"lt.{now.isoformat()}"):
        rid = race["race_id"]
        d = result_draws(rid, warehouse) if rid in final else None
        if d is None:
            continue
        for m in db.select("markets", race_id=f"eq.{rid}", status="eq.open"):
            hit = happens(d, m["kind"], m["params"])
            out = "void" if hit is None else ("won" if bool(hit[0]) else "lost")
            stats["bets"] += int(db.rpc("settle_market", market=m["id"], outcome=out) or 0)
        for c in db.select("challenges", race_id=f"eq.{rid}", status="eq.open"):
            hit = happens(d, c["kind"], c["params"])
            stats["challenges"] += int(db.rpc("settle_challenge", challenge=c["id"],
                                              outcome=None if hit is None else bool(hit[0])) or 0)
        db.patch("game_races", {"status": "settled"}, race_id=f"eq.{rid}")
        stats["races"] += 1
    return stats
