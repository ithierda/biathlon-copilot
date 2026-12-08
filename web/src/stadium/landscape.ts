// The landscape around the stadium: relief, trails, roads, river, village and forest.
// Plain three.js builders: each returns objects ready to add to the scene.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Field, PAD, Site, XZ, finishRun, lap, rng } from './site';

const SNOW = new THREE.Color(0.93, 0.95, 0.99);
const ROCK = new THREE.Color(0.42, 0.43, 0.46);
const WOOD_FLOOR = new THREE.Color(0.55, 0.62, 0.62);
const FAR_FOREST = new THREE.Color(0.2, 0.27, 0.25);

/** Cheap value noise in [0, 1], enough to break up flat colours. */
function noise(x: number, z: number): number {
  const h = (i: number, j: number) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  return (h(i, j) * (1 - sx) + h(i + 1, j) * sx) * (1 - sz) + (h(i, j + 1) * (1 - sx) + h(i + 1, j + 1) * sx) * sz;
}

function grid(field: Field, drop: number, colour: (x: number, z: number, y: number, up: number, out: THREE.Color) => void,
  skip?: (x: number, z: number) => boolean): THREE.BufferGeometry {
  const { n, nz, step } = field;
  const pos = new Float32Array(n * nz * 3), col = new Float32Array(n * nz * 3);
  for (let j = 0; j < nz; j++) for (let i = 0; i < n; i++) {
    const r = (j * n + i) * 3;
    pos[r] = field.x0 + i * step; pos[r + 1] = field.v[j * n + i] - drop; pos[r + 2] = field.z0 + j * step;
  }
  const index: number[] = [];
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
    if (skip && [a, b, c, d].every(v => skip(pos[v * 3], pos[v * 3 + 2]))) continue;
    index.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const nor = geo.getAttribute('normal'), tmp = new THREE.Color();
  for (let v = 0; v < n * nz; v++) {
    colour(pos[v * 3], pos[v * 3 + 2], pos[v * 3 + 1], nor.getY(v), tmp);
    col[v * 3] = tmp.r; col[v * 3 + 1] = tmp.g; col[v * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

export function terrain(site: Site): THREE.Object3D {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  const ground = (x: number, z: number, _y: number, up: number, out: THREE.Color) => {
    out.copy(SNOW).lerp(WOOD_FLOOR, site.forest.at(x, z) * 0.8);
    out.lerp(ROCK, Math.min(Math.max((0.72 - up) * 4, 0), 0.8));
    out.multiplyScalar(0.96 + 0.06 * noise(x / 40, z / 40));
  };
  // the fine relief replaces the near one where it exists: its rim runs along lines of the near grid
  const core = site.core;
  const near = new THREE.Mesh(grid(site.near, 0, ground, core ? (x, z) => core.inside(x, z) > -0.01 : undefined), mat);
  near.receiveShadow = true;
  const inner = site.near.size / 2 - site.far.step * 1.2;
  const far = new THREE.Mesh(grid(site.far, 4, (x, z, y, up, out) => {
    const wooded = y < 1750 + 150 * noise(x / 700, z / 700) ? 0.35 + 0.6 * noise(x / 260, z / 260) : 0;
    out.copy(SNOW).lerp(FAR_FOREST, up > 0.55 ? wooded : wooded * 0.4);
    out.lerp(ROCK, Math.min(Math.max((0.74 - up) * 3.5, 0), 0.85));
  }, (x, z) => Math.abs(x) < inner && Math.abs(z) < inner), mat);
  const group = new THREE.Group();
  group.add(near, far);
  if (core) {
    const fine = new THREE.Mesh(grid(core, 0, ground), mat);
    fine.receiveShadow = true;
    group.add(fine);
  }
  return group;
}

/** A strip of ground following polylines, laid just above the relief. */
export function ribbon(lines: XZ[][], width: number, height: (x: number, z: number) => number, lift: number, repeat = 6): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], nor: number[] = [], index: number[] = [];
  for (const line of lines) {
    const pts: XZ[] = [];
    for (let i = 0; i < line.length - 1; i++) {
      const [ax, az] = line[i], [bx, bz] = line[i + 1], cuts = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 4));
      for (let k = 0; k < cuts; k++) pts.push([ax + ((bx - ax) * k) / cuts, az + ((bz - az) * k) / cuts]);
    }
    pts.push(line[line.length - 1]);
    if (pts.length < 2) continue;
    const base = pos.length / 3;
    let run = 0;
    pts.forEach((p, i) => {
      const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, pts.length - 1)];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / len, nz = (b[0] - a[0]) / len;
      if (i) run += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
      for (const side of [-1, 1]) {
        const x = p[0] + (nx * side * width) / 2, z = p[1] + (nz * side * width) / 2;
        pos.push(x, height(x, z) + lift, z);
        uv.push(side < 0 ? 0 : 1, run / repeat);
        nor.push(0, 1, 0);
      }
      if (i) index.push(base + i * 2 - 2, base + i * 2 - 1, base + i * 2, base + i * 2 - 1, base + i * 2 + 1, base + i * 2);
    });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  return geo;
}

/** Groomed snow: fine corduroy across the strip and two classic tracks on one side. */
export function groomedTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#e9eff6'; g.fillRect(0, 0, 128, 64);
  for (let y = 0; y < 64; y += 4) { g.fillStyle = 'rgba(150,170,195,0.35)'; g.fillRect(0, y, 128, 1.5); }
  g.fillStyle = 'rgba(120,140,170,0.55)';
  g.fillRect(14, 0, 3, 64); g.fillRect(24, 0, 3, 64);
  g.fillStyle = 'rgba(255,255,255,0.9)'; g.fillRect(0, 0, 3, 64); g.fillRect(125, 0, 3, 64);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** The centre line of the competition loop, in world coordinates, closed and smoothed. */
export function courseCurve(site: Site): THREE.CatmullRomCurve3 {
  const pts = lap(site).map(([x, z]) => new THREE.Vector3(x, site.height(x, z), z));
  return new THREE.CatmullRomCurve3(pts, true, 'centripetal');
}

/** Cuts polylines wherever `hidden` says so: under the stadium, or under the competition loop. */
function cut(lines: XZ[][], hidden: (x: number, z: number) => boolean): XZ[][] {
  const out: XZ[][] = [];
  for (const line of lines) {
    let run: XZ[] = [];
    const flush = () => { if (run.length > 1) out.push(run); run = []; };
    for (let i = 0; i < line.length; i++) {
      const [ax, az] = line[i], [bx, bz] = line[Math.min(i + 1, line.length - 1)];
      const cuts = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 5));
      for (let k = 0; k < (i < line.length - 1 ? cuts : 1); k++) {
        const x = ax + ((bx - ax) * k) / cuts, z = az + ((bz - az) * k) / cuts;
        if (hidden(x, z)) flush(); else run.push([x, z]);
      }
    }
    flush();
  }
  return out;
}

export function paths(site: Site, course: THREE.CatmullRomCurve3): THREE.Object3D {
  const group = new THREE.Group();
  const strip = (geo: THREE.BufferGeometry, mat: THREE.Material, order: number) => {
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true; m.renderOrder = order;
    group.add(m);
  };
  const loop = course.getSpacedPoints(1300).map(p => [p.x, p.z] as XZ);
  // roads and summer paths stop at the stadium, and the paths also where the groomed loop covers them
  const inStadium = (x: number, z: number) => {
    const [X, Z] = site.frame.local(x, z);
    return X > PAD.x0 - 4 && X < PAD.x1 + 4 && Z > PAD.z0 - 4 && Z < PAD.z1 + 4;
  };
  const onLoop = (x: number, z: number) => loop.some(p => (p[0] - x) ** 2 + (p[1] - z) ** 2 < 144);
  const flat = (color: number, offset: number) => new THREE.MeshStandardMaterial({
    color, roughness: 0.95, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset });
  strip(ribbon(cut(site.meta.roads, inStadium), 5, site.height, 0.25), flat(0xc3c9d2, -2), 1);
  strip(ribbon(site.meta.water.filter(w => w.river).map(w => w.line), 9, site.height, 0.2), flat(0x4d6a85, -3), 2);
  strip(ribbon(site.meta.water.filter(w => !w.river).map(w => w.line), 2.5, site.height, 0.2), flat(0x6f8aa3, -3), 2);
  const groomed = new THREE.MeshStandardMaterial({ map: groomedTexture(), roughness: 0.85, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  strip(ribbon(cut(site.meta.trails, (x, z) => inStadium(x, z) || onLoop(x, z)), 5, site.height, 0.3), groomed, 3);
  strip(ribbon([finishRun(site)], 8, site.height, 0.32), groomed, 4);
  strip(ribbon([loop], 7, site.height, 0.38), groomed, 5);
  return group;
}

// ---- village ----
const WALLS = [[0.36, 0.24, 0.15], [0.43, 0.29, 0.18], [0.3, 0.2, 0.13], [0.5, 0.36, 0.24], [0.8, 0.76, 0.68]];

/** Every mapped building as a chalet: timber walls, a snowy gable roof, windows that light up at night. */
export function village(site: Site): { walls: THREE.Mesh; windows: THREE.Mesh } {
  const rand = rng(7), pos: number[] = [], col: number[] = [], win: number[] = [], wcol: number[] = [];
  const tri = (a: number[], b: number[], c: number[], k: number[]) => { pos.push(...a, ...b, ...c); col.push(...k, ...k, ...k); };
  const quad = (a: number[], b: number[], c: number[], d: number[], k: number[]) => { tri(a, b, c, k); tri(a, c, d, k); };
  const roof = [0.93, 0.95, 0.99];
  for (const b of site.meta.buildings) {
    const ring = b.ring;
    let ax = 1, az = 0, best = 0;
    for (let i = 1; i < ring.length; i++) {
      const dx = ring[i][0] - ring[i - 1][0], dz = ring[i][1] - ring[i - 1][1], len = Math.hypot(dx, dz);
      if (len > best) { best = len; ax = dx / len; az = dz / len; }
    }
    const bx = -az, bz = ax;
    const as = ring.map(p => p[0] * ax + p[1] * az), bs = ring.map(p => p[0] * bx + p[1] * bz);
    let hl = (Math.max(...as) - Math.min(...as)) / 2, hw = (Math.max(...bs) - Math.min(...bs)) / 2;
    const ca = (Math.max(...as) + Math.min(...as)) / 2, cb = (Math.max(...bs) + Math.min(...bs)) / 2;
    let ux = ax, uz = az, vx = bx, vz = bz;
    if (hw > hl) { [hl, hw] = [hw, hl]; ux = bx; uz = bz; vx = -ax; vz = -az; }   // the ridge runs along the long side
    const cx = ca * ax + cb * bx, cz = ca * az + cb * bz;
    const [X, Z] = site.frame.local(cx, cz);
    if (hl < 1.5 || hw < 1.5 || (X > PAD.x0 - 6 && X < PAD.x1 + 6 && Z > PAD.z0 - 8 && Z < PAD.z1 + 8)) continue;
    const at = (sa: number, sb: number, y: number, grow = 0) =>
      [cx + ux * sa * (hl + grow) + vx * sb * (hw + grow), y, cz + uz * sa * (hl + grow) + vz * sb * (hw + grow)];
    const ys = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sa, sb]) => { const p = at(sa, sb, 0); return site.height(p[0], p[2]); });
    // measured height when there is one: it is taken high on the roof, so the walls stop below a gable
    const tall = b.h && b.h > 2 ? Math.max(Math.min(b.h, 3 + 3 * hw) - (hw > 9 ? 0 : hw * 0.4), 2.4) : 0;   // capped: trees overhang small roofs
    const y0 = Math.min(...ys) - 0.5;
    const floors = tall ? Math.max(Math.round(tall / 2.8), 1) : b.levels || Math.min(Math.max(Math.round(Math.sqrt(hl * hw) / 3.2), 1), 4);
    const y1 = Math.max(...ys) + (tall || floors * 2.8 + 0.4);
    const wall = WALLS[Math.floor(rand() * WALLS.length)];
    for (const [sa, sb, ta, tb] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]])
      quad(at(sa, sb, y0), at(ta, tb, y0), at(ta, tb, y1), at(sa, sb, y1), wall);
    if (hw > 9) {   // halls and hotels: flat roof
      quad(at(-1, -1, y1), at(1, -1, y1), at(1, 1, y1), at(-1, 1, y1), roof);
    } else {
      const ridge = y1 + hw * 0.55, over = 0.7, eave = y1 - over * 0.55;
      for (const sa of [-1, 1]) tri(at(sa, -1, y1), at(sa, 1, y1), at(sa, 0, ridge), wall);
      for (const sb of [-1, 1]) {
        const reach = hl + over, end = (side: number) => [cx + ux * side * reach, ridge, cz + uz * side * reach];
        quad(at(-1, sb, eave, over), at(1, sb, eave, over), end(1), end(-1), roof);
      }
    }
    // windows on the two long walls
    const count = Math.floor((2 * hl) / 3.2);
    for (let f = 0; f < floors; f++) for (let k = 0; k < count; k++) for (const sb of [-1, 1]) {
      const along = (-1 + (2 * (k + 0.5)) / count) * hl, y = Math.max(...ys) + 1.2 + f * 2.8;
      const p = (da: number, dy: number) => [cx + ux * (along + da) + vx * sb * (hw + 0.06), y + dy, cz + uz * (along + da) + vz * sb * (hw + 0.06)];
      const lit = rand() < 0.55, glow = lit ? [1, 0.72 + rand() * 0.15, 0.38] : [0.05, 0.06, 0.09];
      win.push(...p(-0.55, 0), ...p(0.55, 0), ...p(0.55, 1.2), ...p(-0.55, 0), ...p(0.55, 1.2), ...p(-0.55, 1.2));
      for (let v = 0; v < 6; v++) wcol.push(...glow);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const walls = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }));
  walls.castShadow = false; walls.receiveShadow = true;
  const wgeo = new THREE.BufferGeometry();
  wgeo.setAttribute('position', new THREE.Float32BufferAttribute(win, 3));
  wgeo.setAttribute('color', new THREE.Float32BufferAttribute(wcol, 3));
  const windows = new THREE.Mesh(wgeo, new THREE.MeshBasicMaterial({ color: 0x1d2530, side: THREE.DoubleSide }));
  return { walls, windows };
}

// ---- forest ----
function firGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const paint = (g: THREE.BufferGeometry, bottom: number[], top: number[], y0: number, y1: number) => {
    const p = g.getAttribute('position'), c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const t = Math.min(Math.max((p.getY(i) - y0) / (y1 - y0), 0), 1);
      for (let k = 0; k < 3; k++) c[i * 3 + k] = bottom[k] + (top[k] - bottom[k]) * t;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  };
  // three stacked cones, dark at the skirt and snow-dusted at the tip; unit height
  for (const [y, r, h] of [[0.12, 0.3, 0.45], [0.38, 0.23, 0.38], [0.62, 0.15, 0.38]]) {
    const cone = new THREE.ConeGeometry(r, h, 7, 1, true).translate(0, y + h / 2, 0);
    parts.push(paint(cone, [0.04, 0.19, 0.11], [0.78, 0.87, 0.9], y, y + h));
  }
  parts.push(paint(new THREE.CylinderGeometry(0.035, 0.05, 0.14, 5, 1, true).translate(0, 0.07, 0), [0.22, 0.15, 0.1], [0.22, 0.15, 0.1], 0, 1));
  return mergeGeometries(parts)!;
}

/** Firs wherever the map says forest, away from the stadium and the loop. Close ones cast shadows. */
export function forest(site: Site, course: THREE.CatmullRomCurve3): THREE.Object3D {
  const rand = rng(11), half = site.near.size / 2, keepOff = course.getSpacedPoints(650);
  const branch = finishRun(site);
  for (let i = 1; i < branch.length; i++) for (let k = 0; k < 8; k++)
    keepOff.push(new THREE.Vector3(branch[i - 1][0] + ((branch[i][0] - branch[i - 1][0]) * k) / 8, 0, branch[i - 1][1] + ((branch[i][1] - branch[i - 1][1]) * k) / 8));
  const close: THREE.Matrix4[] = [], away: THREE.Matrix4[] = [];
  const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), s = new THREE.Vector3(), p = new THREE.Vector3();
  const plant = (step: number, from: number, to: number, into: THREE.Matrix4[], scale: number) => {
    for (let z = -half + 20; z < half - 20; z += step) for (let x = -half + 20; x < half - 20; x += step) {
      const px = x + (rand() - 0.5) * step, pz = z + (rand() - 0.5) * step, luck = rand(), size = rand(), turn = rand();
      const d = Math.hypot(px - site.frame.ox, pz - site.frame.oz);
      if (d < from || d >= to || site.forest.at(px, pz) < 0.35 + luck * 0.4) continue;
      const [X, Z] = site.frame.local(px, pz);
      if (X > PAD.x0 - 12 && X < PAD.x1 + 12 && Z > PAD.z0 - 12 && Z < PAD.z1 + 10) continue;
      if (d < 1300 && keepOff.some(c => (c.x - px) ** 2 + (c.z - pz) ** 2 < 100)) continue;
      const h = (13 + size * 11) * scale;
      p.set(px, site.height(px, pz) - 0.3, pz);
      q.setFromAxisAngle(up, turn * Math.PI * 2);
      s.set(h * (0.85 + luck * 0.3), h, h * (0.85 + luck * 0.3));
      into.push(new THREE.Matrix4().compose(p, q, s));
    }
  };
  if (site.trees.length) {
    // measured tree tops: every tree near the loop, the tallest of each 12 m cell further out (drawn wider to fill in)
    for (let i = 0; i < site.trees.length; i += 3) {
      const px = site.trees[i], pz = site.trees[i + 1], h = Math.max(site.trees[i + 2], 5), luck = rand(), turn = rand();
      const [X, Z] = site.frame.local(px, pz);
      if (X > PAD.x0 - 4 && X < PAD.x1 + 4 && Z > PAD.z0 - 4 && Z < PAD.z1 + 4) continue;
      const thinned = !site.core || site.core.inside(px, pz) < -150, d = Math.hypot(px - site.frame.ox, pz - site.frame.oz);
      if (keepOff.some(c => (c.x - px) ** 2 + (c.z - pz) ** 2 < 64)) continue;   // the track is 7 m wide, and no crown may reach over it
      const wide = Math.min(h, 22) * (thinned ? 1.25 : 0.65) * (0.85 + luck * 0.3);
      p.set(px, site.height(px, pz) - 0.3, pz);
      q.setFromAxisAngle(up, turn * Math.PI * 2);
      s.set(wide, h, wide);
      (d < 420 ? close : away).push(new THREE.Matrix4().compose(p, q, s));
    }
  } else {
    plant(8, 0, 420, close, 1);
    plant(15, 420, half, away, 1.35);
  }
  const geo = firGeometry(), mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true, side: THREE.DoubleSide });
  const group = new THREE.Group();
  for (const [list, shadow] of [[close, true], [away, false]] as const) {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.castShadow = shadow; mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return group;
}

/** Lamp posts along the loop. In the evening each one glows and lays a pool of warm light on the snow. */
export function courseLights(site: Site, course: THREE.CatmullRomCurve3): { group: THREE.Group; setNight: (on: boolean) => void } {
  const group = new THREE.Group(), every = 26, count = Math.floor(course.getLength() / every);
  const p = new THREE.Vector3(), t = new THREE.Vector3(), n = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.09, 6.4, 5).translate(0, 3.2, 0),
    new THREE.MeshStandardMaterial({ color: 0x4a545e, roughness: 0.7 }), count);
  const radial = (stops: [number, string][]) => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!, grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    stops.forEach(([at, colour]) => grad.addColorStop(at, colour));
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  const pools = new THREE.InstancedMesh(new THREE.CircleGeometry(15, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({
    map: radial([[0, 'rgba(255,214,150,0.85)'], [0.45, 'rgba(255,196,120,0.3)'], [1, 'rgba(255,190,110,0)']]), transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }), count);
  const heads = new Float32Array(count * 3), m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
  for (let i = 0; i < count; i++) {
    const u = i / count;
    course.getPointAt(u, p); course.getTangentAt(u, t);
    const side = i % 2 ? 1 : -1, x = p.x - t.z * side * 5.2, z = p.z + t.x * side * 5.2, y = site.height(x, z);
    posts.setMatrixAt(i, m.makeTranslation(x, y - 0.2, z));
    heads.set([x, y + 6.3, z], i * 3);
    // the pool lies on the slope under the lamp, on the track's side of the post
    const cx = p.x - t.z * side * 2, cz = p.z + t.x * side * 2;
    n.set(site.height(cx - 3, cz) - site.height(cx + 3, cz), 6, site.height(cx, cz - 3) - site.height(cx, cz + 3)).normalize();
    pools.setMatrixAt(i, m.compose(p.set(cx, site.height(cx, cz) + 0.55, cz), q.setFromUnitVectors(up, n), one));
  }
  pools.renderOrder = 6; pools.frustumCulled = posts.frustumCulled = false;
  const headGeo = new THREE.BufferGeometry();
  headGeo.setAttribute('position', new THREE.BufferAttribute(heads, 3));
  const glow = new THREE.Points(headGeo, new THREE.PointsMaterial({ map: radial([[0, 'rgba(255,244,220,1)'], [0.3, 'rgba(255,220,160,0.5)'], [1, 'rgba(255,210,140,0)']]),
    size: 5, color: new THREE.Color(2.2, 1.9, 1.4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  glow.frustumCulled = false;
  group.add(posts, pools, glow);
  const setNight = (on: boolean) => { pools.visible = glow.visible = on; };
  setNight(false);
  return { group, setNight };
}
