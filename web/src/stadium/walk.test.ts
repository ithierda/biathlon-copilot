import { describe, expect, it } from 'vitest';
import { Solid } from './walk';

describe('Solid', () => {
  // a chalet 10 m by 6 m centred on (100, 100), turned 30°, and one fir with 1 m of boughs at head height
  const a = Math.PI / 6;
  const solid = new Solid(new Float32Array([50, 50, 1]), [{ cx: 100, cz: 100, ux: Math.cos(a), uz: Math.sin(a), hl: 5, hw: 3 }]);

  it('keeps the visitor outside a trunk', () => {
    const p = { x: 50.3, z: 50 };
    solid.push(p);
    expect(Math.hypot(p.x - 50, p.z - 50)).toBeGreaterThanOrEqual(1.34);
  });

  it('sends a step into a wall back out through the nearest one', () => {
    const p = { x: 100 + 2.6 * -Math.sin(a), z: 100 + 2.6 * Math.cos(a) };   // 2.6 m across, inside the 3 m half-width
    solid.push(p);
    const across = (p.x - 100) * -Math.sin(a) + (p.z - 100) * Math.cos(a);
    expect(across).toBeCloseTo(3.35, 5);
  });

  it('leaves open ground alone', () => {
    const p = { x: 130, z: 70 };
    solid.push(p);
    expect(p).toEqual({ x: 130, z: 70 });
  });
});
