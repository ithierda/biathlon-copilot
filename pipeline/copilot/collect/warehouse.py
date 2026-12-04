"""Collection agent: IBU API + official PDFs -> normalized Parquet warehouse.

Tables written to data/warehouse/:
    events, races, results, bouts, analytics, conditions, courses, athletes, extraction_log
Past seasons are served from the disk cache; races that were not final when
cached (current season) are re-fetched.
"""

from __future__ import annotations

import json
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

import polars as pl
import requests

from .conditions import extract_conditions
from .ibu import CACHE_DIR, IBUClient
from .parse import parse_rank, parse_shootings, parse_time

ROOT = Path(__file__).resolve().parents[3]
WAREHOUSE = ROOT / "data" / "warehouse"
PDF_CACHE = ROOT / "data" / "cache" / "pdf"
RELAYS = {"RL", "SR"}
TOTAL_METRICS = ["CRST", "RNGT", "STTM"]
START_LIST_HORIZON = timedelta(days=10)
CANCELLED_AFTER = timedelta(days=2)


def _is_final(comp: dict) -> bool:
    return comp.get("StatusId") == 11 or comp.get("ResultStatus") == "OFFICIAL"


def _gender(cat: str) -> str | None:
    return {"SW": "W", "SM": "M"}.get(cat)


def _entity_key(row: dict) -> str:
    """Athletes have an IBUId; team rows get a synthetic key."""
    return row.get("IBUId") or f"TEAM-{row.get('Nat')}-{row.get('Bib')}"


class Collector:
    def __init__(self, client: IBUClient | None = None, verbose: bool = True) -> None:
        self.client = client or IBUClient()
        self.verbose = verbose
        self.rows: dict[str, list[dict]] = {k: [] for k in (
            "events", "races", "results", "bouts", "analytics", "conditions", "courses",
            "extraction_log")}
        self.athletes: dict[str, dict] = {}
        self.now = datetime.now(UTC)

    def log(self, msg: str) -> None:
        if self.verbose:
            print(msg, flush=True)

    # -- per season ------------------------------------------------------------
    def collect_season(self, season: str, laps: bool, current: bool) -> None:
        events = self.client.get("Events", refresh=current, SeasonId=season, Level=1)
        self.log(f"\n== {season}: {len(events)} events (laps={laps}, current={current})")
        for e in events:
            self.rows["events"].append({
                "season": season, "event_id": e["EventId"], "name": e["ShortDescription"],
                "organizer_id": e.get("OrganizerId"), "nat": e.get("Nat"),
                "start_date": e["StartDate"][:10], "end_date": e["EndDate"][:10],
                "altitude_m": e.get("Altitude"), "utc_offset": e.get("UTCOffset"),
            })
            comps = self.client.get("Competitions", refresh=current, EventId=e["EventId"])
            for c in comps:
                self.collect_race(season, e, c, laps)
            self.log(f"  {e['ShortDescription']:<28} {len(comps)} races  {self.client.stats}")

    # -- per race --------------------------------------------------------------
    def collect_race(self, season: str, event: dict, c: dict, laps: bool) -> None:
        rid, disc = c["RaceId"], c["DisciplineId"]
        start = datetime.fromisoformat(c["StartTime"])
        final = _is_final(c)
        self.rows["races"].append({
            "season": season, "event_id": event["EventId"], "race_id": rid,
            "discipline": disc, "category": c["catId"], "km": c.get("km"),
            "description": c.get("ShortDescription"), "start_time_utc": c["StartTime"],
            "local_utc_offset": c.get("LocalUTCOffset"), "nr_shootings": c.get("NrShootings"),
            "shooting_positions": c.get("ShootingPositions"),
            "penalty_seconds": c.get("PenaltySeconds"), "nr_spare_rounds": c.get("NrSpareRounds"),
            "nr_legs": c.get("NrLegs"), "status": c.get("StatusText"), "is_final": final,
        })
        if not final and start - self.now > START_LIST_HORIZON:
            return  # far-future race: nothing to fetch yet
        if not final and self.now - start > CANCELLED_AFTER:
            return  # never became official: cancelled or abandoned

        # Re-fetch anything that was not final when cached
        cached = self._cached_results(rid)
        refresh = not (cached and cached.get("Competition", {}).get("StatusId") == 11)
        try:
            res = self.client.get("Results", refresh=refresh, RaceId=rid)
        except FileNotFoundError:  # offline rebuild and never fetched
            self.log(f"  (offline) no cached results for {rid}, skipped")
            return
        self._add_results(season, c, res)
        if not final:
            return

        metrics = list(TOTAL_METRICS)
        if laps and disc not in RELAYS and c.get("NrShootings"):
            n = c["NrShootings"]
            metrics += [f"CRS{i}" for i in range(1, n + 2)]
            metrics += [f"RNG{i}" for i in range(1, n + 1)] + [f"S{i}TM" for i in range(1, n + 1)]
        for m in metrics:
            a = self.client.get("AnalyticResults", refresh=refresh, RaceId=rid, TypeId=m)
            for r in a.get("Results", []):
                v = parse_time(r.get("TotalTime"))
                if v is None:
                    continue
                self.rows["analytics"].append({
                    "race_id": rid, "entity": _entity_key(r), "is_team": bool(r.get("IsTeam")),
                    "leg": r.get("Leg") or 0, "metric": m, "value_s": v,
                    "rank": parse_rank(r.get("Rank")),
                })
        self._collect_conditions(season, rid, refresh)

    def _cached_results(self, rid: str) -> dict | None:
        path = self.client._cache_path("Results", {"RaceId": rid})
        return json.loads(path.read_text()) if path.exists() else None

    def _add_results(self, season: str, c: dict, res: dict) -> None:
        rid, relay = c["RaceId"], c["DisciplineId"] in RELAYS
        positions = c.get("ShootingPositions")
        for r in res.get("Results", []):
            key = _entity_key(r)
            bouts = parse_shootings(r.get("Shootings"), positions, relay)
            leg = r.get("Leg") or 0
            self.rows["results"].append({
                "season": season, "race_id": rid, "entity": key, "is_team": bool(r.get("IsTeam")),
                "leg": leg, "name": r.get("Name"), "nat": r.get("Nat"), "bib": r.get("Bib"),
                "rank": parse_rank(r.get("Rank")), "leg_rank": parse_rank(r.get("LegRank")),
                "irm": r.get("IRM"), "total_s": parse_time(r.get("TotalTime")),
                "behind_s": parse_time(r.get("Behind")), "shootings": r.get("Shootings"),
                "misses": sum(b.misses for b in bouts) if bouts else None,
                "penalties": sum(b.penalties for b in bouts) if bouts else None,
                "wc_points": parse_rank(r.get("WC")), "start_time_utc": r.get("StartTime"),
                "start_info": r.get("StartInfo"),
                "pursuit_start_gap_s": parse_time(r.get("StartInfo")) if c["DisciplineId"] == "PU"
                else None,
                "is_start_list": bool(res.get("IsStartList")),
            })
            for b in bouts:
                self.rows["bouts"].append({
                    "race_id": rid, "entity": key, "leg": leg, "bout": b.index,
                    "position": b.position, "misses": b.misses, "penalties": b.penalties,
                    "spares": b.spares,
                })
            if r.get("IBUId") and not r.get("IsTeam"):
                # Latest season wins (seasons are collected in order), like a --merge refresh
                rec = self.athletes.setdefault(r["IBUId"], {"ibu_id": r["IBUId"]})
                latest = {
                    "name": r.get("Name"), "family_name": r.get("FamilyName"),
                    "given_name": r.get("GivenName"), "nat": r.get("Nat"),
                    "gender": _gender(c["catId"]),
                }
                rec.update({k: v for k, v in latest.items() if v is not None})
                for k in latest:
                    rec.setdefault(k, None)

    # -- official PDF: race conditions ------------------------------------------
    def _collect_conditions(self, season: str, rid: str, refresh: bool) -> None:
        reports = self.client.get("Reports2", refresh=refresh, RaceId=rid).get("Reports", [])
        url = next((d["URL"] for d in reports if "/C82" in (d.get("URL") or "")), None)
        log = {"race_id": rid, "document": "C82", "method": "rules", "status": "ok", "error": None}
        if url is None:
            self.rows["extraction_log"].append({**log, "status": "missing"})
            return
        pdf = PDF_CACHE / season / f"{rid}_C82.pdf"
        try:
            if refresh or not pdf.exists():
                time.sleep(0.5)
                resp = requests.get(url, timeout=30)
                resp.raise_for_status()
                pdf.parent.mkdir(parents=True, exist_ok=True)
                pdf.write_bytes(resp.content)
            rc = extract_conditions(pdf, rid)
        except Exception as exc:  # noqa: BLE001 - any failure is logged, never fatal
            self.rows["extraction_log"].append({**log, "status": "error", "error": repr(exc)[:300]})
            return
        numeric = [getattr(m, f) for m in rc.moments
                   for f in ("snow_temp_c", "air_temp_c", "humidity_pct", "wind_ms")]
        if all(v is None for v in numeric):  # layout not recognized (e.g. Olympic C82)
            log = {**log, "status": "empty", "error": "no numeric weather value recognized"}
        elif any(v is None for v in numeric):
            log = {**log, "status": "partial", "error": "some numeric weather values missing"}
        self.rows["extraction_log"].append(log)
        for m in rc.moments:
            self.rows["conditions"].append({"race_id": rid, **m.model_dump()})
        self.rows["courses"].append({"race_id": rid, **rc.course.model_dump()})

    # -- output ----------------------------------------------------------------
    def write(self, out_dir: Path = WAREHOUSE, merge_seasons: set[str] | None = None
              ) -> dict[str, int]:
        """Write all tables. With merge_seasons, replace only those seasons' rows and keep
        the rest of the existing warehouse (incremental refresh in CI)."""
        out_dir.mkdir(parents=True, exist_ok=True)
        tables = {**self.rows, "athletes": list(self.athletes.values())}
        counts = {}
        for name, rows in tables.items():
            df = pl.DataFrame(rows, infer_schema_length=None)
            path = out_dir / f"{name}.parquet"
            if merge_seasons is not None and path.exists():
                df = merge_table(pl.read_parquet(path), df, merge_seasons,
                                 key="ibu_id" if name == "athletes" else None)
            stable_sort(df).write_parquet(path)
            counts[name] = df.height
        manifest = {"generated_at": self.now.isoformat(timespec="seconds"), "rows": counts,
                    "requests": self.client.stats}
        (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=1))
        return counts


def stable_sort(df: pl.DataFrame) -> pl.DataFrame:
    """Deterministic row order, so unchanged data gives byte-identical Parquet files
    (no spurious data commits in CI)."""
    return df.sort(df.columns, nulls_last=True) if df.width else df


def season_of(df: pl.DataFrame) -> pl.Expr:
    """Season id of each row: 'season' column, else from race/event ids ('BT2627...')."""
    if "season" in df.columns:
        return pl.col("season")
    col = "race_id" if "race_id" in df.columns else "event_id"
    return pl.col(col).str.slice(2, 4)


def merge_table(old: pl.DataFrame, new: pl.DataFrame, seasons: set[str],
                key: str | None = None) -> pl.DataFrame:
    """Keep old rows of other seasons, add new rows. Season-less tables (athletes) are
    merged by `key`, new rows winning."""
    if new.height == 0:
        kept = old if key else old.filter(~season_of(old).is_in(list(seasons)))
        return kept
    if key:
        kept = old.filter(~pl.col(key).is_in(new[key].implode()))
    else:
        kept = old.filter(~season_of(old).is_in(list(seasons)))
    return pl.concat([kept, new], how="diagonal_relaxed")


def current_season(today: datetime | None = None) -> str:
    """IBU season id: '2627' from July 2026 to June 2027."""
    d = today or datetime.now(UTC)
    y = d.year if d.month >= 7 else d.year - 1
    return f"{y % 100:02d}{(y + 1) % 100:02d}"


def collect(seasons: list[str], lap_seasons: set[str], offline: bool = False,
            merge: bool = False) -> dict[str, int]:
    col = Collector(IBUClient(cache_dir=CACHE_DIR, offline=offline))
    cur = current_season()
    for s in seasons:
        col.collect_season(s, laps=s in lap_seasons, current=(s == cur and not offline))
    return col.write(merge_seasons=set(seasons) if merge else None)
