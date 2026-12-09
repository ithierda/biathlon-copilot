// The landscape around the stadium: relief, trails, roads, river, village and forest.
// Plain three.js builders: each returns objects ready to add to the scene.
import * as THREE from 'three';
import { Field, PAD, Site, XZ, finishRun, lap, rng } from './site';
import { TIMBER_BASE, firTexture, snowGrain, timberTexture } from './textures';
import type { Footprint } from './walk';

const SNOW = new THREE.Color(0.93, 0.95, 0.99);
const ROCK = new THREE.Color(0.42, 0.43, 0.46);
const WOOD_FLOOR = new THREE.Color(0.55, 0.62, 0.62);
const FAR_FOREST = new THREE.Color(0.2, 0.27, 0.25);
const CONTACT = new THREE.Color(0.47, 0.54, 0.7);   // snow in the lee of a trunk or a wall: sky light only

/** How much each node of the fine relief is hemmed in by a tree or a wall (0..1): the soft dark ring at their foot. */
function contact(site: Site): Field | null {
  const core = site.core;
  if (!core) return null;
  const v = new Float32Array(core.n * core.nz), step = core.step;
  const around = (x: number, z: number, r: number, mark: (px: number, pz: number) => number) => {
    const i0 = Math.max(Math.floor((x - r - core.x0) / step), 0), i1 = Math.min(Math.ceil((x + r - core.x0) / step), core.n - 1);
    const j0 = Math.max(Math.floor((z - r - core.z0) / step), 0), j1 = Math.min(Math.ceil((z + r - core.z0) / step), core.nz - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * core.n + i;
      v[k] = Math.max(v[k], mark(core.x0 + i * step, core.z0 + j * step));
    }
  };
  for (let t = 0; t < site.trees.length; t += 3) {
    const x = site.trees[t], z = site.trees[t + 1], r = Math.min(Math.max(site.trees[t + 2], 5), 22) * 0.26;
    if (core.inside(x, z) > 0) around(x, z, r, (px, pz) => 0.7 * Math.max(1 - Math.hypot(px - x, pz - z) / r, 0));
  }
  for (const b of site.meta.buildings) {
    const xs = b.ring.map(p => p[0]), zs = b.ring.map(p => p[1]);
    const x = (Math.min(...xs) + Math.max(...xs)) / 2, z = (Math.min(...zs) + Math.max(...zs)) / 2;
    if (core.inside(x, z) < 0) continue;
    around(x, z, Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) / 2 + 4, (px, pz) => {
      let d = Infinity, odd = false;
      for (let i = 1; i < b.ring.length; i++) {
        const [ax, az] = b.ring[i - 1], [bx, bz] = b.ring[i], dx = bx - ax, dz = bz - az;
        const along = Math.min(Math.max(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1), 0), 1);
        d = Math.min(d, Math.hypot(px - ax - along * dx, pz - az - along * dz));
        if ((az > pz) !== (bz > pz) && px < ax + (dx * (pz - az)) / (bz - az)) odd = !odd;
      }
      return odd ? 0.75 : 0.75 * Math.max(1 - d / 3.5, 0);
    });
  }
  return new Field(core.size, core.n, v, core.x0, core.z0, core.nz);
}

/** Snow crystals catching the sun: tiny glints that come and go as the visitor moves, close by and in sunlight only. */
function glitter(mat: THREE.MeshStandardMaterial) {
  mat.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGround;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vGround;')
      .replace('#include <opaque_fragment>', `
        vec3 crystal = floor(vGround * 24.0);
        float pick = fract(sin(dot(crystal, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        vec3 eye = cameraPosition - vGround;
        float facing = fract(pick * 57.0 + dot(normalize(eye), vec3(3.1, 5.3, 7.7)) * 9.0);
        float sunlit = smoothstep(0.25, 0.7, dot(reflectedLight.directDiffuse, vec3(0.333)));
        outgoingLight += vec3(7.0) * step(0.99, pick) * smoothstep(0.8, 1.0, facing) * sunlit * (1.0 - smoothstep(18.0, 60.0, length(eye)));
        #include <opaque_fragment>`);
  };
}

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
  const pos = new Float32Array(n * nz * 3), col = new Float32Array(n * nz * 3), uv = new Float32Array(n * nz * 2);
  for (let j = 0; j < nz; j++) for (let i = 0; i < n; i++) {
    const r = (j * n + i) * 3;
    pos[r] = field.x0 + i * step; pos[r + 1] = field.v[j * n + i] - drop; pos[r + 2] = field.z0 + j * step;
    uv[(j * n + i) * 2] = pos[r] / 9; uv[(j * n + i) * 2 + 1] = pos[r + 2] / 9;   // the snow grain repeats every 9 m
  }
  const index: number[] = [];
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
    if (skip && [a, b, c, d].every(v => skip(pos[v * 3], pos[v * 3 + 2]))) continue;
    index.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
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
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, normalMap: snowGrain(), normalScale: new THREE.Vector2(0.45, 0.45) });
  const shade = contact(site);
  const ground = (x: number, z: number, _y: number, up: number, out: THREE.Color) => {
    out.copy(SNOW).lerp(WOOD_FLOOR, site.forest.at(x, z) * 0.8);
    out.lerp(ROCK, Math.min(Math.max((0.72 - up) * 4, 0), 0.8));
    out.multiplyScalar(0.96 + 0.06 * noise(x / 40, z / 40));
    if (shade && shade.inside(x, z) >= 0) out.lerp(CONTACT, shade.at(x, z));
  };
  glitter(mat);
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

/** Groomed snow, 7 m across and 6 m along: corduroy left by the groomer along the track, the herringbone
 *  of skating skis in the middle, two classic tracks on one side. */
export function groomedTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas'), rand = rng(31);
  c.width = 512; c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#eaf0f7'; g.fillRect(0, 0, 512, 512);
  for (let x = 0; x < 512; x += 6) {      // corduroy: a ridge every 8 cm, lit on one side
    g.fillStyle = `rgba(140,162,192,${0.28 + rand() * 0.12})`; g.fillRect(x, 0, 2, 512);
    g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillRect(x + 3, 0, 1.5, 512);
  }
  g.lineCap = 'round';
  for (let i = 0; i < 26; i++) {          // skating: shallow cuts leaving the centre line at an angle
    const y = rand() * 512, side = i % 2 ? 1 : -1, x = 270 + side * (20 + rand() * 60), len = 70 + rand() * 50;
    for (const dy of [-512, 0, 512]) {
      g.strokeStyle = `rgba(120,142,176,${0.16 + rand() * 0.14})`; g.lineWidth = 3;
      g.beginPath(); g.moveTo(x, y + dy); g.lineTo(x + side * len * 0.45, y + dy - len); g.stroke();
    }
  }
  for (const x of [52, 74]) {             // classic tracks: two grooves with a bright shoulder
    g.fillStyle = 'rgba(96,120,158,0.6)'; g.fillRect(x, 0, 9, 512);
    g.fillStyle = 'rgba(255,255,255,0.8)'; g.fillRect(x + 9, 0, 2, 512);
  }
  const edge = g.createLinearGradient(0, 0, 512, 0);   // loose snow pushed to both sides
  edge.addColorStop(0, 'rgba(255,255,255,0.95)'); edge.addColorStop(0.035, 'rgba(255,255,255,0)');
  edge.addColorStop(0.965, 'rgba(255,255,255,0)'); edge.addColorStop(1, 'rgba(255,255,255,0.95)');
  g.fillStyle = edge; g.fillRect(0, 0, 512, 512);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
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

const SHUTTERS = [[0.2, 0.36, 0.24], [0.5, 0.16, 0.12], [0.3, 0.2, 0.13], [0.22, 0.3, 0.42]];
const DARK_WOOD = [0.42, 0.29, 0.19], PLASTER = [0.97, 0.95, 0.9];

/** Every mapped building as a chalet: rendered ground floor, timber above, balconies, a thick snowy roof,
 *  windows with shutters that light up at night. */
export function village(site: Site): { walls: THREE.Object3D; windows: THREE.Mesh; footprints: Footprint[] } {
  const rand = rng(7), pos: number[] = [], col: number[] = [], uvs: number[] = [], snow: number[] = [], win: number[] = [], wcol: number[] = [];
  const footprints: Footprint[] = [];
  // a flat face of 3 or 4 corners, each [x, y, z, u, v]
  const face = (k: number[], ...c: number[][]) => {
    for (const i of c.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2]) { pos.push(c[i][0], c[i][1], c[i][2]); uvs.push(c[i][3], c[i][4]); col.push(...k); }
  };
  const white = (...c: number[][]) => { for (const i of c.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2]) snow.push(c[i][0], c[i][1], c[i][2]); };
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
    // a point of the building from metres along the ridge (a) and across it (c)
    const at = (a: number, c: number, y: number) => [cx + ux * a + vx * c, y, cz + uz * a + vz * c];
    const ys = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sa, sb]) => { const p = at(sa * hl, sb * hw, 0); return site.height(p[0], p[2]); });
    // measured height when there is one: it is taken high on the roof, so the walls stop below a gable
    const tall = b.h && b.h > 2 ? Math.max(Math.min(b.h, 3 + 3 * hw) - (hw > 9 ? 0 : hw * 0.4), 2.4) : 0;   // capped: trees overhang small roofs
    const y0 = Math.min(...ys) - 0.5, ground = Math.max(...ys);
    const floors = tall ? Math.max(Math.round(tall / 2.8), 1) : b.levels || Math.min(Math.max(Math.round(Math.sqrt(hl * hw) / 3.2), 1), 4);
    const y1 = ground + (tall || floors * 2.8 + 0.4);
    const wall = WALLS[Math.floor(rand() * WALLS.length)], gabled = hw <= 9;
    const sill = floors > 1 ? ground + 2.55 : y0;   // where the rendered ground floor gives way to timber
    const high = (y: number) => TIMBER_BASE + 0.02 + ((y - sill) / 11) * (1 - TIMBER_BASE - 0.02);
    const low = (y: number) => Math.max((y - (sill - 3)) / 3, 0.02) * TIMBER_BASE * 0.9;
    const corner = (a: number, c: number, y: number, run: number, v: number) => [...at(a, c, y), run / 4, v];

    // ---- walls: [a0, c0, a1, c1], going round ----
    for (const [a0, c0, a1, c1] of [[-hl, -hw, hl, -hw], [hl, -hw, hl, hw], [hl, hw, -hl, hw], [-hl, hw, -hl, -hw]]) {
      const run = Math.hypot(a1 - a0, c1 - c0);
      if (sill > y0) face(PLASTER, corner(a0, c0, y0, 0, low(y0)), corner(a1, c1, y0, run, low(y0)), corner(a1, c1, sill, run, low(sill)), corner(a0, c0, sill, 0, low(sill)));
      face(wall, corner(a0, c0, sill, 0, high(sill)), corner(a1, c1, sill, run, high(sill)), corner(a1, c1, y1, run, high(y1)), corner(a0, c0, y1, 0, high(y1)));
    }

    // ---- roof ----
    if (!gabled) {   // halls and hotels: flat roof under a slab of snow
      const top = y1 + 0.35;
      white(at(-hl, -hw, top), at(hl, -hw, top), at(hl, hw, top), at(-hl, hw, top));
      for (const [a0, c0, a1, c1] of [[-hl, -hw, hl, -hw], [hl, -hw, hl, hw], [hl, hw, -hl, hw], [-hl, hw, -hl, -hw]])
        white(at(a0, c0, y1), at(a1, c1, y1), at(a1, c1, top), at(a0, c0, top));
    } else {
      const over = 0.8, rise = 0.55, ridge = y1 + hw * rise, eave = y1 - over * rise, thick = 0.38, reach = hl + over;
      for (const sa of [-1, 1]) face(wall, corner(sa * hl, -hw, y1, 0, high(y1)), corner(sa * hl, hw, y1, 2 * hw, high(y1)), corner(sa * hl, 0, ridge, hw, high(ridge)));
      for (const sc of [-1, 1]) {
        const out = sc * (hw + over);
        // rafters' underside in wood, then the snow lying on it, with its edge at the eave and at both gable ends
        face(DARK_WOOD, corner(-reach, out, eave, 0, 0.5), corner(reach, out, eave, 2 * reach, 0.5), corner(reach, 0, ridge, 2 * reach, 0.6), corner(-reach, 0, ridge, 0, 0.6));
        white(at(-reach, out, eave + thick), at(reach, out, eave + thick), at(reach, 0, ridge + thick), at(-reach, 0, ridge + thick));
        white(at(-reach, out, eave + 0.02), at(reach, out, eave + 0.02), at(reach, out, eave + thick), at(-reach, out, eave + thick));
        for (const sa of [-1, 1]) white(at(sa * reach, out, eave + 0.02), at(sa * reach, 0, ridge + 0.02), at(sa * reach, 0, ridge + thick), at(sa * reach, out, eave + thick));
      }
    }

    // a box of timber in the building's frame: used for balconies and chimneys
    const box = (k: number[], a0: number, a1: number, c0: number, c1: number, ya: number, yb: number) => {
      const p = (a: number, c: number, y: number) => corner(a, c, y, a + c, 0.55 + (y - ya) * 0.03);
      face(k, p(a0, c0, yb), p(a1, c0, yb), p(a1, c1, yb), p(a0, c1, yb));
      face(k, p(a0, c0, ya), p(a1, c0, ya), p(a1, c1, ya), p(a0, c1, ya));
      for (const [u0, w0, u1, w1] of [[a0, c0, a1, c0], [a1, c0, a1, c1], [a1, c1, a0, c1], [a0, c1, a0, c0]])
        face(k, p(u0, w0, ya), p(u1, w1, ya), p(u1, w1, yb), p(u0, w0, yb));
    };
    const close = Math.hypot(cx - site.frame.ox, cz - site.frame.oz) < 1100;   // the fine joinery only where it can be seen
    const front = rand() < 0.5 ? 1 : -1;
    footprints.push({ cx, cz, ux, uz, hl, hw });
    if (close && gabled && floors > 1 && hl > 3.5) {
      for (let f = 1; f < floors; f++) {
        const y = ground + f * 2.8 + 0.85;
        box(DARK_WOOD, -hl * 0.92, hl * 0.92, front * hw, front * (hw + 1.15), y - 0.14, y);
        box(DARK_WOOD, -hl * 0.92, hl * 0.92, front * (hw + 1.05), front * (hw + 1.15), y, y + 0.95);
      }
    }
    if (close && gabled && hl > 4) {
      const a = hl * (0.25 + rand() * 0.3) * (rand() < 0.5 ? 1 : -1), c = -front * hw * 0.4;
      box([0.78, 0.76, 0.72], a - 0.4, a + 0.4, c - 0.4, c + 0.4, y1, y1 + hw * 0.55 * 0.6 + 1.3);
    }

    // ---- windows on the two long walls: frame, shutters, and the pane that lights up ----
    const count = Math.floor((2 * hl) / 3.2), shutter = SHUTTERS[Math.floor(rand() * SHUTTERS.length)];
    for (let f = 0; f < floors; f++) for (let k = 0; k < count; k++) for (const sb of [-1, 1]) {
      const along = (-1 + (2 * (k + 0.5)) / count) * hl, y = ground + 1.2 + f * 2.8;
      const p = (da: number, dy: number, out = 0.06) => at(along + da, sb * (hw + out), y + dy);
      const lit = rand() < 0.55, glow = lit ? [1, 0.72 + rand() * 0.15, 0.38] : [0.05, 0.06, 0.09];
      win.push(...p(-0.55, 0), ...p(0.55, 0), ...p(0.55, 1.2), ...p(-0.55, 0), ...p(0.55, 1.2), ...p(-0.55, 1.2));
      for (let v = 0; v < 6; v++) wcol.push(...glow);
      if (!close) continue;
      const q = (da: number, dy: number, out: number) => [...p(da, dy, out), 0.3, 0.08];
      face(PLASTER, q(-0.68, -0.12, 0.03), q(0.68, -0.12, 0.03), q(0.68, 1.32, 0.03), q(-0.68, 1.32, 0.03));
      if (gabled) for (const side of [-1, 1])
        face(shutter, q(side * 0.7, -0.05, 0.05), q(side * 1.22, -0.05, 0.05), q(side * 1.22, 1.25, 0.05), q(side * 0.7, 1.25, 0.05));
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  const timber = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: timberTexture(), vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }));
  const sgeo = new THREE.BufferGeometry();
  sgeo.setAttribute('position', new THREE.Float32BufferAttribute(snow, 3));
  sgeo.computeVertexNormals();
  const roofs = new THREE.Mesh(sgeo, new THREE.MeshStandardMaterial({ color: 0xf1f5fc, roughness: 0.85, side: THREE.DoubleSide }));
  timber.castShadow = roofs.castShadow = true; timber.receiveShadow = roofs.receiveShadow = true;
  const walls = new THREE.Group();
  walls.add(timber, roofs);
  const wgeo = new THREE.BufferGeometry();
  wgeo.setAttribute('position', new THREE.Float32BufferAttribute(win, 3));
  wgeo.setAttribute('color', new THREE.Float32BufferAttribute(wcol, 3));
  const windows = new THREE.Mesh(wgeo, new THREE.MeshBasicMaterial({ color: 0x1d2530, side: THREE.DoubleSide }));
  return { walls, windows, footprints };
}

// ---- forest ----
/** A fir of unit height: rings of drooping boughs, wide at the foot, each one a skirt carrying `firTexture`. */
function firGeometry(tiers: number, sides: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], col: number[] = [], index: number[] = [];
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1), rim = 0.3 * (1 - f * 0.84) + 0.015, foot = 0.1 + f * 0.7, top = Math.min(foot + 1.7 / tiers + 0.06, 1) + (t === tiers - 1 ? 0.04 : 0);
    const base = pos.length / 3, shade = 0.72 + 0.28 * f;   // the lower boughs sit in the shade of the others
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2 + t * 0.9, long = i % 2 ? 0.8 : 1.06;
      pos.push(Math.cos(a) * rim * 0.1, top, Math.sin(a) * rim * 0.1, Math.cos(a) * rim * long, foot - (i % 2 ? 0 : 0.025), Math.sin(a) * rim * long);
      uv.push((i / sides) * 2 + t * 0.37, 1, (i / sides) * 2 + t * 0.37, 0);
      col.push(shade * 0.8, shade * 0.8, shade * 0.8, shade, shade, shade);
      if (i < sides) index.push(base + i * 2, base + i * 2 + 1, base + i * 2 + 2, base + i * 2 + 2, base + i * 2 + 1, base + i * 2 + 3);
    }
  }
  const trunk = pos.length / 3;   // a bare trunk under the lowest boughs, painted from the darkest corner of the texture
  for (let i = 0; i <= 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    pos.push(Math.cos(a) * 0.022, 0.16, Math.sin(a) * 0.022, Math.cos(a) * 0.03, 0, Math.sin(a) * 0.03);
    uv.push(0.01, 0.99, 0.01, 0.97);
    col.push(2.6, 1.5, 1.1, 2.6, 1.5, 1.1);
    if (i < 5) index.push(trunk + i * 2, trunk + i * 2 + 1, trunk + i * 2 + 2, trunk + i * 2 + 2, trunk + i * 2 + 1, trunk + i * 2 + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** Firs wherever the map says forest, away from the stadium and the loop. Close ones cast shadows. */
export function forest(site: Site, course: THREE.CatmullRomCurve3): THREE.Object3D {
  const rand = rng(11), half = site.near.size / 2, keepOff = course.getSpacedPoints(650);
  const branch = finishRun(site);
  for (let i = 1; i < branch.length; i++) for (let k = 0; k < 8; k++)
    keepOff.push(new THREE.Vector3(branch[i - 1][0] + ((branch[i][0] - branch[i - 1][0]) * k) / 8, 0, branch[i - 1][1] + ((branch[i][1] - branch[i - 1][1]) * k) / 8));
  const close: THREE.Matrix4[] = [], near: THREE.Matrix4[] = [], away: THREE.Matrix4[] = [], trunks: number[] = [];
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
      (thinned ? away : d < 420 ? close : near).push(new THREE.Matrix4().compose(p, q, s));
      // what stops someone on foot: the boughs at head height, not the whole crown
      if (!thinned) trunks.push(px, pz, Math.max(0.15 * wide * (1 - 1.7 / h), 0.5));
    }
  } else {
    plant(8, 0, 420, close, 1);
    plant(15, 420, half, away, 1.35);
  }
  // detailed firs where the visitor walks, and they cast shadows; lighter ones for the slopes
  const fine = firGeometry(8, 12), light = firGeometry(4, 8), tint = new THREE.Color();
  const mat = new THREE.MeshStandardMaterial({ map: firTexture(), alphaTest: 0.5, vertexColors: true, roughness: 0.9, side: THREE.DoubleSide });
  const group = new THREE.Group();
  for (const [list, geo, shadow] of [[close, fine, true], [near, fine, true], [away, light, false]] as const) {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((m, i) => {
      mesh.setMatrixAt(i, m);
      const v = 0.82 + rand() * 0.3;
      mesh.setColorAt(i, tint.setRGB(v * (0.95 + rand() * 0.1), v, v * (0.92 + rand() * 0.12)));
    });
    mesh.castShadow = shadow; mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  group.userData.trunks = new Float32Array(trunks);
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
