"""Everything the 3D stadium scene needs for one venue, frozen into the repo (D25).

One-off, run by hand:  uv run python scripts/venue_scene.py "Le Grand Bornand"
(add --course to refresh only the traced competition loop from scripts/courses/<slug>.json)
Sources: IGN LiDAR HD (Licence Ouverte 2.0) for the relief around the stadium, every tree and the
height of the buildings; public elevation tiles (Mapzen terrarium on AWS) for the distant mountains;
OpenStreetMap (© OpenStreetMap contributors, ODbL) for trails, shooting range, building outlines,
roads, water.
Output, in web/public/geo/scene/:
  <slug>.json  metadata and vector features, in local metres (x east, z south, origin = stadium)
  <slug>.bin   row 0 = north, in this order:
               near heights (uint16, decimetres above `near.base`), far heights (same, above `far.base`),
               forest cover (uint8, 0..255) on the near grid,
               core heights (uint16, centimetres above `core.base`, `core.nx` × `core.nz`),
               trees: `trees` × x, then z (uint16, decimetres from the near grid's north-west corner),
               then height (uint8, 5 = 1 m)
The site then loads these two files and calls no third-party service.
"""

from __future__ import annotations

import io
import itertools
import json
import math
import re
import sys
import unicodedata
import urllib.request

import numpy as np
from PIL import Image, ImageDraw
from venue_trails import AGENT, ROOT, fetch, venues

OUT = ROOT / "web" / "public" / "geo" / "scene"
TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
NEAR = {"size": 3200.0, "n": 321}                 # 10 m grid around the stadium
CORE_STEP, CORE_MARGIN = 2.0, 110.0               # fine grid under the loop and the stadium
IGN = ("https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&STYLES=&CRS=EPSG:4326"
       "&FORMAT=image/x-bil;bits=32&LAYERS=IGNF_LIDAR-HD_{layer}_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93"
       "&BBOX={s},{w},{n},{e}&WIDTH={nx}&HEIGHT={nz}")
FAR = {"size": 16000.0, "n": 161, "zoom": 11}     # 100 m grid for the mountains on the horizon
ROADS = {"primary", "secondary", "tertiary", "unclassified", "residential", "service"}


def slug(name: str) -> str:
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", plain.lower()).strip("-")


class Frame:
    """Local tangent plane: metres east (x) and south (z) of the stadium."""

    def __init__(self, lat: float, lon: float) -> None:
        self.lat, self.lon = lat, lon
        self.kx = 111_320.0 * math.cos(math.radians(lat))
        self.kz = 111_132.0

    def xz(self, lon: float, lat: float) -> tuple[float, float]:
        return (lon - self.lon) * self.kx, -(lat - self.lat) * self.kz

    def lonlat(self, x, z):
        return self.lon + x / self.kx, self.lat - z / self.kz


def heights(frame: Frame, size: float, n: int, zoom: int) -> np.ndarray:
    """An n×n grid of altitudes (m) over a square of `size` metres, sampled from terrarium tiles."""
    half = size / 2
    xs = np.linspace(-half, half, n)
    gx, gz = np.meshgrid(xs, xs)
    lon, lat = frame.lonlat(gx, gz)
    scale = 256 * 2 ** zoom
    px = (lon + 180) / 360 * scale
    py = (1 - np.log(np.tan(np.radians(lat)) + 1 / np.cos(np.radians(lat))) / math.pi) / 2 * scale
    tx0, ty0 = int(px.min() // 256), int(py.min() // 256)
    tx1, ty1 = int((px.max() + 1) // 256), int((py.max() + 1) // 256)
    mosaic = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256))
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            req = urllib.request.Request(TILES.format(z=zoom, x=tx, y=ty), headers={"User-Agent": AGENT})
            with urllib.request.urlopen(req, timeout=60) as r:
                rgb = np.asarray(Image.open(io.BytesIO(r.read())).convert("RGB"), dtype=np.float64)
            tile = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
            mosaic[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = tile
    u, v = px - tx0 * 256 - 0.5, py - ty0 * 256 - 0.5
    u0 = np.clip(np.floor(u).astype(int), 0, mosaic.shape[1] - 2)
    v0 = np.clip(np.floor(v).astype(int), 0, mosaic.shape[0] - 2)
    fu, fv = u - u0, v - v0
    return (mosaic[v0, u0] * (1 - fu) * (1 - fv) + mosaic[v0, u0 + 1] * fu * (1 - fv)
            + mosaic[v0 + 1, u0] * (1 - fu) * fv + mosaic[v0 + 1, u0 + 1] * fu * fv)


def ign(frame: Frame, layer: str, x0: float, z0: float, nx: int, nz: int, step: float) -> np.ndarray:
    """IGN LiDAR HD rasters sampled at the nodes of a grid: MNT = ground altitude, MNH = height above ground."""
    out = np.zeros((nz, nx), dtype=np.float32)
    for j in range(0, nz, 1600):
        for i in range(0, nx, 1600):
            w, h = min(1600, nx - i), min(1600, nz - j)
            # the service takes the outer edges of the pixels: half a step beyond the first and last node
            west, north = frame.lonlat(x0 + (i - 0.5) * step, z0 + (j - 0.5) * step)
            east, south = frame.lonlat(x0 + (i + w - 0.5) * step, z0 + (j + h - 0.5) * step)
            req = urllib.request.Request(IGN.format(layer=layer, s=south, w=west, n=north, e=east, nx=w, nz=h),
                                         headers={"User-Agent": AGENT})
            with urllib.request.urlopen(req, timeout=180) as r:
                raw = r.read()
            if len(raw) != w * h * 4:
                raise RuntimeError(f"IGN {layer}: {raw[:200]!r}")
            out[j:j + h, i:i + w] = np.frombuffer(raw, "<f4").reshape(h, w)
    if (out < -1000).any():
        raise RuntimeError(f"IGN {layer}: no data on part of the area")
    return out


def spread(a: np.ndarray, r: int, op=np.maximum) -> np.ndarray:
    """Running maximum (or `op`) over a (2r+1)² window."""
    for axis in (0, 1):
        pad = np.pad(a, [(r, r) if k == axis else (0, 0) for k in (0, 1)], mode="edge")
        a = pad[tuple(slice(0, a.shape[k]) for k in (0, 1))]
        for d in range(1, 2 * r + 1):
            a = op(a, pad[tuple(slice(d, d + a.shape[k]) if k == axis else slice(None) for k in (0, 1))])
    return a


def canopy(frame: Frame, buildings: list, box: tuple[float, float, float, float]) -> tuple[np.ndarray, np.ndarray, list]:
    """From the 1 m height-above-ground raster: forest cover on the near grid, one point per tree top
    (every tree near the loop, the tallest per 12 m cell further out), and the buildings' heights."""
    size, half = NEAR["size"], NEAR["size"] / 2
    n = int(size)
    h = ign(frame, "MNH", -half + 0.5, -half + 0.5, n, n, 1.0)        # cell (j, i) covers 1 m² from the NW corner
    img = Image.new("L", (n, n), 0)
    draw = ImageDraw.Draw(img)
    for b in buildings:
        ring = [(x + half, z + half) for x, z in b["ring"]]
        draw.polygon(ring, fill=255)
        xs, zs = [p[0] for p in ring], [p[1] for p in ring]
        i0, j0 = int(max(0, min(xs))), int(max(0, min(zs)))
        i1, j1 = int(min(n, max(xs) + 1)), int(min(n, max(zs) + 1))
        cells = h[j0:j1, i0:i1][np.asarray(img)[j0:j1, i0:i1] > 0]
        if cells.size > 3:
            b["h"] = round(float(np.percentile(cells, 75)), 1)
    built = spread(np.asarray(img), 3) > 0
    high = np.where(built, 0, h)
    cover = (high > 4).astype(np.float32)[:n - n % 10].reshape(n // 10, 10, n // 10, 10).mean(axis=(1, 3))
    cover = np.pad(cover, ((0, 1), (0, 1)), mode="edge")              # 320 cells → 321 nodes
    soft = spread(high, 1, np.add) / 9
    jj, ii = np.nonzero((soft >= spread(soft, 2)) & (soft > 4))
    x, z, top = ii - half + 0.5, jj - half + 0.5, np.minimum(spread(high, 1)[jj, ii], 50)
    x0, x1, z0, z1 = box
    close = (x > x0 - 150) & (x < x1 + 150) & (z > z0 - 150) & (z < z1 + 150)
    cell = (np.floor(z / 12) * 10000 + np.floor(x / 12)).astype(np.int64)
    order = np.lexsort((-top, cell))
    first = np.ones(order.size, dtype=bool)
    first[1:] = cell[order][1:] != cell[order][:-1]
    keep = close.copy()
    keep[order[first]] = True
    x, z, top = x[keep], z[keep], top[keep]
    trees = (np.round((x + half) * 10).astype("<u2").tobytes() + np.round((z + half) * 10).astype("<u2").tobytes()
             + np.round(top * 5).astype(np.uint8).tobytes())
    return (cover * 255).astype(np.uint8), trees, [int(x.size), int(close.sum())]


def osm(frame: Frame, half: float) -> dict[str, list]:
    """Ways around the stadium, sorted by what the scene does with them."""
    w, n = frame.lonlat(-half, -half)
    e, s = frame.lonlat(half, half)
    out: dict[str, list] = {k: [] for k in ("trails", "range", "forests", "buildings", "roads", "water")}
    seen: set[str] = set()
    for root in fetch((w, s, e, n)):
        node = {nd.get("id"): frame.xz(float(nd.get("lon")), float(nd.get("lat"))) for nd in root.iter("node")}
        ways = {}
        for way in root.iter("way"):
            pts = [node[nd.get("ref")] for nd in way.findall("nd") if nd.get("ref") in node]
            ways[way.get("id")] = pts
            if way.get("id") in seen or len(pts) < 2:
                continue
            seen.add(way.get("id"))
            tags = {t.get("k"): t.get("v") for t in way.findall("tag")}
            line = [[round(x, 1), round(z, 1)] for x, z in pts]
            if "nordic" in tags.get("piste:type", ""):
                out["trails"].append(line)
            elif tags.get("sport") == "biathlon":
                out["range"].append(line)
            elif "building" in tags and len(pts) > 3:
                levels = tags.get("building:levels", "")
                out["buildings"].append({"ring": line, "levels": int(levels) if levels.isdigit() else 0})
            elif tags.get("natural") == "wood" or tags.get("landuse") == "forest":
                out["forests"].append(line)
            elif tags.get("highway") in ROADS:
                out["roads"].append(line)
            elif tags.get("waterway") in ("river", "stream"):
                out["water"].append({"line": line, "river": tags["waterway"] == "river"})
        # forests mapped as multipolygons: keep the outer rings that came whole in this extract
        for rel in root.iter("relation"):
            tags = {t.get("k"): t.get("v") for t in rel.findall("tag")}
            key = "r" + rel.get("id")
            if key in seen or not (tags.get("natural") == "wood" or tags.get("landuse") == "forest"):
                continue
            seen.add(key)
            for m in rel.findall("member"):
                pts = ways.get(m.get("ref"), [])
                if m.get("type") == "way" and m.get("role") != "inner" and len(pts) > 3 and pts[0] == pts[-1]:
                    out["forests"].append([[round(x, 1), round(z, 1)] for x, z in pts])
    return out


def nearest(p, line) -> tuple[float, float, list[float]]:
    """Distance from a point to a polyline, how far along it the closest point is, and that point."""
    best, run = (1e9, 0.0, list(p)), 0.0
    for (ax, az), (bx, bz) in itertools.pairwise(line):
        dx, dz = bx - ax, bz - az
        length = math.hypot(dx, dz) or 1e-9
        t = max(0.0, min(1.0, ((p[0] - ax) * dx + (p[1] - az) * dz) / length ** 2))
        q = [ax + t * dx, az + t * dz]
        d = math.hypot(p[0] - q[0], p[1] - q[1])
        if d < best[0]:
            best = (d, run + t * length, q)
        run += length
    return best


def within(p, ring) -> bool:
    odd = False
    for (ax, az), (bx, bz) in itertools.pairwise(ring):
        if (az > p[1]) != (bz > p[1]) and p[0] < ax + (bx - ax) * (p[1] - az) / (bz - az):
            odd = not odd
    return odd


def fitted(line: list, snaps: list, trails: list, buildings: list, clear: float = 7.5) -> list:
    """A hand-traced line put back on the ground: stretches that follow a mapped ski trail take its
    shape, then every point is pushed out of the buildings until the track clears them."""
    for snap in sorted(snaps, key=lambda s: -s["from"]):
        trail = min(trails, key=lambda t: nearest(snap["near"], t)[0])
        (_, s0, q0), (_, s1, q1) = nearest(line[snap["from"]], trail), nearest(line[snap["to"]], trail)
        marks, run = [], 0.0
        for a, b in itertools.pairwise(trail):
            marks.append((run, a))
            run += math.hypot(b[0] - a[0], b[1] - a[1])
        marks.append((run, trail[-1]))
        between = [list(q) for s, q in marks if min(s0, s1) < s < max(s0, s1)]
        line = line[:snap["from"]] + [q0] + (between if s0 < s1 else between[::-1]) + [q1] + line[snap["to"] + 1:]
    # a point every 6 m or so, except at both ends where the stadium takes over
    dense = line[:2]
    for a, b in itertools.pairwise(line[1:-2]):
        cuts = max(1, math.ceil(math.hypot(b[0] - a[0], b[1] - a[1]) / 6))
        dense += [[a[0] + (b[0] - a[0]) * k / cuts, a[1] + (b[1] - a[1]) * k / cuts] for k in range(1, cuts + 1)]
    dense += line[-2:]
    rings = [b["ring"] for b in buildings]
    boxes = [(min(p[0] for p in r) - clear, max(p[0] for p in r) + clear, min(p[1] for p in r) - clear, max(p[1] for p in r) + clear) for r in rings]
    for _ in range(300):
        push = [[0.0, 0.0] for _ in dense]
        for i in range(2, len(dense) - 2):
            p = dense[i]
            for ring, (x0, x1, z0, z1) in zip(rings, boxes):
                if not (x0 < p[0] < x1 and z0 < p[1] < z1):
                    continue
                d, _, q = nearest(p, ring)
                inside = within(p, ring)
                if not inside and d >= clear:
                    continue
                # out through the nearest wall when inside, straight away from it otherwise
                sign = -1 if inside else 1
                step = min((d + clear if inside else clear - d) + 0.3, 2.0)
                push[i] = [sign * (p[0] - q[0]) / (d or 1e-9) * step, sign * (p[1] - q[1]) / (d or 1e-9) * step]
        if not any(v[0] or v[1] for v in push):
            break
        # the push is shared with the neighbours, so a detour is a curve and the rest of the line stays put
        for _ in range(6):
            push[1:-1] = [[max(abs(b[k]), abs(a[k] + 2 * b[k] + c[k]) / 4) * (1 if a[k] + 2 * b[k] + c[k] >= 0 else -1) for k in (0, 1)]
                          for a, b, c in zip(push[:-2], push[1:-1], push[2:])]
        for i in range(2, len(dense) - 2):
            dense[i] = [dense[i][0] + push[i][0], dense[i][1] + push[i][1]]
    return [[round(x, 1), round(z, 1)] for x, z in dense]


def course(name: str, feats: dict) -> dict:
    """The competition loop traced by hand on the organiser's map (scripts/courses/), in metres,
    fitted to the mapped ski trails and kept clear of the buildings."""
    path = ROOT / "scripts" / "courses" / f"{slug(name)}.json"
    if not path.exists():
        return {}
    c = json.loads(path.read_text())
    g, rot = c["georef"], math.radians(c["georef"]["rotation_deg"])

    def world(p: list[float]) -> list[float]:
        dx, dy = ((p[i] - g["pixel"][i]) / g["pixels_per_metre"] for i in (0, 1))
        return [round(g["world"][0] + dx * math.cos(rot) + dy * math.sin(rot), 1),
                round(g["world"][1] - dx * math.sin(rot) + dy * math.cos(rot), 1)]

    out = fitted([world(p) for p in c["out"]], c.get("snap", []), feats["trails"], feats["buildings"])
    return {"course": {"out": out, "finish": [world(p) for p in c["finish"]]}}


def packed(h: np.ndarray) -> tuple[bytes, float]:
    base = float(np.floor(h.min()))
    return np.round((h - base) * 10).astype("<u2").tobytes(), base


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    name = args[0] if args else "Le Grand Bornand"
    if "--course" in sys.argv:   # only refresh the traced loop, without fetching anything
        path = OUT / f"{slug(name)}.json"
        old = json.loads(path.read_text())
        path.write_text(json.dumps({**old, **course(name, old)}, ensure_ascii=False, separators=(",", ":")))
        print(f"{path.relative_to(ROOT)}: course updated")
        return
    lat, lon = venues()[name]
    frame = Frame(lat, lon)
    half = NEAR["size"] / 2
    far = heights(frame, FAR["size"], FAR["n"], FAR["zoom"])
    feats = osm(frame, half)
    traced = course(name, feats)
    feats.pop("forests")
    # the fine grid covers the loop and the mapped range, on bounds that fall on the near grid's lines
    pts = [p for line in traced.get("course", {}).values() for p in line] + [p for ring in feats["range"] for p in ring]
    lo = [max(-half + 300, math.floor((min(p[k] for p in pts) - CORE_MARGIN) / 10) * 10) for k in (0, 1)]
    hi = [min(half - 300, math.ceil((max(p[k] for p in pts) + CORE_MARGIN) / 10) * 10) for k in (0, 1)]
    nx, nz = (int((hi[k] - lo[k]) / CORE_STEP) + 1 for k in (0, 1))
    core = ign(frame, "MNT", lo[0], lo[1], nx, nz, CORE_STEP)
    # the near grid is the mean of the 2 m ground over each 10 m cell, so nothing aliases
    fine = ign(frame, "MNT", -half - 4, -half - 4, NEAR["n"] * 5, NEAR["n"] * 5, 2.0)
    near = fine.reshape(NEAR["n"], 5, NEAR["n"], 5).mean(axis=(1, 3))
    forest, trees, count = canopy(frame, feats["buildings"], (lo[0], hi[0], lo[1], hi[1]))
    near_b, near_base = packed(near)
    far_b, far_base = packed(far)
    core_base = float(np.floor(core.min()))
    core_b = np.round((core - core_base) * 100).astype("<u2").tobytes()
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"{slug(name)}.bin").write_bytes(near_b + far_b + forest.tobytes() + core_b + trees)
    meta = {"venue": name, "lat": lat, "lon": lon,
            "near": {"size": NEAR["size"], "n": NEAR["n"], "base": near_base},
            "far": {"size": FAR["size"], "n": FAR["n"], "base": far_base},
            "core": {"x0": lo[0], "z0": lo[1], "step": CORE_STEP, "nx": nx, "nz": nz, "base": core_base},
            "trees": count[0], **feats, **traced}
    (OUT / f"{slug(name)}.json").write_text(json.dumps(meta, ensure_ascii=False, separators=(",", ":")))
    print(f"{name}: relief {near.min():.0f}-{near.max():.0f} m (far up to {far.max():.0f} m), "
          f"core {nx}×{nz} at {CORE_STEP:g} m, forest {forest.mean() / 2.55:.0f} %, "
          f"{count[0]} trees ({count[1]} near the loop), "
          + ", ".join(f"{len(v)} {k}" for k, v in feats.items()))
    for ext in ("json", "bin"):
        p = OUT / f"{slug(name)}.{ext}"
        print(f"  {p.relative_to(ROOT)}: {p.stat().st_size / 1024:.0f} kB")


if __name__ == "__main__":
    main()
