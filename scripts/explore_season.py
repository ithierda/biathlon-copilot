"""Explore one IBU World Cup season: what data is really available?

Usage:
    uv run python scripts/explore_season.py --season 2526

Writes a field inventory to data/exploration/<season>/ (raw samples, gitignored)
and prints a summary. All API calls go through the disk cache.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline"))

from copilot.collect.ibu import IBUClient

OUT = Path(__file__).resolve().parents[1] / "data" / "exploration"
ANALYTIC_TYPES = ["CRST", "RNGT", "STTM", "SKIT", "PURS", "CRS1", "RNG1", "S1TM"]


def keys_with_examples(rows: list[dict], n: int = 3) -> dict[str, list]:
    """Field name -> a few distinct non-null example values."""
    out: dict[str, list] = defaultdict(list)
    for r in rows:
        for k, v in r.items():
            if v not in (None, "", []) and v not in out[k] and len(out[k]) < n:
                out[k].append(v)
        for k in r:
            out.setdefault(k, [])
    return dict(out)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--season", default="2526")
    args = ap.parse_args()
    client = IBUClient()
    out = OUT / args.season
    out.mkdir(parents=True, exist_ok=True)

    events = client.events(args.season, level=1)
    print(f"\n== {len(events)} World Cup events in {args.season}")
    for e in events:
        print(f"  {e['StartDate'][:10]}  {e['ShortDescription']:<35} alt={e.get('Altitude')}  "
              f"UTC+{e.get('UTCOffset')}  org={e.get('OrganizerId')}")

    # All races of the season, grouped by discipline
    races = []
    for e in events:
        for c in client.competitions(e["EventId"]):
            c["_event"] = e["ShortDescription"]
            races.append(c)
    by_disc = defaultdict(list)
    for r in races:
        by_disc[(r["DisciplineId"], r["catId"])].append(r)
    print(f"\n== {len(races)} races")
    for (d, cat), rs in sorted(by_disc.items()):
        print(f"  {d:<3} {cat:<3} x{len(rs):<3} analysis={Counter(r['HasAnalysis'] for r in rs)}")

    # One finished women's race per discipline: inspect results, analytics, reports
    inventory: dict = {"events": keys_with_examples(events), "competitions": keys_with_examples(races)}
    seen = set()
    for r in races:
        d = r["DisciplineId"]
        if d in seen or r.get("ResultStatus") != "OFFICIAL":
            continue
        seen.add(d)
        rid = r["RaceId"]
        print(f"\n== {d}: {r['ShortDescription']} @ {r['_event']} ({rid})")
        res = client.results(rid)
        rows = res.get("Results", [])
        print(f"  Results: {len(rows)} rows; top-level keys={list(res)}")
        inventory[f"results_{d}"] = keys_with_examples(rows)
        (out / f"results_{d}.json").write_text(json.dumps(res, indent=1, ensure_ascii=False))

        for t in ANALYTIC_TYPES:
            try:
                a = client.analytic(rid, t)
            except requests.RequestException as exc:  # some types do not exist for some disciplines
                print(f"  Analytic {t}: error {exc}")
                continue
            arows = a.get("Results", [])
            print(f"  Analytic {t}: {len(arows)} rows")
            if arows:
                inventory[f"analytic_{d}_{t}"] = keys_with_examples(arows)
                (out / f"analytic_{d}_{t}.json").write_text(json.dumps(a, indent=1, ensure_ascii=False))

        rep = client.reports(rid)
        docs = rep.get("Reports", [])
        print(f"  Reports: {len(docs)} documents")
        for doc in docs:
            print(f"    - {doc.get('Title') or doc.get('Description')}: {doc.get('ReportUrl') or doc}")
        (out / f"reports_{d}.json").write_text(json.dumps(rep, indent=1, ensure_ascii=False))

    (out / "inventory.json").write_text(json.dumps(inventory, indent=1, ensure_ascii=False))
    print(f"\nInventory written to {out}/inventory.json  (requests: {client.stats})")


if __name__ == "__main__":
    main()
