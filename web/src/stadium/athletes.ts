// Biathletes: an articulated figure (rounded limbs, skis, poles, rifle) posed by a few joints.
// Skating on the loop and the penalty loop, standing or prone on the range.
// Every athlete is drawn through two instanced meshes, so forty of them cost two draw calls.
import * as THREE from 'three';
import { FIRE_Z, Site, laneX, penaltyLoop } from './site';

type V = THREE.Vector3;
const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// The joints of one figure, in its own frame: x to its right, y up, z forward. Reused for every athlete.
const J = {
  pelvis: v(), neck: v(), head: v(), hip: [v(), v()], knee: [v(), v()], foot: [v(), v()],
  shoulder: [v(), v()], elbow: [v(), v()], hand: [v(), v()], ski: [v(), v()], skiDir: [v(), v()],
  poleTip: [v(), v()], rifleA: v(), rifleB: v(), poles: true,
};
const THIGH = 0.46, SHIN = 0.46, ARM = 0.3, FOREARM = 0.29, POLE = 1.5;
const tmp = v(), dirv = v(), perp = v();

/** Middle joint of a two-bone limb (knee, elbow) from its two ends, bending towards `hint`. */
function bend(root: V, end: V, l1: number, l2: number, hint: V, out: V): V {
  dirv.subVectors(end, root);
  const dist = Math.min(Math.max(dirv.length(), 1e-3), l1 + l2 - 1e-3);
  dirv.normalize();
  const along = (l1 * l1 + dist * dist - l2 * l2) / (2 * dist), off = Math.sqrt(Math.max(l1 * l1 - along * along, 0));
  perp.copy(hint).addScaledVector(dirv, -hint.dot(dirv)).normalize();
  return out.copy(root).addScaledVector(dirv, along).addScaledVector(perp, off);
}
const FORWARD = v(0, 0.2, 1), DOWN = v(0, -1, -0.3), hintArm = v();

/** Skating: weight shifts from one ski to the other, the free leg pushes out and back, both poles drive. */
function skate(phase: number) {
  const s = Math.sin(phase), lean = 0.52 + 0.06 * Math.cos(phase * 2);
  J.pelvis.set(-0.12 * s, 0.86 + 0.04 * Math.cos(phase * 2), 0);
  J.neck.set(J.pelvis.x * 0.6, J.pelvis.y + Math.cos(lean) * 0.56, Math.sin(lean) * 0.56);
  J.head.set(J.neck.x, J.neck.y + 0.15, J.neck.z + 0.09);
  const pull = 0.5 + 0.5 * Math.sin(phase * 2 + 0.6);
  for (let i = 0; i < 2; i++) {
    const side = i ? 1 : -1, push = Math.max(0, side * s);
    J.hip[i].set(J.pelvis.x + side * 0.1, J.pelvis.y, 0);
    J.foot[i].set(side * (0.17 + 0.4 * push), 0.07 + 0.05 * push, 0.06 - 0.42 * push);
    bend(J.hip[i], J.foot[i], THIGH, SHIN, FORWARD, J.knee[i]);
    J.skiDir[i].set(side * 0.32, 0, 1).normalize();
    J.ski[i].copy(J.foot[i]).addScaledVector(J.skiDir[i], 0.22).setY(0.02 + 0.04 * push);
    J.shoulder[i].set(J.neck.x + side * 0.2, J.neck.y - 0.06, J.neck.z - 0.02);
    J.hand[i].set(J.shoulder[i].x + side * 0.07, J.shoulder[i].y + 0.06 - 0.6 * pull, J.shoulder[i].z + 0.42 - 0.62 * pull);
    bend(J.shoulder[i], J.hand[i], ARM, FOREARM, hintArm.set(side * 0.4, -1, -0.6), J.elbow[i]);
    tmp.set(J.hand[i].x + side * 0.08, 0, J.hand[i].z - 0.55 - 0.55 * pull).sub(J.hand[i]).normalize();
    J.poleTip[i].copy(J.hand[i]).addScaledVector(tmp, POLE);
  }
  // the rifle rides on the back, along the spine, barrel up
  tmp.subVectors(J.neck, J.pelvis).normalize();
  J.rifleA.copy(J.pelvis).addScaledVector(tmp, 0.02).add(perp.set(0.04, Math.sin(lean) * 0.2, -Math.cos(lean) * 0.2));
  J.rifleB.copy(J.rifleA).addScaledVector(tmp, 0.98);
  J.poles = true;
}

/** Standing shot: side-on to the target, rifle level at the shoulder, aimed along `aim`. */
function standing(aim: V) {
  J.pelvis.set(0, 0.95, 0); J.neck.set(0, 1.5, -0.05); J.head.copy(J.neck).addScaledVector(aim, 0.1).setY(1.64);
  tmp.copy(J.neck).setY(1.47);
  J.rifleA.copy(tmp).addScaledVector(aim, -0.22); J.rifleB.copy(tmp).addScaledVector(aim, 0.82);
  for (let i = 0; i < 2; i++) {
    const side = i ? 1 : -1;
    J.hip[i].set(side * 0.1, 0.95, 0); J.foot[i].set(side * 0.2, 0.07, 0);
    bend(J.hip[i], J.foot[i], THIGH, SHIN, FORWARD, J.knee[i]);
    J.skiDir[i].set(0, 0, 1); J.ski[i].copy(J.foot[i]).setY(0.02).setZ(0.08);
    J.shoulder[i].set(side * 0.2, 1.44, -0.05);
    // the hand nearer the target carries the barrel, the other one is at the trigger
    J.hand[i].copy(tmp).addScaledVector(aim, i ? 0.42 : 0.06).setY(1.4);
    bend(J.shoulder[i], J.hand[i], ARM, FOREARM, DOWN, J.elbow[i]);
  }
  J.poles = false;
}

/** Prone shot: flat on the mat, elbows down, skis trailing behind. */
function prone() {
  J.pelvis.set(0, 0.17, -0.55); J.neck.set(0, 0.3, 0); J.head.set(0.03, 0.37, 0.15);
  J.rifleA.set(0.05, 0.3, 0.0); J.rifleB.set(0.0, 0.31, 1.05);
  for (let i = 0; i < 2; i++) {
    const side = i ? 1 : -1;
    J.hip[i].set(side * 0.1, 0.16, -0.55); J.foot[i].set(side * 0.32, 0.08, -1.44);
    bend(J.hip[i], J.foot[i], THIGH, SHIN, DOWN, J.knee[i]);
    J.skiDir[i].set(side * 0.25, 0, 1).normalize(); J.ski[i].copy(J.foot[i]).setY(0.03).addScaledVector(J.skiDir[i], -0.1);
    J.shoulder[i].set(side * 0.2, 0.28, -0.02);
    J.hand[i].set(i ? 0.09 : -0.02, 0.26, i ? 0.2 : 0.55);
    bend(J.shoulder[i], J.hand[i], ARM, FOREARM, hintArm.set(side * 0.6, -1, 0), J.elbow[i]);
  }
  J.poles = false;
}

const SUITS: [number, number][] = [   // main colour, accent: national race suits, no real design copied
  [0x1d4e89, 0xf2f2f2], [0xc8102e, 0x1b2a4a], [0xf2c200, 0x1d4e89], [0x23272b, 0xf2a900], [0x2a7de1, 0xf2f2f2],
  [0xd62828, 0xf2f2f2], [0xf2f2f2, 0x1d4e89], [0x1b6b4a, 0xf2f2f2], [0x7a1f3d, 0xf2c200], [0x3c8dbc, 0x23272b],
];
const SKIS = [0xe63946, 0xf2c200, 0x2a7de1, 0x23272b, 0xff7a00];
const SKIN = 0xe3b08f, ROUND = 15, BOXES = 5;

export function athletes(site: Site, course: THREE.CatmullRomCurve3): { group: THREE.Group; tick: (t: number) => void } {
  const ring = new THREE.CatmullRomCurve3(penaltyLoop(48).map(([X, Z]) => {
    const [x, z] = site.frame.world(X, Z);
    return new THREE.Vector3(x, site.frame.y, z);
  }), true);
  const length = new Map([[course, course.getLength()], [ring, ring.getLength()]]);
  const runs = [...Array.from({ length: 28 }, (_, i) => ({ curve: course, at: i / 28 + (i % 3) * 0.006, lift: 0.4 })),
    { curve: ring, at: 0.1, lift: 0.08 }, { curve: ring, at: 0.62, lift: 0.08 }];
  const shooters = [3, 4, 8, 11, 12, 17, 21, 22, 26, 29].map((lane, i) => ({ lane, prone: i % 2 === 1 }));
  const total = runs.length + shooters.length;

  const soft = new THREE.MeshStandardMaterial({ roughness: 0.65 }), hard = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.1 });
  const round = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 9), soft, total * ROUND);
  const boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), hard, total * BOXES);
  round.castShadow = boxes.castShadow = true;
  round.frustumCulled = boxes.frustumCulled = false;

  // ---- colours, once ----
  const c = new THREE.Color(), dark = new THREE.Color();
  for (let a = 0; a < total; a++) {
    const [main, accent] = SUITS[(a * 7 + 3) % SUITS.length];
    // torso, head, hat, thighs, shins, upper arms, forearms, boots, gloves
    const paint = [main, SKIN, accent, main, main, accent, accent, accent, accent, main, main, 0x1a1a1a, 0x1a1a1a, 0x1a1a1a, 0x1a1a1a];
    paint.forEach((hex, k) => round.setColorAt(a * ROUND + k, c.setHex(hex)));
    [SKIS[a % SKIS.length], SKIS[a % SKIS.length], 0x2b2b2b, 0x2b2b2b, 0x3a2a1c].forEach((hex, k) => boxes.setColorAt(a * BOXES + k, dark.setHex(hex)));
  }

  // ---- drawing one posed figure ----
  const world = new THREE.Matrix4(), local = new THREE.Matrix4(), q = new THREE.Quaternion(), mid = v(), size = v(), UP = v(0, 1, 0);
  const limb = (mesh: THREE.InstancedMesh, index: number, a: V, b: V, w: number, d = w, grow = 0.6) => {
    dirv.subVectors(b, a);
    const len = dirv.length() || 1e-3;
    q.setFromUnitVectors(UP, dirv.divideScalar(len));
    local.compose(mid.addVectors(a, b).multiplyScalar(0.5), q, size.set(w, mesh === round ? len / 2 + w * grow : len, d));
    mesh.setMatrixAt(index, local.premultiply(world));
  };
  const ball = (index: number, at: V, x: number, y = x, z = x) => {
    local.compose(at, q.identity(), size.set(x, y, z));
    round.setMatrixAt(index, local.premultiply(world));
  };
  const hat = v(), tipA = v(), tipB = v();
  const draw = (a: number) => {
    const r = a * ROUND, b = a * BOXES;
    limb(round, r, J.pelvis, J.neck, 0.17, 0.13, 0.5);
    ball(r + 1, J.head, 0.105, 0.12, 0.11);
    ball(r + 2, hat.copy(J.head).setY(J.head.y + 0.055), 0.112, 0.085, 0.116);
    for (let i = 0; i < 2; i++) {
      limb(round, r + 3 + i, J.hip[i], J.knee[i], 0.085);
      limb(round, r + 5 + i, J.knee[i], J.foot[i], 0.062);
      limb(round, r + 7 + i, J.shoulder[i], J.elbow[i], 0.058);
      limb(round, r + 9 + i, J.elbow[i], J.hand[i], 0.047);
      ball(r + 11 + i, tipA.copy(J.foot[i]).addScaledVector(J.skiDir[i], 0.06), 0.055, 0.06, 0.13);
      ball(r + 13 + i, J.hand[i], 0.05);
      tipA.copy(J.ski[i]).addScaledVector(J.skiDir[i], -0.9); tipB.copy(J.ski[i]).addScaledVector(J.skiDir[i], 0.95);
      limb(boxes, b + i, tipA, tipB, 0.06, 0.025);
      if (J.poles) limb(boxes, b + 2 + i, J.hand[i], J.poleTip[i], 0.018);
      else boxes.setMatrixAt(b + 2 + i, local.makeScale(0, 0, 0));
    }
    limb(boxes, b + 4, J.rifleA, J.rifleB, 0.045, 0.085);
  };

  // ---- the shooters never move: posed once ----
  const aim = v();
  shooters.forEach((s, i) => {
    const turn = s.prone ? 0.12 : 1.15;   // a standing shooter stands side-on to the target
    const [x, z] = site.frame.world(laneX(s.lane), FIRE_Z - (s.prone ? 1.3 : 1.0));
    world.makeRotationY(site.frame.angle + turn).setPosition(x, site.frame.y + 0.27, z);
    if (s.prone) prone(); else standing(aim.set(-Math.sin(turn), 0, Math.cos(turn)));
    draw(runs.length + i);
  });

  const p = v(), d = v();
  const tick = (t: number) => {
    runs.forEach((run, a) => {
      const u = (run.at + (t * 6.5) / length.get(run.curve)!) % 1;
      run.curve.getPointAt(u, p); run.curve.getTangentAt(u, d);
      world.makeRotationY(Math.atan2(d.x, d.z)).setPosition(p.x, (run.curve === course ? site.height(p.x, p.z) : p.y) + run.lift, p.z);
      skate(t * 5.2 + a * 1.7);
      draw(a);
    });
    round.instanceMatrix.needsUpdate = boxes.instanceMatrix.needsUpdate = true;
  };
  tick(0);
  const group = new THREE.Group();
  group.add(round, boxes);
  return { group, tick };
}
