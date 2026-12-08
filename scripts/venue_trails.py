"""Nordic trails and shooting ranges around each World Cup stadium, for the season map.

One-off, run by hand when a venue changes:  uv run python scripts/venue_trails.py
Source: OpenStreetMap (© OpenStreetMap contributors, ODbL), read through the public map API,
one small box per venue. Output: web/public/geo/trails.json, a GeoJSON FeatureCollection whose
features carry `venue` (the IBU stage name) and `kind` ("trail" or "range").
"""

from __future__ import annotations

import json
import re
import time
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VENUES_TS = ROOT / "web" / "src" / "lib" / "venues.ts"
OUT = ROOT / "web" / "public" / "geo" / "trails.json"
API = "https://api.openstreetmap.org/api/0.6/map?bbox={:.4f},{:.4f},{:.4f},{:.4f}"
HALF_KM = 2.2          # half side of the box around the stadium
AGENT = "biathlon-copilot-venue-trails/0.1"


def venues() -> dict[str, tuple[float, float]]:
    """The coordinates live in one place: the site's venues.ts."""
    pat = re.compile(r"'([^']+)': \{ lat: ([\d.]+), lon: ([\d.]+)")
    return {m[1]: (float(m[2]), float(m[3])) for m in pat.finditer(VENUES_TS.read_text())}


def fetch(box: tuple[float, float, float, float], depth: int = 0) -> list[ET.Element]:
    """Roots of the OSM extracts covering `box`; a box with too many nodes is split in four."""
    req = urllib.request.Request(API.format(*box), headers={"User-Agent": AGENT})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            root = ET.fromstring(r.read())
        time.sleep(2)
        return [root]
    except urllib.error.HTTPError as e:
        if e.code != 400 or depth >= 2:
            raise
    w, s, e_, n = box
    mx, my = (w + e_) / 2, (s + n) / 2
    out = []
    for part in ((w, s, mx, my), (mx, s, e_, my), (w, my, mx, n), (mx, my, e_, n)):
        out += fetch(part, depth + 1)
    return out


def features(venue: str, lat: float, lon: float) -> list[dict]:
    import math

    dlat = HALF_KM / 111.0
    dlon = HALF_KM / (111.0 * math.cos(math.radians(lat)))
    feats, seen = [], set()
    for root in fetch((lon - dlon, lat - dlat, lon + dlon, lat + dlat)):
        node = {n.get("id"): [round(float(n.get("lon")), 5), round(float(n.get("lat")), 5)]
                for n in root.iter("node")}
        for way in root.iter("way"):
            if way.get("id") in seen:
                continue
            tags = {t.get("k"): t.get("v") for t in way.findall("tag")}
            kind = ("trail" if "nordic" in tags.get("piste:type", "") else
                    "range" if tags.get("sport") == "biathlon" else None)
            coords = [node[nd.get("ref")] for nd in way.findall("nd") if nd.get("ref") in node]
            if not kind or len(coords) < 2:
                continue
            seen.add(way.get("id"))
            closed = kind == "range" and coords[0] == coords[-1] and len(coords) > 3
            feats.append({"type": "Feature", "properties": {"venue": venue, "kind": kind},
                          "geometry": {"type": "Polygon", "coordinates": [coords]} if closed
                          else {"type": "LineString", "coordinates": coords}})
    return feats


def main() -> None:
    feats = []
    for venue, (lat, lon) in venues().items():
        got = features(venue, lat, lon)
        print(f"{venue:22s} {sum(f['properties']['kind'] == 'trail' for f in got):4d} trails "
              f"{sum(f['properties']['kind'] == 'range' for f in got):2d} ranges")
        feats += got
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"type": "FeatureCollection", "features": feats},
                              ensure_ascii=False, separators=(",", ":")))
    print(f"{OUT.relative_to(ROOT)}: {OUT.stat().st_size / 1024:.0f} kB")


if __name__ == "__main__":
    main()
