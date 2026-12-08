// The frozen data of one venue (scripts/venue_scene.py) and the stadium's place in it.
// World frame: metres, x east, y up, z south, origin at the venue's coordinates.
// Stadium frame ("local"): X along the firing line, Z from the firing line towards the targets.

export type XZ = [number, number];

export type SceneMeta = {
  venue: string; lat: number; lon: number;
  near: { size: number; n: number; base: number };
  far: { size: number; n: number; base: number };
  trails: XZ[][]; range: XZ[][]; roads: XZ[][];
  buildings: { ring: XZ[]; levels: number }[];
  water: { line: XZ[]; river: boolean }[];
};

/** A square grid of values centred on the origin, read with bilinear interpolation. */
export class Field {
  constructor(readonly size: number, readonly n: number, readonly v: Float32Array) {}
  get step() { return this.size / (this.n - 1); }
  at(x: number, z: number): number {
    const k = (this.n - 1) / this.size, top = this.n - 1.001;
    const gx = Math.min(Math.max((x + this.size / 2) * k, 0), top);
    const gz = Math.min(Math.max((z + this.size / 2) * k, 0), top);
    const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j, r = j * this.n + i;
    const v = this.v;
    return v[r] * (1 - fx) * (1 - fz) + v[r + 1] * fx * (1 - fz) + v[r + this.n] * (1 - fx) * fz + v[r + this.n + 1] * fx * fz;
  }
}

export type Frame = {
  ox: number; oz: number; y: number; angle: number;
  world: (X: number, Z: number) => XZ;
  local: (x: number, z: number) => XZ;
};

export type Site = { meta: SceneMeta; near: Field; far: Field; forest: Field; frame: Frame; height: (x: number, z: number) => number };

// ---- the stadium, in its own frame (regulation sizes; the placement is ours, see D25) ----
export const LANES = 30;
export const LANE_W = 2.75;
export const FIRE_Z = -30;        // firing line
export const TARGET_Z = 20;       // 50 m further
export const RANGE_HALF = (LANES * LANE_W) / 2;
export const TRACK_Z = -51;       // centre of the start/finish straight
export const STAND_Z = -60;       // front of the grandstand
export const PENALTY = { x: 80.5, z: -18, half: 18.65, r: 12 };   // 2 × 37.3 m + 2π × 12 m ≈ 150 m
export const PAD = { x0: -130, x1: 124, z0: -86, z1: 23 };        // flattened ground

/** Lane 1 is on the right of a shooter facing the targets. */
export const laneX = (lane: number) => -RANGE_HALF + (lane - 0.5) * LANE_W;

const smooth = (t: number) => { const c = Math.min(Math.max(t, 0), 1); return c * c * (3 - 2 * c); };

export async function loadSite(slug: string): Promise<Site> {
  const [meta, raw] = await Promise.all([
    fetch(`/geo/scene/${slug}.json`).then(r => { if (!r.ok) throw new Error(r.statusText); return r.json() as Promise<SceneMeta>; }),
    fetch(`/geo/scene/${slug}.bin`).then(r => { if (!r.ok) throw new Error(r.statusText); return r.arrayBuffer(); }),
  ]);
  const nn = meta.near.n ** 2, fn = meta.far.n ** 2;
  const grid = (u16: Uint16Array, base: number) => Float32Array.from(u16, d => base + d / 10);
  const near = new Field(meta.near.size, meta.near.n, grid(new Uint16Array(raw, 0, nn), meta.near.base));
  const far = new Field(meta.far.size, meta.far.n, grid(new Uint16Array(raw, nn * 2, fn), meta.far.base));
  const forest = new Field(meta.near.size, meta.near.n, Float32Array.from(new Uint8Array(raw, (nn + fn) * 2, nn), d => d / 255));
  const frame = stadiumFrame(meta.range[0], near);
  settle(near, far, frame);
  return { meta, near, far, forest, frame, height: (x, z) => near.at(x, z) };
}

/** Where the stadium sits: along the mapped range's longest edge, targets on the uphill side. */
function stadiumFrame(ring: XZ[], ground: Field): Frame {
  let ux = 1, uz = 0, best = 0;
  for (let i = 1; i < ring.length; i++) {
    const dx = ring[i][0] - ring[i - 1][0], dz = ring[i][1] - ring[i - 1][1], len = Math.hypot(dx, dz);
    if (len > best) { best = len; ux = dx / len; uz = dz / len; }
  }
  if (ux < 0) { ux = -ux; uz = -uz; }
  let vx = -uz, vz = ux;
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cz = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  if (ground.at(cx + vx * 60, cz + vz * 60) < ground.at(cx - vx * 60, cz - vz * 60)) { vx = -vx; vz = -vz; ux = -ux; uz = -uz; }
  const us = ring.map(p => p[0] * ux + p[1] * uz), vs = ring.map(p => p[0] * vx + p[1] * vz);
  const u0 = (Math.min(...us) + Math.max(...us)) / 2, v0 = Math.max(...vs) - TARGET_Z - 2;
  const ox = u0 * ux + v0 * vx, oz = u0 * uz + v0 * vz;
  const world = (X: number, Z: number): XZ => [ox + X * ux + Z * vx, oz + X * uz + Z * vz];
  const local = (x: number, z: number): XZ => [(x - ox) * ux + (z - oz) * uz, (x - ox) * vx + (z - oz) * vz];
  let sum = 0, count = 0;
  for (let X = -90; X <= 90; X += 10) for (let Z = -70; Z <= -30; Z += 10) { sum += ground.at(...world(X, Z)); count++; }
  return { ox, oz, y: sum / count, angle: Math.atan2(-uz, ux), world, local };
}

/** Flattens the ground under the stadium and eases the near relief into the far one at its border. */
function settle(near: Field, far: Field, f: Frame) {
  const half = near.size / 2;
  for (let j = 0; j < near.n; j++) for (let i = 0; i < near.n; i++) {
    const x = -half + i * near.step, z = -half + j * near.step, r = j * near.n + i;
    const edge = Math.min(half - Math.abs(x), half - Math.abs(z));
    if (edge < 220) near.v[r] = far.at(x, z) + (near.v[r] - far.at(x, z)) * smooth(edge / 220);
    const [X, Z] = f.local(x, z);
    const out = Math.hypot(Math.max(PAD.x0 - X, 0, X - PAD.x1), Math.max(PAD.z0 - Z, 0, Z - PAD.z1));
    if (out < 60) near.v[r] += (f.y - near.v[r]) * smooth(1 - out / 60);
  }
}

/** The stadium loop, in the stadium frame: out of the range to the east, back along the grandstand. */
export const COURSE: XZ[] = [
  [-60, -35.4], [0, -35.4], [48, -35.4], [72, -37], [114, -38], [170, -36], [240, -30], [286, -48], [300, -84],
  [262, -110], [200, -98], [146, -97], [116, -80], [97, -58], [74, TRACK_Z], [0, TRACK_Z], [-70, TRACK_Z],
  [-84, -48.5], [-88.5, -43], [-84, -37.5], [-72, -35.4],
];

/** The penalty loop's centre line, a 150 m oval. */
export function penaltyLoop(steps = 96): XZ[] {
  const { x, z, half, r } = PENALTY, per = 4 * half + 2 * Math.PI * r, out: XZ[] = [];
  for (let i = 0; i < steps; i++) {
    let d = (i / steps) * per;
    if (d < 2 * half) { out.push([x - half + d, z - r]); continue; }
    d -= 2 * half;
    if (d < Math.PI * r) { const a = d / r - Math.PI / 2; out.push([x + half + Math.cos(a) * r, z + Math.sin(a) * r]); continue; }
    d -= Math.PI * r;
    if (d < 2 * half) { out.push([x + half - d, z + r]); continue; }
    d -= 2 * half;
    const a = d / r + Math.PI / 2;
    out.push([x - half + Math.cos(a) * r, z + Math.sin(a) * r]);
  }
  return out;
}

/** Small deterministic random generator, so the scene is the same at every visit. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
