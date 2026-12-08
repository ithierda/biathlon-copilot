// Surfaces drawn in code at start-up: fir boughs, timber walls, snow grain. Nothing is downloaded.
import * as THREE from 'three';
import { rng } from './site';

function sheet(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!];
}

function finished(c: HTMLCanvasElement, repeatV: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = repeatV ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** One ring of fir boughs seen from outside: needles, snow lying on them, and a ragged lower edge cut out. */
export function firTexture(): THREE.CanvasTexture {
  const [c, g] = sheet(256, 256), rand = rng(21);
  const shade = g.createLinearGradient(0, 0, 0, 256);
  shade.addColorStop(0, '#0a2214'); shade.addColorStop(0.45, '#17482a'); shade.addColorStop(1, '#27683a');
  g.fillStyle = shade; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1400; i++) {   // needles, hanging outwards
    const x = rand() * 256, y = rand() * 256, len = 6 + rand() * 14, lean = (rand() - 0.5) * 7;
    g.strokeStyle = `rgba(${24 + rand() * 34},${84 + rand() * 70},${40 + rand() * 30},${0.35 + rand() * 0.4})`;
    g.lineWidth = 1 + rand();
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + lean, y + len); g.stroke();
  }
  for (let i = 0; i < 90; i++) {     // snow sits on the outer half of each bough, where the sky sees it
    const x = rand() * 256, y = 70 + rand() * 165, rx = 9 + rand() * 20, ry = 4 + rand() * 9;
    for (const dx of [-256, 0, 256]) {
      g.fillStyle = `rgba(${236 + rand() * 12},${242 + rand() * 10},255,${0.75 + rand() * 0.25})`;
      g.beginPath(); g.ellipse(x + dx, y, rx, ry, (rand() - 0.5) * 0.5, 0, Math.PI * 2); g.fill();
    }
  }
  g.globalCompositeOperation = 'destination-out';
  for (let x = 0; x < 256; x += 16) {  // gaps between the bough tips
    g.beginPath(); g.moveTo(x - 1, 257); g.lineTo(x + 3 + rand() * 4, 256 - 30 - rand() * 75); g.lineTo(x + 9 + rand() * 5, 257); g.fill();
  }
  return finished(c, false);
}

/** A chalet wall, 4 m wide and tiling sideways: rendered masonry on the lowest fifth, a beam, then vertical boards. */
export function timberTexture(): THREE.CanvasTexture {
  const [c, g] = sheet(512, 512), rand = rng(22), beam = 410;
  for (let x = 0; x < 512;) {          // boards: each its own tone, a dark joint between two
    const w = 16 + Math.floor(rand() * 10), tone = 178 + rand() * 60;
    g.fillStyle = `rgb(${tone},${tone * 0.9},${tone * 0.8})`; g.fillRect(x, 0, w, beam);
    for (let k = 0; k < 5; k++) {
      g.fillStyle = `rgba(70,45,25,${0.05 + rand() * 0.1})`; g.fillRect(x + 1 + rand() * (w - 3), 0, 1, beam);
    }
    if (rand() < 0.3) { g.fillStyle = 'rgba(60,35,20,0.5)'; g.beginPath(); g.ellipse(x + w / 2, rand() * beam, 2.5, 4, 0, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = 'rgba(25,15,8,0.75)'; g.fillRect(x + w - 2, 0, 2, beam);
    x += w;
  }
  const weather = g.createLinearGradient(0, 0, 0, beam);   // darker under the eaves, bleached lower down
  weather.addColorStop(0, 'rgba(30,18,10,0.35)'); weather.addColorStop(0.5, 'rgba(0,0,0,0)'); weather.addColorStop(1, 'rgba(255,255,255,0.08)');
  g.fillStyle = weather; g.fillRect(0, 0, 512, beam);
  g.fillStyle = '#efe9dd'; g.fillRect(0, beam, 512, 512 - beam);
  for (let i = 0; i < 2600; i++) {     // roughcast
    const v = rand();
    g.fillStyle = v < 0.5 ? `rgba(120,110,95,${0.05 + rand() * 0.1})` : `rgba(255,255,255,${0.1 + rand() * 0.15})`;
    g.fillRect(rand() * 512, beam + rand() * (512 - beam), 1 + rand() * 2, 1 + rand() * 2);
  }
  g.fillStyle = '#5b3d25'; g.fillRect(0, beam - 6, 512, 10);
  g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, beam + 4, 512, 3);
  return finished(c, false);
}
/** Where the masonry ends on `timberTexture`, from the bottom. */
export const TIMBER_BASE = 0.2;

/** Fine grain for the snow, as a tiling normal map: wind ripples and small lumps. */
export function snowGrain(): THREE.CanvasTexture {
  const n = 256, rand = rng(23), h = new Float32Array(n * n);
  for (const [cells, gain] of [[8, 1], [16, 0.6], [32, 0.35], [64, 0.2]]) {
    const lattice = Float32Array.from({ length: cells * cells }, () => rand());
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const gx = (x / n) * cells, gy = (y / n) * cells * 0.6, i = Math.floor(gx), j = Math.floor(gy);   // stretched: ripples
      const fx = gx - i, fy = gy - j, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const at = (a: number, b: number) => lattice[(b % cells) * cells + (a % cells)];
      h[y * n + x] += gain * ((at(i, j) * (1 - sx) + at(i + 1, j) * sx) * (1 - sy) + (at(i, j + 1) * (1 - sx) + at(i + 1, j + 1) * sx) * sy);
    }
  }
  const [c, g] = sheet(n, n), img = g.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = h[y * n + (x + 1) % n] - h[y * n + (x + n - 1) % n], dy = h[((y + 1) % n) * n + x] - h[((y + n - 1) % n) * n + x];
    const len = Math.hypot(dx * 3, dy * 3, 1), r = (y * n + x) * 4;
    img.data[r] = 127.5 - (dx * 3 / len) * 127.5; img.data[r + 1] = 127.5 - (dy * 3 / len) * 127.5; img.data[r + 2] = 127.5 + (1 / len) * 127.5; img.data[r + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = finished(c, true);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}
