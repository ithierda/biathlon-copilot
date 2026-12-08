// The stadium itself, generated in its own frame (see site.ts): shooting range with its 30 lanes
// and 150 targets, penalty loop, start/finish straight, grandstand and crowd, floodlights.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ribbon, groomedTexture } from './landscape';
import { FIRE_Z, LANES, LANE_W, PENALTY, RANGE_HALF, STAND_Z, Site, TARGET_Z, TRACK_Z, laneX, penaltyLoop, rng } from './site';

const INK = 0x12312a, RED = 0xb8341c, STEEL = 0x8d98a3, DARK = 0x22262b, SNOW = 0xe6ecf4, WHITE = 0xf4f4f4, BLUE = 0x1d4e89;
export const ROWS = 14, ROW_D = 0.85, ROW_H = 0.45, STAND_BASE = 1.2;
const TARGET_Y = 1.01;

/** Collects coloured boxes and merges them into one mesh: one draw call for hundreds of parts. */
class Kit {
  private parts: THREE.BufferGeometry[] = [];
  /** A box standing on height `y`, centred on (x, z). */
  box(x: number, y: number, z: number, w: number, h: number, d: number, color: number, turn = 0) {
    const g = new THREE.BoxGeometry(w, h, d);
    if (turn) g.rotateY(turn);
    g.translate(x, y + h / 2, z);
    const c = new THREE.Color(color), n = g.getAttribute('position').count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    this.parts.push(g);
  }
  mesh(mat: THREE.Material, shadows = true): THREE.Mesh {
    const m = new THREE.Mesh(mergeGeometries(this.parts)!, mat);
    this.parts.forEach(p => p.dispose());
    m.castShadow = shadows; m.receiveShadow = true;
    return m;
  }
}

function canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** A sign seen from the grandstand side (it faces −Z): text reads left to right from there. */
function sign(text: string, w: number, h: number, bg: string, fg: string): THREE.Mesh {
  const tex = canvas(1024, Math.round((1024 * h) / w), g => {
    const H = g.canvas.height;
    g.fillStyle = bg; g.fillRect(0, 0, 1024, H);
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `700 ${Math.round(H * 0.62)}px system-ui, sans-serif`;
    g.fillText(text, 512, H * 0.54, 980);
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, side: THREE.DoubleSide }));
  m.rotation.y = Math.PI;
  return m;
}

/** Quads facing −Z that each show one cell of a texture atlas (lane numbers, flags). */
function atlasQuads(items: { x: number; y: number; z: number; w: number; h: number; cell: number }[], cols: number, rows: number,
  tex: THREE.Texture, glow = 0): THREE.Mesh {
  const pos: number[] = [], uv: number[] = [], index: number[] = [];
  items.forEach((q, i) => {
    const u0 = (q.cell % cols) / cols, v1 = 1 - Math.floor(q.cell / cols) / rows, u1 = u0 + 1 / cols, v0 = v1 - 1 / rows;
    // seen from −Z, the viewer's left is +X
    pos.push(q.x + q.w / 2, q.y, q.z, q.x - q.w / 2, q.y, q.z, q.x - q.w / 2, q.y + q.h, q.z, q.x + q.w / 2, q.y + q.h, q.z);
    uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    index.push(i * 4, i * 4 + 2, i * 4 + 1, i * 4, i * 4 + 3, i * 4 + 2);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, side: THREE.DoubleSide,
    emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: glow }));
}

const FLAGS: { kind: 'v' | 'h' | 'x'; c: string[] }[] = [
  { kind: 'v', c: ['#0055a4', '#ffffff', '#ef4135'] }, { kind: 'x', c: ['#ba0c2f', '#ffffff', '#00205b'] },
  { kind: 'x', c: ['#006aa7', '#fecc02', '#fecc02'] }, { kind: 'h', c: ['#000000', '#dd0000', '#ffce00'] },
  { kind: 'v', c: ['#009246', '#ffffff', '#ce2b37'] }, { kind: 'h', c: ['#ed2939', '#ffffff', '#ed2939'] },
  { kind: 'x', c: ['#ffffff', '#003580', '#003580'] }, { kind: 'h', c: ['#0072ce', '#000000', '#ffffff'] },
  { kind: 'h', c: ['#0057b7', '#0057b7', '#ffd700', '#ffd700'] }, { kind: 'v', c: ['#000000', '#fdda24', '#ef3340'] },
  { kind: 'h', c: ['#ffffff', '#ffffff', '#dc143c', '#dc143c'] }, { kind: 'h', c: ['#ffffff', '#00966e', '#d62612'] },
];

function flagAtlas(): THREE.CanvasTexture {
  return canvas(96 * 4, 64 * 3, g => FLAGS.forEach((f, i) => {
    const x = (i % 4) * 96, y = Math.floor(i / 4) * 64;
    if (f.kind === 'x') {   // nordic cross
      g.fillStyle = f.c[0]; g.fillRect(x, y, 96, 64);
      g.fillStyle = f.c[1]; g.fillRect(x + 26, y, 16, 64); g.fillRect(x, y + 24, 96, 16);
      g.fillStyle = f.c[2]; g.fillRect(x + 30, y, 8, 64); g.fillRect(x, y + 28, 96, 8);
    } else f.c.forEach((c, k) => {
      g.fillStyle = c;
      if (f.kind === 'v') g.fillRect(x + (96 * k) / f.c.length, y, 96 / f.c.length + 1, 64);
      else g.fillRect(x, y + (64 * k) / f.c.length, 96, 64 / f.c.length + 1);
    });
  }));
}

function person(): THREE.BufferGeometry {
  const body = new THREE.BoxGeometry(0.42, 0.62, 0.28).translate(0, 0.31, 0);
  const head = new THREE.BoxGeometry(0.2, 0.22, 0.2).translate(0, 0.74, 0);
  return mergeGeometries([body, head])!;
}

/** A skier, facing +Z: legs, torso, head, skis and the rifle on the back. White parts take the suit colour. */
function skier(): THREE.BufferGeometry {
  const part = (w: number, h: number, d: number, x: number, y: number, z: number, shade: number) => {
    const g = new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 3).fill(shade), 3));
    return g;
  };
  return mergeGeometries([
    part(0.32, 0.82, 0.24, 0, 0.05, 0, 0.75), part(0.44, 0.6, 0.27, 0, 0.87, 0.03, 1), part(0.21, 0.23, 0.21, 0, 1.49, 0.05, 0.85),
    part(0.07, 0.04, 1.85, -0.12, 0, 0.1, 0.12), part(0.07, 0.04, 1.85, 0.12, 0, 0.1, 0.12), part(0.06, 0.95, 0.07, 0.08, 0.8, -0.2, 0.1),
  ])!;
}

export type Stadium = {
  group: THREE.Group;
  /** Colours the five targets of a lane: white where the shot hit, black otherwise; null resets. */
  shoot: (lane: number, hits: boolean[] | null) => void;
  screen: (title: string, sub: string, hits?: boolean[]) => void;
  setNight: (on: boolean) => void;
  dispose: () => void;
};

export function buildStadium(site: Site): Stadium {
  const group = new THREE.Group();
  group.position.set(site.frame.ox, site.frame.y, site.frame.oz);
  group.rotation.y = site.frame.angle;
  const rand = rng(3), k = new Kit(), wide = 2 * RANGE_HALF;
  const matte = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });

  // ---- shooting range ----
  k.box(0, 0, FIRE_Z - 3.7, wide + 8, 0.22, 8.6, 0xdfe6ee);                       // ramp
  k.box(0, 0.22, FIRE_Z + 0.05, wide, 0.03, 0.12, RED);                           // firing line
  for (let lane = 1; lane <= LANES; lane++) {
    const x = laneX(lane);
    k.box(x, 0.22, FIRE_Z - 1.3, 1.7, 0.05, 2.3, lane % 2 ? 0x2a3138 : 0x394149); // shooting mat
    k.box(x, 0.8, TARGET_Z, 1.75, 0.42, 0.25, WHITE);                             // target plate
    k.box(x - 0.8, 0, TARGET_Z + 0.06, 0.08, 0.8, 0.08, DARK);
    k.box(x + 0.8, 0, TARGET_Z + 0.06, 0.08, 0.8, 0.08, DARK);
  }
  for (let i = 0; i <= LANES; i++) {
    const x = -RANGE_HALF + i * LANE_W;
    k.box(x, 0, FIRE_Z + 5.5, 0.06, 0.4, 11, i % 5 === 0 ? RED : WHITE);          // lane boards near the mats
    for (const z of [-10, 0, 10]) k.box(x, 0, z, 0.06, 0.7, 0.06, RED);
    if (i % 3 === 0) for (const z of [FIRE_Z + 5, -8]) {                           // wind flags
      k.box(x, 0, z, 0.04, 1.3, 0.04, 0xdddddd);
      k.box(x + 0.22, 1.05, z, 0.4, 0.2, 0.02, 0xff7a1a);
    }
    if (i % 5 === 0) k.box(x, 0, TARGET_Z - 0.7, 0.15, 2.7, 0.15, DARK);          // canopy posts
  }
  k.box(0, 0, TARGET_Z + 3, wide + 8, 3.6, 0.5, 0x4a3524);                        // backstop
  k.box(0, 2.7, TARGET_Z + 1.2, wide + 8, 0.18, 4.2, 0x2b2f33);                   // canopy over the targets
  k.box(0, 2.88, TARGET_Z + 1.2, wide + 8, 0.25, 4.2, SNOW);
  for (const s of [-1, 1]) k.box(s * (RANGE_HALF + 3.2), 0, -3, 2.4, 2.6, 56, 0xdde4ec);   // safety banks
  // coaches' zone behind the ramp: two rails and the spotting scopes
  for (const z of [FIRE_Z - 8.6, FIRE_Z - 12.2]) {
    k.box(0, 0.95, z, 96, 0.06, 0.06, STEEL);
    for (let x = -48; x <= 48; x += 4) k.box(x, 0, z, 0.06, 1, 0.06, STEEL);
  }
  for (let x = -44; x <= 44; x += 4.4) {
    k.box(x, 0, FIRE_Z - 10, 0.05, 1.4, 0.05, DARK);
    k.box(x, 1.4, FIRE_Z - 9.85, 0.1, 0.1, 0.45, 0x111111);
  }

  // ---- start/finish straight ----
  const panels = [INK, WHITE, RED, WHITE, BLUE, WHITE];
  for (let x = -75, i = 0; x < 75; x += 5, i++) {
    k.box(x + 2.5, 0, STAND_Z + 1.4, 4.9, 0.95, 0.12, panels[i % 6]);
    if (x >= -68 && x < 68) k.box(x + 2.5, 0, TRACK_Z + 6.8, 4.9, 0.95, 0.12, panels[(i + 3) % 6]);
  }
  const gantry = (x: number, label: string, color: number) => {
    for (const z of [TRACK_Z + 6.4, TRACK_Z - 6.4]) k.box(x, 0, z, 0.5, 6.4, 0.5, INK);
    k.box(x, 5.1, TRACK_Z, 0.5, 1.3, 13.3, INK);
    k.box(x, 0.36, TRACK_Z, 0.25, 0.03, 12.4, color);
    for (const side of [-1, 1]) {
      const s = sign(label, 12.4, 1.05, '#12312a', '#ffffff');
      s.rotation.y = (side * Math.PI) / 2;
      s.position.set(x + side * 0.27, 5.75, TRACK_Z);
      group.add(s);
    }
  };
  gantry(-10, 'ARRIVÉE', RED);
  gantry(9, 'DÉPART', BLUE);

  // ---- grandstand: three blocks of stepped rows, commentary cabins behind ----
  const blocks = [[-57.5, -13], [-4.8, 31.7], [40.8, 56]], top = STAND_BASE + ROW_H * ROWS;
  const seats: [number, number, number][] = [];
  for (const [x0, x1] of blocks) {
    for (let r = 0; r < ROWS; r++) {
      const z = STAND_Z - r * ROW_D - ROW_D / 2, y = STAND_BASE + ROW_H * (r + 1);
      k.box((x0 + x1) / 2, 0, z, x1 - x0, y, ROW_D, r % 2 ? 0x7f8a94 : 0x8d98a3);
      for (let x = x0 + 0.4; x < x1 - 0.3; x += 0.56) if (rand() < 0.9) seats.push([x, y, z - 0.05]);
    }
    k.box((x0 + x1) / 2, 0, STAND_Z - ROWS * ROW_D - 0.15, x1 - x0, top + 1.1, 0.3, INK);
    k.box((x0 + x1) / 2, 0.1, STAND_Z + 0.06, x1 - x0, STAND_BASE - 0.1, 0.1, WHITE);
  }
  const cabinZ = STAND_Z - ROWS * ROW_D - 2.4;
  for (const x of [-48, -22]) k.box(x, 0, cabinZ, 0.4, top + 1.4, 0.4, DARK);
  k.box(-35, top + 1.4, cabinZ, 30, 2.8, 3.6, 0x2b3a44);
  k.box(-35, top + 2.4, cabinZ + 1.82, 29, 1.1, 0.05, 0x9fc4e0);
  k.box(-35, top + 4.2, cabinZ, 30.6, 0.25, 4.2, SNOW);
  // standing spectators along the east end of the straight
  for (let x = 60; x < 100; x += 0.6) for (let row = 0; row < 3; row++) if (rand() < 0.8) seats.push([x, 0, STAND_Z + 0.4 - row * 0.7]);
  // team cabins
  const woods = [0x6b4a2e, 0x7a5636, 0x5c3f27];
  for (let i = 0; i < 10; i++) for (let row = 0; row < 2; row++) {
    const x = 80 + i * 4.6, z = -72 - row * 8;
    k.box(x, 0, z, 4, 2.7, 5, woods[(i + row) % 3]);
    k.box(x, 2.7, z, 4.4, 0.3, 5.4, SNOW);
  }

  // ---- penalty loop ----
  const loop = penaltyLoop();
  const lane = new THREE.Mesh(ribbon([[...loop, loop[0]]], 5, () => 0, 0.06, 5),
    new THREE.MeshStandardMaterial({ map: groomedTexture(), roughness: 0.85, side: THREE.DoubleSide }));
  lane.receiveShadow = true;
  group.add(lane);
  loop.forEach(([x, z], i) => {   // markers along the inside edge
    if (i % 4) return;
    const [ax, az] = loop[(i + 95) % 96], [bx, bz] = loop[(i + 1) % 96], len = Math.hypot(bx - ax, bz - az) || 1;
    let nx = -(bz - az) / len, nz = (bx - ax) / len;
    if (nx * (PENALTY.x - x) + nz * (PENALTY.z - z) < 0) { nx = -nx; nz = -nz; }
    k.box(x + nx * 2.9, 0, z + nz * 2.9, 0.12, 0.35, 0.12, RED);
  });
  for (const s of [-1, 1]) k.box(PENALTY.x + s * 3.6, 0, PENALTY.z, 0.1, 2.9, 0.1, DARK);
  const loopSign = sign('ANNEAU DE PÉNALITÉ · 150 m', 7.6, 1.1, '#b8341c', '#ffffff');
  loopSign.position.set(PENALTY.x, 2.3, PENALTY.z);
  group.add(loopSign);

  // ---- flags behind the targets ----
  const flags = [];
  for (let i = 0; i < FLAGS.length; i++) {
    const x = -33 + i * 6;
    k.box(x, 0, TARGET_Z + 7, 0.1, 11, 0.1, 0xcfd6dd);
    flags.push({ x: x - 1.25, y: 9.2, z: TARGET_Z + 7, w: 2.4, h: 1.6, cell: i });
  }
  group.add(atlasQuads(flags, 4, 3, flagAtlas()));

  // ---- lane numbers: above each target and at each shooting mat ----
  const numbers = canvas(512, 256, g => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#111111'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 44px system-ui, sans-serif';
    for (let n = 1; n <= LANES; n++) g.fillText(String(n), ((n - 1) % 8) * 64 + 32, Math.floor((n - 1) / 8) * 64 + 35);
  });
  const boards = [];
  for (let n = 1; n <= LANES; n++) {
    boards.push({ x: laneX(n), y: 1.5, z: TARGET_Z - 0.2, w: 1.0, h: 0.75, cell: n - 1 });
    boards.push({ x: laneX(n) - LANE_W / 2 + 0.4, y: 0.3, z: FIRE_Z + 0.7, w: 0.5, h: 0.42, cell: n - 1 });
  }
  group.add(atlasQuads(boards, 8, 4, numbers, 0.35));

  // ---- the 150 targets ----
  const targets = new THREE.InstancedMesh(new THREE.CircleGeometry(0.1, 20), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), LANES * 5);
  const m4 = new THREE.Matrix4(), black = new THREE.Color(0x0a0a0a), white = new THREE.Color(0xffffff);
  for (let n = 1; n <= LANES; n++) for (let t = 0; t < 5; t++) {
    m4.makeRotationY(Math.PI).setPosition(laneX(n) + (2 - t) * 0.32, TARGET_Y, TARGET_Z - 0.135);
    targets.setMatrixAt((n - 1) * 5 + t, m4);
    targets.setColorAt((n - 1) * 5 + t, black);
  }
  group.add(targets);

  // ---- video wall ----
  const wall = new THREE.Group();
  wall.position.set(60, 0, 6); wall.rotation.y = 0.38;
  const wk = new Kit();
  for (const x of [-4.5, 4.5]) wk.box(x, 0, 0.2, 0.5, 4, 0.5, DARK);
  wk.box(0, 4, 0.2, 13.2, 7.7, 0.5, 0x111418);
  wall.add(wk.mesh(matte));
  const screenCanvas = document.createElement('canvas');
  screenCanvas.width = 1024; screenCanvas.height = 576;
  const screenTex = new THREE.CanvasTexture(screenCanvas);
  screenTex.colorSpace = THREE.SRGBColorSpace;
  const display = new THREE.Mesh(new THREE.PlaneGeometry(12.6, 7.1), new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: false }));
  display.rotation.y = Math.PI; display.position.set(0, 7.85, -0.07);
  wall.add(display);
  group.add(wall);
  const screen = (title: string, sub: string, hits?: boolean[]) => {
    const g = screenCanvas.getContext('2d')!;
    g.fillStyle = '#0d1f1a'; g.fillRect(0, 0, 1024, 576);
    g.fillStyle = '#b8341c'; g.fillRect(0, 0, 1024, 14);
    g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 92px system-ui, sans-serif'; g.fillText(title, 512, hits ? 150 : 230, 960);
    g.font = '500 46px system-ui, sans-serif'; g.fillStyle = '#b9cdc4'; g.fillText(sub, 512, hits ? 250 : 340, 960);
    hits?.forEach((hit, i) => {
      g.beginPath(); g.arc(232 + i * 140, 420, 52, 0, Math.PI * 2);
      g.fillStyle = hit ? '#ffffff' : '#0d1f1a'; g.fill();
      g.lineWidth = 8; g.strokeStyle = hit ? '#ffffff' : '#b8341c'; g.stroke();
    });
    screenTex.needsUpdate = true;
  };

  // ---- floodlights ----
  const masts: [number, number, number, number][] = [   // x, z, aim x, aim z
    [-56, -95, -22, -8], [-19, -95, -8, -48], [19, -95, 8, -48], [56, -95, 22, -8],
    [-98, -52, -66, -12], [74, -50, 30, -52],
  ];
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xd9dde2, emissive: 0xfff2d6, emissiveIntensity: 0 });
  const lamps = new Kit(), night: THREE.Object3D[] = [];
  const glow = new THREE.SpriteMaterial({ map: canvas(128, 128, g => {
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,246,225,1)'); grad.addColorStop(0.25, 'rgba(255,236,190,0.55)'); grad.addColorStop(1, 'rgba(255,230,170,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  }), color: new THREE.Color(2.4, 2.2, 1.8), blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  for (const [x, z, ax, az] of masts) {
    k.box(x, 0, z, 0.5, 23, 0.5, 0x59636d);
    lamps.box(x, 22.4, z, 3.4, 1.6, 0.5, 0xffffff, Math.atan2(ax - x, az - z));
    const halo = new THREE.Sprite(glow);
    halo.position.set(x, 23.2, z); halo.scale.setScalar(13);
    night.push(halo);
    group.add(halo);
    if (z > -90) continue;   // only the four masts behind the grandstands carry a real light: each one costs frames
    const spot = new THREE.SpotLight(0xfff1d8, 1500, 280, 0.7, 0.7, 1.6);
    spot.position.set(x, 23, z);
    spot.target.position.set(ax, 0, az);
    night.push(spot);
    group.add(spot, spot.target);
  }
  group.add(lamps.mesh(lampMat, false));
  group.add(k.mesh(matte));

  // ---- crowd ----
  const crowd = new THREE.InstancedMesh(person(), new THREE.MeshStandardMaterial({ roughness: 0.9 }), seats.length);
  const jackets = [0xc8102e, 0x1d4e89, 0xf2f2f2, 0x12312a, 0xf2a900, 0x2f2f33, 0x7a1f3d, 0x3c8dbc, 0xe8e2d0, 0x1b6b4a];
  const tint = new THREE.Color();
  seats.forEach(([x, y, z], i) => {
    m4.makeRotationY((rand() - 0.5) * 0.5).setPosition(x, y + rand() * 0.08, z);
    crowd.setMatrixAt(i, m4);
    crowd.setColorAt(i, tint.setHex(jackets[Math.floor(rand() * jackets.length)]));
  });
  crowd.castShadow = true;
  group.add(crowd);

  // ---- biathletes on the range ----
  const shooters = [3, 4, 8, 11, 12, 17, 21, 22, 26, 29];
  const athletes = new THREE.InstancedMesh(skier(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), shooters.length);
  shooters.forEach((n, i) => {
    m4.makeRotationY((rand() - 0.5) * 0.2).setPosition(laneX(n), 0.27, FIRE_Z - 1.1);
    athletes.setMatrixAt(i, m4);
    athletes.setColorAt(i, tint.setHex(jackets[i % jackets.length]));
  });
  athletes.castShadow = true;
  group.add(athletes);

  screen('LE GRAND-BORNAND', 'Stade Sylvie-Becaert · 30 couloirs · 50 m');
  const setNight = (on: boolean) => {
    night.forEach(o => { o.visible = on; });
    lampMat.emissiveIntensity = on ? 6 : 0;
  };
  setNight(false);
  return {
    group, screen, setNight,
    shoot: (n, hits) => {
      for (let t = 0; t < 5; t++) targets.setColorAt((n - 1) * 5 + t, hits?.[t] ? white : black);
      targets.instanceColor!.needsUpdate = true;
    },
    dispose: () => group.traverse(o => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      for (const mat of [mesh.material].flat()) {
        if (!mat) continue;
        (mat as THREE.MeshStandardMaterial).map?.dispose();
        mat.dispose();
      }
    }),
  };
}

/** Skiers gliding round the stadium loop and the penalty loop; `tick` moves them. */
export function skiers(site: Site, course: THREE.CatmullRomCurve3): { mesh: THREE.InstancedMesh; tick: (t: number) => void } {
  const ring = new THREE.CatmullRomCurve3(penaltyLoop(48).map(([X, Z]) => {
    const [x, z] = site.frame.world(X, Z);
    return new THREE.Vector3(x, site.frame.y, z);
  }), true);
  const runs = [...Array.from({ length: 28 }, (_, i) => ({ curve: course, at: i / 28 + (i % 3) * 0.006, lift: 0.42 })),
    { curve: ring, at: 0.1, lift: 0.08 }, { curve: ring, at: 0.62, lift: 0.08 }];
  const lengths = new Map([[course, course.getLength()], [ring, ring.getLength()]]);
  const mesh = new THREE.InstancedMesh(skier(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), runs.length);
  const suits = [0xc8102e, 0x1d4e89, 0xf2f2f2, 0xf2a900, 0x3c8dbc, 0x1b6b4a, 0x7a1f3d];
  const c = new THREE.Color(), p = new THREE.Vector3(), d = new THREE.Vector3(), m = new THREE.Matrix4();
  runs.forEach((_, i) => mesh.setColorAt(i, c.setHex(suits[i % suits.length])));
  mesh.castShadow = true; mesh.frustumCulled = false;
  const tick = (t: number) => {
    runs.forEach((r, i) => {
      const u = (r.at + (t * 6.5) / lengths.get(r.curve)!) % 1;
      r.curve.getPointAt(u, p); r.curve.getTangentAt(u, d);
      m.makeRotationY(Math.atan2(d.x, d.z)).setPosition(p.x, (r.curve === course ? site.height(p.x, p.z) : p.y) + r.lift, p.z);
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  tick(0);
  return { mesh, tick };
}
