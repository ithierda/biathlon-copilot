// The real-time scene: world assembly, day and night lighting, and the camera that glides
// from one viewpoint to the next and then lets the visitor walk around.
import { MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Finish, Light, Snowfall } from './atmosphere';
import { courseCurve, courseLights, forest, paths, terrain, village } from './landscape';
import { ROWS, ROW_D, ROW_H, STAND_BASE, Stadium, buildStadium } from './stadium';
import { athletes } from './athletes';
import { FIRE_Z, LANES, LANE_W, PENALTY, STAND_Z, Site, TARGET_Z, laneX } from './site';

export type View = 'overview' | 'range' | 'lane' | 'penalty' | 'stand' | 'follow';
export type Ride = { playing: boolean; speed: number };
export type Status = { calls: number; triangles: number; km: number; lapKm: number; altitude: number };
type Shot = { pos: [number, number, number]; look: [number, number, number]; fov: number };

/** Viewpoints in the stadium frame (X along the firing line, Z towards the targets, Y above the snow). */
function shot(view: View, lane: number): Shot {
  switch (view) {
    case 'range': return { pos: [-10, 19, STAND_Z - 9], look: [0, 1, 6], fov: 42 };
    case 'lane': return { pos: [laneX(lane), 1.7, FIRE_Z + 0.4], look: [laneX(lane), 1.05, TARGET_Z], fov: 5.5 };
    case 'penalty': return { pos: [PENALTY.x - 42, 30, PENALTY.z - 56], look: [PENALTY.x, 0, PENALTY.z], fov: 40 };
    case 'stand': return { pos: [-30, STAND_BASE + ROW_H * (ROWS - 4) + 1.25, STAND_Z - (ROWS - 4.5) * ROW_D], look: [-8, 1.5, 0], fov: 58 };
    default: return { pos: [-230, 150, -470], look: [0, 25, 0], fov: 42 };
  }
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

function World({ site, course, night, stadiumRef }: { site: Site; course: THREE.CatmullRomCurve3; night: boolean; stadiumRef: MutableRefObject<Stadium | null> }) {
  const world = useMemo(() => {
    const root = new THREE.Group();
    const stadium = buildStadium(site), homes = village(site), runners = athletes(site, course), lamps = courseLights(site, course);
    root.add(terrain(site), paths(site, course), forest(site, course), homes.walls, homes.windows, stadium.group, runners.group, lamps.group);
    return { root, stadium, homes, runners, lamps };
  }, [site, course]);
  useEffect(() => {
    stadiumRef.current = world.stadium;
    return () => {
      stadiumRef.current = null;
      world.root.traverse(o => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        [m.material].flat().forEach(mat => mat?.dispose());
      });
    };
  }, [world, stadiumRef]);
  useEffect(() => {
    world.stadium.setNight(night);
    world.lamps.setNight(night);
    const glass = world.homes.windows.material as THREE.MeshBasicMaterial;
    glass.vertexColors = night; glass.color.set(night ? 0xffffff : 0x1d2530).multiplyScalar(night ? 2.6 : 1); glass.toneMapped = !night; glass.needsUpdate = true;
  }, [world, night]);
  useFrame(({ clock }) => world.runners.tick(clock.elapsedTime));
  return <primitive object={world.root} />;
}

/** Glides to the chosen viewpoint, then hands the camera to the visitor (drag, wheel, right-drag). */
function Rig({ site, course, view, lane, ride, onFps, onSlow }: { site: Site; course: THREE.CatmullRomCurve3; view: View; lane: number; ride: Ride;
  onSlow: () => void; onFps: (fps: number, info: Status) => void }) {
  const { camera, gl } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  const controls = useMemo(() => {
    const c = new OrbitControls(cam, gl.domElement);
    Object.assign(c, { enableDamping: true, dampingFactor: 0.08, minDistance: 2, maxDistance: 6000,
      maxPolarAngle: Math.PI / 2 - 0.01, autoRotateSpeed: 0.35, zoomSpeed: 0.9, screenSpacePanning: false });
    return c;
  }, [cam, gl]);
  const move = useRef<{ t: number; dur: number; p0: THREE.Vector3; p1: THREE.Vector3; l0: THREE.Vector3; l1: THREE.Vector3; f0: number; f1: number } | null>(null);
  const first = useRef(true);
  const along = useRef(0);   // where the ride is on the lap, 0..1
  const lapLength = useMemo(() => course.getLength(), [course]);
  // the rider's eye and what it looks at, a little ahead on the loop
  const rider = useMemo(() => {
    const p = new THREE.Vector3(), a = new THREE.Vector3();
    return (u: number) => {
      course.getPointAt(u, p); course.getPointAt((u + 24 / lapLength) % 1, a);
      p.y = site.height(p.x, p.z) + 2.3; a.y = site.height(a.x, a.z) + 1.5;
      return { eye: p, ahead: a };
    };
  }, [course, lapLength, site]);
  const meter = useRef({ frames: 0, since: 0, slow: 0 });

  useEffect(() => {
    const stop = () => { controls.autoRotate = false; };
    controls.addEventListener('start', stop);
    return () => { controls.removeEventListener('start', stop); controls.dispose(); };
  }, [controls]);

  useEffect(() => {
    const s = shot(view, lane), at = (p: [number, number, number]) => {
      const [x, z] = site.frame.world(p[0], p[2]);
      return new THREE.Vector3(x, site.frame.y + p[1], z);
    };
    let p1 = at(s.pos), l1 = at(s.look);
    if (view === 'follow') { const r = rider(along.current); p1 = r.eye.clone(); l1 = r.ahead.clone(); s.fov = 62; }
    const still = first.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    first.current = false;
    controls.autoRotate = false;
    if (still) {
      cam.position.copy(p1); controls.target.copy(l1); cam.fov = s.fov; cam.updateProjectionMatrix();
      controls.autoRotate = view === 'overview' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      controls.update();
      return;
    }
    const dist = cam.position.distanceTo(p1);
    move.current = { t: 0, dur: Math.min(Math.max(dist / 150, 1.5), 3.6), p0: cam.position.clone(), p1,
      l0: controls.target.clone(), l1, f0: cam.fov, f1: s.fov };
    controls.enabled = false;
  }, [view, lane, site, cam, controls, rider]);

  useFrame((state, dt) => {
    const m = move.current;
    if (m) {
      m.t = Math.min(m.t + dt / m.dur, 1);
      const e = ease(m.t);
      cam.position.lerpVectors(m.p0, m.p1, e);
      cam.position.y += Math.sin(Math.PI * e) * m.p0.distanceTo(m.p1) * 0.06;   // a slight arc, not a straight slide
      controls.target.lerpVectors(m.l0, m.l1, e);
      // the zoom follows a geometric curve so a tight lens (the lane view) does not snap in at the end
      cam.fov = m.f0 * (m.f1 / m.f0) ** e;
      cam.updateProjectionMatrix();
      cam.lookAt(controls.target);
      if (m.t === 1) { move.current = null; controls.enabled = true; controls.autoRotate = view === 'overview'; }
    } else if (view === 'follow' && ride.playing) {
      // riding the loop: the camera glides along the centre line; pausing hands it back to the visitor
      along.current = (along.current + (dt * ride.speed) / lapLength) % 1;
      const r = rider(along.current), k = 1 - Math.exp(-dt * 5);
      cam.position.lerp(r.eye, k); controls.target.lerp(r.ahead, k);
      cam.lookAt(controls.target);
      controls.enabled = false;
    } else {
      controls.enabled = true;
      controls.rotateSpeed = controls.panSpeed = Math.min(cam.fov / 42, 1);
      controls.update();
      const floor = site.height(cam.position.x, cam.position.z) + 1.3;   // never under the snow
      if (cam.position.y < floor) cam.position.y = floor;
    }
    const f = meter.current;
    f.frames++; f.since += dt;
    if (f.since >= 0.5) {
      onFps(Math.round(f.frames / f.since), { calls: state.gl.info.render.calls, triangles: state.gl.info.render.triangles,
        km: (along.current * lapLength) / 1000, lapKm: lapLength / 1000, altitude: site.height(cam.position.x, cam.position.z) });
      // a machine that cannot hold the pace gets a lighter image (a paused tab, near 1 image/s, is not one)
      const rate = f.frames / f.since;
      f.slow = rate > 10 && rate < 48 ? f.slow + 1 : 0;
      if (f.slow === 4) { onSlow(); f.slow = -4; }   // one step down, then time to settle before the next
      f.frames = 0; f.since = 0;
    }
  });
  return null;
}

const SHARPNESS = [2, 1.5, 1.25, 1];   // pixels drawn per screen point

/** One invisible strip per lane: hovering lights it up, clicking takes the shooter's place. */
function Lanes({ site, lane, active, onPick }: { site: Site; lane: number; active: boolean; onPick: (lane: number) => void }) {
  const glow = useRef<THREE.Mesh>(null);
  const depth = TARGET_Z - FIRE_Z + 8, midZ = (TARGET_Z + FIRE_Z) / 2 - 4;
  const over = (e: ThreeEvent<PointerEvent>, n: number) => {
    e.stopPropagation();
    if (glow.current) { glow.current.position.x = laneX(n); glow.current.visible = true; }
    document.body.style.cursor = 'pointer';
  };
  const rest = () => {
    if (glow.current) { glow.current.visible = active; glow.current.position.x = laneX(lane); }
    document.body.style.cursor = '';
  };
  const out = useRef(rest);
  out.current = rest;
  useEffect(() => { out.current(); }, [active, lane]);
  useEffect(() => () => { document.body.style.cursor = ''; }, []);
  return (
    <group position={[site.frame.ox, site.frame.y, site.frame.oz]} rotation-y={site.frame.angle}>
      {Array.from({ length: LANES }, (_, i) => (
        <mesh key={i} position={[laneX(i + 1), 0.6, midZ]} onPointerOver={e => over(e, i + 1)} onPointerOut={() => out.current()}
          onClick={e => { if (e.delta < 5) { e.stopPropagation(); onPick(i + 1); } }}>
          <boxGeometry args={[LANE_W, 1.2, depth]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      ))}
      <mesh ref={glow} position={[laneX(lane), 0.04, midZ + 4]} rotation-x={-Math.PI / 2} visible={active}>
        <planeGeometry args={[LANE_W - 0.1, TARGET_Z - FIRE_Z]} />
        <meshBasicMaterial color="#b8341c" transparent opacity={0.12} depthWrite={false} />
      </mesh>
    </group>
  );
}

export function StadiumScene({ site, night, view, lane, ride, onPick, onFps, stadiumRef }: {
  site: Site; night: boolean; view: View; lane: number; ride: Ride; onPick: (lane: number) => void;
  onFps: (fps: number, info: Status) => void; stadiumRef: MutableRefObject<Stadium | null>;
}) {
  const course = useMemo(() => courseCurve(site), [site]);
  // full screen resolution first; each time the pace drops, one step down
  const [level, setLevel] = useState(0);
  const onSlow = useCallback(() => setLevel(l => Math.min(l + 1, SHARPNESS.length - 1)), []);
  return (
    <Canvas shadows dpr={Math.min(window.devicePixelRatio || 1, SHARPNESS[level])} camera={{ fov: 42, near: 0.5, far: 34000 }} gl={{ antialias: true, powerPreference: 'high-performance' }}>
      <Light site={site} night={night} />
      <World site={site} course={course} night={night} stadiumRef={stadiumRef} />
      <Lanes site={site} lane={lane} active={view === 'lane'} onPick={onPick} />
      <Snowfall night={night} />
      <Finish night={night} />
      <Rig site={site} course={course} view={view} lane={lane} ride={ride} onFps={onFps} onSlow={onSlow} />
    </Canvas>
  );
}
