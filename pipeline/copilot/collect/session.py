"""Shot-by-shot data from the IBU live-timing session snapshots.

biathlonresults.com replays every race from a "session" snapshot (Siwidata
object server): `api/SessionInfo?RaceId=` returns a short-lived read token for
`ibu.blob.core.windows.net/sessions/<race>.initchangeset.session.js`, a
raw-deflate + base64 changeset (prefixed by one format char) that rebuilds the
race object graph. Relevant path:

    Starter --RaceData{"S1","S2",...}--> BTHShooting --Shots--> [BTHShot]
    Starter --Competitor--> Competitor.IFId (= IBU id)

Times are integers in microseconds. A snapshot is 10-15 MB compressed
(~60 MB of JSON), so we keep only the extracted shots, never the raw blob.
"""

from __future__ import annotations

import base64
import json
import zlib
from typing import Any

import requests

US = 1_000_000  # microseconds per second


def decode_changeset(text: str) -> dict:
    """Format char ('D' = deflate, else plain) + base64(raw deflate(JSON))."""
    if text and text[0] == "D":
        body = text[1:]
        raw = zlib.decompress(base64.b64decode(body + "=" * (-len(body) % 4)), -15)
        text = raw.decode("utf-8")
    elif text and not text.lstrip("﻿").startswith("{"):
        text = text[1:]
    return json.loads(text.lstrip("﻿"))


def build_objects(changeset: dict) -> dict[str, dict[str, Any]]:
    """Replay the changeset ops into {local_id: {prop: value, '_items': [...], '_keys': {}}}.

    Ops: 7 = string table entry, 1 = create object, 2 = set property,
    4 = add to collection (plain list, or dict item {"KV": key, "VV": guid}).
    Dict items reference objects by GUID; the string table maps local ids to GUIDs.
    """
    ops = changeset["O"]
    strings = {o["X"]: o["V"] for o in ops if o.get("O") == 7}
    by_guid: dict[str, str] = {}
    objs: dict[str, dict[str, Any]] = {}

    def obj(local: str) -> dict[str, Any]:
        return objs.setdefault(local, {"_items": [], "_keys": {}})

    for o in ops:
        kind = o.get("O")
        if kind == 1:
            obj(o["I"])
            guid = strings.get(o["I"])
            if guid:
                by_guid[guid] = o["I"]
        elif kind == 2:
            obj(o["I"])[o["X"]] = o.get("V")
        elif kind == 4:
            v = o.get("V")
            if isinstance(v, str) and v.startswith("{"):
                item = json.loads(v)
                obj(o["I"])["_keys"][item.get("KV")] = item.get("VV")
            else:
                obj(o["I"])["_items"].append(v)
    # resolve dict values given as GUIDs to local ids
    for ob in objs.values():
        ob["_keys"] = {k: by_guid.get(v, v) for k, v in ob["_keys"].items()}
    return objs


def extract_shots(changeset: dict, rsc_to_race: dict[str, str]) -> tuple[list[dict], list[dict]]:
    """Return (bouts, shots) rows for every starter of the races found in the snapshot.

    A snapshot usually holds every race of the stage. Starters belong to a Unit
    whose Code is the race RSC (also given by the Competitions endpoint), which
    `rsc_to_race` maps to our race id; units not in the mapping are skipped.
    """
    objs = build_objects(changeset)
    bouts, shots = [], []
    for ob in objs.values():
        race_data = ob.get("RaceData")
        if not race_data or "Bib" not in ob or race_data not in objs:
            continue  # not a Starter
        race_id = rsc_to_race.get(objs.get(ob.get("Unit") or "", {}).get("Code"))
        if race_id is None:
            continue
        comp = objs.get(ob.get("Competitor") or "", {})
        ibu_id = comp.get("IFId") or comp.get("Code")
        for code, sid in objs[race_data]["_keys"].items():
            if not (isinstance(code, str) and code.startswith("S") and code[1:].isdigit()):
                continue
            sh = objs.get(sid, {})
            if "ShotCount" not in sh:
                continue
            bout = int(code[1:])
            bouts.append({
                "race_id": race_id, "ibu_id": ibu_id, "bib": ob.get("Bib"), "bout": bout,
                "lane": sh.get("LaneNr"), "target_order": sh.get("Target"),
                "missed": sh.get("MissedShots"), "penalties": sh.get("Penalties"),
                "spare_rounds": sh.get("SpareRounds"),
                "shooting_time_s": _sec(sh.get("ShootingTime")),
                "penalty_time_s": _sec(sh.get("PenaltyTime")),
                "arrival_daytime_us": sh.get("ArrivalTime"),
                "departure_daytime_us": sh.get("DepartureTime"),
            })
            for shot_id in objs.get(sh.get("Shots") or "", {}).get("_items", []):
                s = objs.get(shot_id, {})
                if "ShotNr" not in s:
                    continue
                shots.append({
                    "race_id": race_id, "ibu_id": ibu_id, "bib": ob.get("Bib"), "bout": bout,
                    "shot_nr": s["ShotNr"], "target_nr": s.get("TargetNr"),
                    "hit": s.get("Hit"), "interval_s": _sec(s.get("IntervalTime")),
                    "daytime_us": s.get("DayTime"), "wind_mps": s.get("WindMPS"),
                    "wind_deg": s.get("WindDegrees"),
                })
    return bouts, shots


def _sec(us: int | None) -> float | None:
    return None if us is None else round(us / US, 2)


def fetch_changeset(race_id: str, api_get, timeout: int = 120) -> dict:
    """api_get(method, **params) -> JSON; must not cache (the read token expires)."""
    info = api_get("SessionInfo", RaceId=race_id)
    url = f"{info['FullUri']}?{info['SASToken']}"
    resp = requests.get(url, timeout=timeout)
    resp.raise_for_status()
    return decode_changeset(resp.text)
