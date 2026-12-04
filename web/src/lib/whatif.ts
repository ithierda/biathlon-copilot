// « Et si… ? » on a finished race — same function as pipeline/copilot/whatif.py (reference).
// new time = real time + (new misses − real misses) × cost of one miss for this athlete.
// tests/fixtures/whatif_cases.json is checked by both pytest and vitest.

export interface WhatIfRow { id: string; time: number | null; misses: number; loop: number }
export interface Replayed { id: string; time: number | null; misses: number; rank: number | null }

const round1 = (x: number) => Math.round(x * 10) / 10;

export function replay(rows: WhatIfRow[], delta: Record<string, number>): Replayed[] {
  const out = rows.map(r => {
    const d = Math.max(delta[r.id] ?? 0, -r.misses);
    return { id: r.id, time: r.time == null ? null : round1(r.time + d * r.loop), misses: r.misses + d, rank: null as number | null };
  });
  const timed = out.filter(x => x.time != null).map(x => x.time as number).sort((a, b) => a - b);
  out.forEach(x => { x.rank = x.time == null ? null : 1 + timed.filter(t => t < (x.time as number)).length; });
  return out.sort((a, b) =>
    Number(a.rank == null) - Number(b.rank == null) || (a.rank ?? 0) - (b.rank ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
