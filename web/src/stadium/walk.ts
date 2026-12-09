// On foot: what stops the visitor (trunks and chalet walls) and the keys that move them.

/** A chalet as drawn: a box around (cx, cz), `hl` metres along (ux, uz) and `hw` across. */
export type Footprint = { cx: number; cz: number; ux: number; uz: number; hl: number; hw: number };

const CELL = 20, BODY = 0.35;

/** Trunks and walls sorted into 20 m cells, so a step only looks at its neighbours. */
export class Solid {
  private cells = new Map<number, { trees: number[]; homes: Footprint[] }>();
  constructor(trunks: Float32Array, homes: Footprint[]) {
    const cell = (i: number, j: number) => {
      const k = i * 100003 + j;
      let c = this.cells.get(k);
      if (!c) this.cells.set(k, c = { trees: [], homes: [] });
      return c;
    };
    for (let t = 0; t < trunks.length; t += 3) cell(Math.floor(trunks[t] / CELL), Math.floor(trunks[t + 1] / CELL)).trees.push(trunks[t], trunks[t + 1], trunks[t + 2]);
    for (const h of homes) {
      const r = Math.hypot(h.hl, h.hw) + 1;
      for (let i = Math.floor((h.cx - r) / CELL); i <= Math.floor((h.cx + r) / CELL); i++)
        for (let j = Math.floor((h.cz - r) / CELL); j <= Math.floor((h.cz + r) / CELL); j++) cell(i, j).homes.push(h);
    }
  }

  /** Moves a point out of whatever it walked into: around a trunk, or back out through the nearest wall. */
  push(p: { x: number; z: number }) {
    const c = this.cells.get(Math.floor(p.x / CELL) * 100003 + Math.floor(p.z / CELL));
    if (!c) return;
    for (let t = 0; t < c.trees.length; t += 3) {
      const dx = p.x - c.trees[t], dz = p.z - c.trees[t + 1], d = Math.hypot(dx, dz), r = c.trees[t + 2] + BODY;
      if (d < r) { p.x = c.trees[t] + (dx / (d || 1)) * r; p.z = c.trees[t + 1] + (dz / (d || 1)) * r; }
    }
    for (const h of c.homes) {
      const dx = p.x - h.cx, dz = p.z - h.cz, a = dx * h.ux + dz * h.uz, b = dx * -h.uz + dz * h.ux;
      const ia = h.hl + BODY - Math.abs(a), ib = h.hw + BODY - Math.abs(b);
      if (ia <= 0 || ib <= 0) continue;
      const na = ia < ib ? Math.sign(a) * (h.hl + BODY) : a, nb = ia < ib ? b : Math.sign(b) * (h.hw + BODY);
      p.x = h.cx + na * h.ux - nb * h.uz; p.z = h.cz + na * h.uz + nb * h.ux;
    }
  }
}

/** Keys by their place on the keyboard, so ZQSD on a French keyboard and WASD elsewhere both work. */
export const KEYS = {
  ahead: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  run: ['ShiftLeft', 'ShiftRight'],
};
