// The frozen data of one venue (scripts/venue_scene.py: IGN LiDAR HD relief and trees, OpenStreetMap features) and the stadium's place in it.
// World frame: metres, x east, y up, z south, origin at the venue's coordinates.
// Stadium frame ("local"): X along the firing line, Z from the firing line towards the targets.

export type XZ = [number, number];

export type SceneMeta = {
  venue: string; lat: number; lon: number;
  near: { size: number; n: number; base: number };
  far: { size: number; n: number; base: number };
  trails: XZ[][]; range: XZ[][]; roads: XZ[][];
  /** Fine relief under the loop and the stadium; its bounds fall on lines of the near grid. */
  core?: { x0: number; z0: number; step: number; nx: number; nz: number; base: number };
  /** How many tree tops follow the grids in the binary file. */
  trees?: number;
  /** `h`: measured height above ground (m), when known. */
  buildings: { ring: XZ[]; levels: number; h?: number }[];
  water: { line: XZ[]; river: boolean }[];
  /** The competition loop traced on the organiser's map: the lap, and the branch to the finish.
   *  `whole`: the lap already runs through the stadium (scripts/venues/), rather than starting where it leaves it. */
  course?: { out: XZ[]; finish: XZ[]; whole?: boolean };
  /** The surveyed range (scripts/venues/): firing line from lane 1 to lane 30, and a point on the target line. */
  stadium?: { firing: [XZ, XZ]; targets: XZ };
  /** What the scene is made of, in French, for the credits under the view (scripts/venues/). */
  credits?: { relief: string; trees: string; course: string; stadium: string };
};

/** A grid of values read with bilinear interpolation: `n` columns over `size` metres, square and centred on the origin by default. */
export class Field {
  constructor(readonly size: number, readonly n: number, readonly v: Float32Array,
    readonly x0 = -size / 2, readonly z0 = -size / 2, readonly nz = n) {}
  get step() { return this.size / (this.n - 1); }
  /** How far inside the grid a point is (negative outside). */
  inside(x: number, z: number): number {
    return Math.min(x - this.x0, this.x0 + this.size - x, z - this.z0, this.z0 + (this.nz - 1) * this.step - z);
  }
  at(x: number, z: number): number {
    const k = (this.n - 1) / this.size;
    const gx = Math.min(Math.max((x - this.x0) * k, 0), this.n - 1.001);
    const gz = Math.min(Math.max((z - this.z0) * k, 0), this.nz - 1.001);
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

export type Site = {
  meta: SceneMeta; near: Field; far: Field; forest: Field; frame: Frame;
  /** Fine relief around the loop, when the venue has it. */
  core: Field | null;
  /** Tree tops: x, z, height, three numbers each. */
  trees: Float32Array;
  height: (x: number, z: number) => number;
};

// ---- the stadium, in its own frame: regulation sizes, laid out after the organiser's stadium map (D25) ----
export const LANES = 30;
export const LANE_W = 2.75;
export const FIRE_Z = -30;        // firing line
export const TARGET_Z = 20;       // 50 m further
export const RANGE_HALF = (LANES * LANE_W) / 2;
export const TRACK_Z = -62.5;     // centre of the start/finish straight
export const STAND_Z = -68.5;     // front of the grandstands
export const PENALTY = { x: -66, z: -11.6, half: 7.65, r: 19 };   // west of lane 1; 2 × 15.3 m + 2π × 19 m ≈ 150 m
export const PAD = { x0: -105, x1: 128, z0: -98, z1: 23 };        // flattened ground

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
  let at = (nn + fn) * 2 + nn, core: Field | null = null;
  // these blocks start at any byte, so they are copied out before being read as 16-bit numbers
  const u16 = (count: number) => new Uint16Array(raw.slice(at, at += count * 2));
  if (meta.core) {
    const c = meta.core;
    core = new Field((c.nx - 1) * c.step, c.nx, Float32Array.from(u16(c.nx * c.nz), d => c.base + d / 100), c.x0, c.z0, c.nz);
  }
  const count = meta.trees ?? 0, tx = u16(count), tz = u16(count), th = new Uint8Array(raw, at, count), trees = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) trees.set([tx[i] / 10 - meta.near.size / 2, tz[i] / 10 - meta.near.size / 2, th[i] / 5], i * 3);
  const frame = meta.stadium ? surveyedFrame(meta.stadium, core ?? near) : stadiumFrame(meta.range[0], core ?? near);
  settle(near, far, frame);
  if (core) refine(core, near, frame);
  return { meta, near, far, forest, frame, core, trees, height: (x, z) => (core && core.inside(x, z) >= 0 ? core : near).at(x, z) };
}

/** Where the stadium sits, from the surveyed firing line: lane 1 on the right of a shooter facing the targets. */
function surveyedFrame(s: NonNullable<SceneMeta['stadium']>, ground: Field): Frame {
  const [[ax, az], [bx, bz]] = s.firing, len = Math.hypot(bx - ax, bz - az);
  let ux = (bx - ax) / len, uz = (bz - az) / len;
  const mx = (ax + bx) / 2, mz = (az + bz) / 2;
  // our frame is right-handed (Z = rotate X by +90°); when the venue numbers its lanes the other way, the range is mirrored
  if (-uz * (s.targets[0] - mx) + ux * (s.targets[1] - mz) < 0) { ux = -ux; uz = -uz; }
  return frameAt(mx - FIRE_Z * -uz, mz - FIRE_Z * ux, ux, uz, ground);
}

function frameAt(ox: number, oz: number, ux: number, uz: number, ground: Field): Frame {
  const vx = -uz, vz = ux;
  const world = (X: number, Z: number): XZ => [ox + X * ux + Z * vx, oz + X * uz + Z * vz];
  const local = (x: number, z: number): XZ => [(x - ox) * ux + (z - oz) * uz, (x - ox) * vx + (z - oz) * vz];
  let sum = 0, count = 0;
  for (let X = -90; X <= 90; X += 10) for (let Z = -70; Z <= -30; Z += 10) { sum += ground.at(...world(X, Z)); count++; }
  return { ox, oz, y: sum / count, angle: Math.atan2(-uz, ux), world, local };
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
  const u0 = (Math.min(...us) + Math.max(...us)) / 2, v0 = Math.min(...vs) + 11 - FIRE_Z;   // the firing line runs just inside the mapped range's lower edge
  return frameAt(u0 * ux + v0 * vx, u0 * uz + v0 * vz, ux, uz, ground);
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

/** Flattens the fine relief under the stadium too, and brings its rim onto the near grid so the two meet without a step. */
function refine(core: Field, near: Field, f: Frame) {
  for (let j = 0; j < core.nz; j++) for (let i = 0; i < core.n; i++) {
    const x = core.x0 + i * core.step, z = core.z0 + j * core.step, r = j * core.n + i;
    const [X, Z] = f.local(x, z);
    const out = Math.hypot(Math.max(PAD.x0 - X, 0, X - PAD.x1), Math.max(PAD.z0 - Z, 0, Z - PAD.z1));
    if (out < 60) core.v[r] += (f.y - core.v[r]) * smooth(1 - out / 60);
    const rim = core.inside(x, z);
    if (rim < 40) core.v[r] = near.at(x, z) + (core.v[r] - near.at(x, z)) * smooth(rim / 40);
  }
}

/** The way through the stadium, in its frame: in from the east along the firing line, out past the penalty loop. */
const STADIUM_RUN: XZ[] = [[54, -20], [47, -31], [36, -34.5], [0, -34.5], [-42, -34.5], [-54, -38], [-64, -46], [-73, -55], [-79, -66], [-76, -78]];

/** One lap of the competition loop, in world coordinates: the stadium run, then the traced course. */
export function lap(site: Pick<Site, 'meta' | 'frame'>): XZ[] {
  const traced = site.meta.course?.out ?? [];
  if (site.meta.course?.whole) return traced;
  return [...STADIUM_RUN.map(([X, Z]) => site.frame.world(X, Z)), ...traced.slice(1, -2)];
}

/** The branch that leaves the lap for the finish, then the start/finish straight. */
export function finishRun(site: Pick<Site, 'meta' | 'frame'>): XZ[] {
  return [...(site.meta.course?.finish ?? []), ...[[40, TRACK_Z], [-66, TRACK_Z], [-79, -66]].map(([X, Z]) => site.frame.world(X, Z))];
}

/** The penalty loop's centre line, a 150 m oval whose long side runs towards the targets. */
export function penaltyLoop(steps = 96): XZ[] {
  const { x, z, half, r } = PENALTY, per = 4 * half + 2 * Math.PI * r, out: XZ[] = [];
  for (let i = 0; i < steps; i++) {
    let d = (i / steps) * per, along: number, across: number;
    if (d < 2 * half) { along = -half + d; across = -r; }
    else if ((d -= 2 * half) < Math.PI * r) { const a = d / r - Math.PI / 2; along = half + Math.cos(a) * r; across = Math.sin(a) * r; }
    else if ((d -= Math.PI * r) < 2 * half) { along = half - d; across = r; }
    else { const a = (d - 2 * half) / r + Math.PI / 2; along = -half + Math.cos(a) * r; across = Math.sin(a) * r; }
    out.push([x + across, z + along]);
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
