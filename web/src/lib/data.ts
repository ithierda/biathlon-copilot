// Static JSON produced by the Python export agent (`copilot export`).
import { useEffect, useState } from 'react';

export interface Podium { name: string; nat: string; behind: number | null }

export interface Race {
  id: string;
  discipline: string;
  category: 'SW' | 'SM' | 'MX';
  label: string;
  start: string; // ISO UTC
  final: boolean;
  status: string;
  podium?: Podium[];
  start_list?: number;
}

export interface Stage {
  id: string;
  name: string;
  nat: string;
  start: string;
  end: string;
  altitude: number | null;
  championship: boolean;
  races: Race[];
}

export interface Calendar { season: string; stages: Stage[] }

export interface ResultRow {
  rank: number | null;
  bib: string;
  name: string;
  nat: string;
  id: string;
  team: boolean;
  time: number | null;
  behind: number | null;
  shootings: string | null;
  misses: number | null;
  irm: string | null;
  wc: number | null;
  hits: (string | null)[] | null; // per bout, '1' = hit, '0' = miss
}

export interface RaceDetail extends Race { positions: string; results: ResultRow[] }

export interface Meta { generated_at: string; season: string; races: number }

type State<T> = { data?: T; error?: string };

const cache = new Map<string, unknown>();

export function useJson<T>(path: string): State<T> {
  const [state, setState] = useState<State<T>>(() =>
    cache.has(path) ? { data: cache.get(path) as T } : {});
  useEffect(() => {
    if (cache.has(path)) { setState({ data: cache.get(path) as T }); return; }
    let alive = true;
    fetch(`/data/${path}`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(d => { cache.set(path, d); if (alive) setState({ data: d }); })
      .catch(e => { if (alive) setState({ error: String(e) }); });
    return () => { alive = false; };
  }, [path]);
  return state;
}

export const allRaces = (c: Calendar) =>
  c.stages.flatMap(s => s.races.map(r => ({ ...r, stage: s })));
