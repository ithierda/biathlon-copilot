// What makes the picture: sun or dusk light, sky, fog, falling snow, and the finishing pass
// (glow around lights, richer colours, a soft vignette).
import { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Site, rng } from './site';

// Where the sun is by day, and where it has just set in the evening (west-south-west).
const SUN = new THREE.Vector3(-0.72, 0.5, 0.48).normalize();
const DUSK = new THREE.Vector3(-0.86, 0.16, 0.48).normalize();

/** The evening sky: deep blue overhead, a band of orange and pink where the sun went down. */
function duskDome(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { west: { value: new THREE.Vector2(DUSK.x, DUSK.z).normalize() } },
    vertexShader: 'varying vec3 dir; void main() { dir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform vec2 west; varying vec3 dir;
      void main() {
        vec3 d = normalize(dir);
        float h = clamp(d.y, 0.0, 1.0);
        float toSun = pow(max(dot(normalize(d.xz + 1e-5), west), 0.0), 3.0);
        vec3 zenith = vec3(0.012, 0.03, 0.12), mid = vec3(0.09, 0.1, 0.36);
        vec3 glow = mix(vec3(0.5, 0.16, 0.42), vec3(2.4, 0.75, 0.22), toSun);
        vec3 low = mix(vec3(0.16, 0.14, 0.42), glow, 0.25 + 0.75 * toSun);
        vec3 c = mix(low, mid, smoothstep(0.0, 0.22 + 0.1 * toSun, h));
        c = mix(c, zenith, smoothstep(0.18, 0.75, h));
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(15000, 32, 16), mat);
  dome.frustumCulled = false;
  return dome;
}

/** Sun or evening light, sky and fog. One shadow-casting light, whose shadow map follows what the visitor looks at. */
export function Light({ site, night }: { site: Site; night: boolean }) {
  const { scene, gl } = useThree();
  const rig = useMemo(() => {
    const sun = new THREE.DirectionalLight();
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    Object.assign(sun.shadow.camera, { near: 10, far: 1700 });
    sun.shadow.bias = -0.0004;
    sun.target.position.set(site.frame.ox, site.frame.y, site.frame.oz);
    const sky = new Sky();
    sky.scale.setScalar(26000);
    Object.assign(sky.material.uniforms.turbidity, { value: 1.6 });
    Object.assign(sky.material.uniforms.rayleigh, { value: 1.9 });
    Object.assign(sky.material.uniforms.mieCoefficient, { value: 0.003 });
    Object.assign(sky.material.uniforms.mieDirectionalG, { value: 0.85 });
    sky.material.uniforms.sunPosition.value.copy(SUN);
    const rand = rng(5), pts = new Float32Array(1800 * 3);
    for (let i = 0; i < 1800; i++) {
      const a = rand() * Math.PI * 2, e = Math.asin(0.12 + rand() * 0.88);
      pts.set([Math.cos(a) * Math.cos(e) * 12000, Math.sin(e) * 12000, Math.sin(a) * Math.cos(e) * 12000], i * 3);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xdfe8ff, size: 1.5, sizeAttenuation: false, fog: false,
      transparent: true, opacity: 0.85 }));
    return { sun, sky, stars, dome: duskDome(), hemi: new THREE.HemisphereLight() };
  }, [site]);
  useEffect(() => {
    const { sun, sky, stars, dome, hemi } = rig;
    // by day a warm sun and blue shadows; in the evening the last orange light rakes across the snow
    sun.color.set(night ? 0xff8a4a : 0xfff0d6); sun.intensity = night ? 0.55 : 3.6;
    hemi.color.set(night ? 0x3f4fa8 : 0xcfe0ff); hemi.groundColor.set(night ? 0x1a1c3a : 0xb9cdf5); hemi.intensity = night ? 0.62 : 0.95;
    sky.visible = !night; stars.visible = dome.visible = night;
    scene.fog = night ? new THREE.Fog(0x1c1a44, 400, 9500) : new THREE.Fog(0xbfd6f2, 900, 17000);
    gl.toneMappingExposure = night ? 0.95 : 0.74;
  }, [rig, night, scene, gl]);
  // The shadow map covers the ground ahead of the camera: tight and crisp at walking height, wide from the air.
  // It moves by whole texels, so shadow edges do not crawl as the visitor moves.
  const aim = useMemo(() => ({ fwd: new THREE.Vector3(), c: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(), half: 0 }), []);
  useFrame(({ camera }) => {
    const { sun } = rig, dir = night ? DUSK : SUN, p = camera.position;
    const above = Math.max(p.y - site.height(p.x, p.z), 0);
    const half = above < 30 ? 110 : above < 120 ? 220 : above < 420 ? 460 : 900, texel = (2 * half) / sun.shadow.mapSize.x;
    camera.getWorldDirection(aim.fwd).setY(0).normalize();
    aim.c.copy(p).addScaledVector(aim.fwd, Math.min(above * 1.4 + half * 0.55, 1200));
    aim.c.y = site.height(aim.c.x, aim.c.z);
    aim.right.set(0, 1, 0).cross(dir).normalize(); aim.up.copy(dir).cross(aim.right);
    const a = Math.round(aim.c.dot(aim.right) / texel) * texel, b = Math.round(aim.c.dot(aim.up) / texel) * texel, c = aim.c.dot(dir);
    sun.target.position.set(0, 0, 0).addScaledVector(aim.right, a).addScaledVector(aim.up, b).addScaledVector(dir, c);
    sun.position.copy(sun.target.position).addScaledVector(dir, 800);
    if (half !== aim.half) {
      aim.half = half;
      Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half });
      sun.shadow.camera.updateProjectionMatrix();
      sun.shadow.normalBias = Math.max(texel * 5, 0.12);
    }
  });
  useEffect(() => () => { scene.fog = null; }, [scene]);
  return <><primitive object={rig.sun} /><primitive object={rig.sun.target} /><primitive object={rig.hemi} />
    <primitive object={rig.sky} /><primitive object={rig.dome} /><primitive object={rig.stars} /></>;
}

const GRADE = {
  uniforms: { tDiffuse: { value: null }, saturation: { value: 1.25 }, vignette: { value: 0.5 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float saturation; uniform float vignette; varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float grey = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = max(mix(vec3(grey), c.rgb, saturation), 0.0);
      vec2 d = vUv - 0.5;
      c.rgb *= 1.0 - vignette * dot(d, d);
      gl_FragColor = c;
    }`,
};

/** The finishing pass. It takes over the drawing of each frame: scene, glow, colour grade, screen. */
export function Finish({ night }: { night: boolean }) {
  const { gl, scene, camera, size, viewport } = useThree();
  const post = useMemo(() => {
    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    const composer = new EffectComposer(gl, target);
    const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.2, 0.6, 1.0);
    const grade = new ShaderPass(GRADE);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(bloom);
    composer.addPass(grade);
    composer.addPass(new OutputPass());
    return { composer, bloom, grade, target };
  }, [gl, scene, camera]);
  useEffect(() => {
    post.composer.setPixelRatio(viewport.dpr);
    post.composer.setSize(size.width, size.height);
  }, [post, size, viewport.dpr]);
  useEffect(() => {
    // by day only the brightest glints glow; in the evening every lamp and window does
    post.bloom.threshold = night ? 1.5 : 2.4; post.bloom.strength = night ? 0.5 : 0.12; post.bloom.radius = night ? 0.65 : 0.4;
    post.grade.uniforms.saturation.value = night ? 1.3 : 1.28;
    post.grade.uniforms.vignette.value = night ? 0.9 : 0.45;
  }, [post, night]);
  useEffect(() => () => { post.composer.dispose(); post.target.dispose(); }, [post]);
  useFrame(() => post.composer.render(), 1);
  return null;
}

/** Light snowfall in the evening: a box of flakes that wraps around the camera, moved on the graphics card. */
export function Snowfall({ night }: { night: boolean }) {
  const flakes = useMemo(() => {
    const BOX = 90, COUNT = 2600, rand = rng(21), pos = new Float32Array(COUNT * 3);
    for (let i = 0; i < COUNT * 3; i++) pos[i] = rand() * BOX;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { time: { value: 0 }, eye: { value: new THREE.Vector3() }, box: { value: BOX }, scale: { value: 1 } },
      vertexShader: `
        uniform float time; uniform vec3 eye; uniform float box; uniform float scale;
        void main() {
          vec3 p = position + vec3(-0.7, -1.7, 0.3) * time + vec3(sin(time + position.y), 0.0, cos(time * 0.7 + position.x)) * 0.4;
          p = mod(p - eye, box) + eye - box * 0.5;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = min(scale * 0.09 / -mv.z, 9.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: 'void main() { float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(1.0), smoothstep(0.5, 0.1, d) * 0.7); }',
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    return points;
  }, []);
  useFrame(({ clock, camera, size, viewport }) => {
    flakes.visible = night;
    const u = (flakes.material as THREE.ShaderMaterial).uniforms;
    u.time.value = clock.elapsedTime;
    u.eye.value.copy(camera.position);
    // flake size in pixels for a given distance, whatever the lens
    u.scale.value = (size.height * viewport.dpr) / (2 * Math.tan(((camera as THREE.PerspectiveCamera).fov * Math.PI) / 360));
  });
  useEffect(() => () => { flakes.geometry.dispose(); (flakes.material as THREE.Material).dispose(); }, [flakes]);
  return <primitive object={flakes} />;
}
