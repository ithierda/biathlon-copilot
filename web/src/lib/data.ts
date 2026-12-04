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
  forecast?: boolean;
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
  loop: number | null; // seconds lost per miss (penalty loop or minute), for « Et si »
}

export interface RaceDetail extends Race {
  positions: string; results: ResultRow[];
  penalty: { kind: 'loop' | 'minute'; default_s: number } | null;
}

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

// ---- Prediction agent (`copilot predict`, `copilot backtest`) ----
export interface AthleteForecast {
  ibu_id: string; name: string; nat: string; bib: string | null; start_gap_s: number;
  p_win: number; p_podium: number; p_top10: number;
  rank_median: number; rank_p10: number; rank_p90: number;
  misses_mean: number; p_clean: number; ski_rank_median: number; behind_median_s: number;
  hit_prone: number; hit_standing: number; ski_rank_field: number; range_rank_field: number;
  races_known: number; recent: (number | string)[];
}

export interface Explanation {
  summary: string;
  favourites: { ibu_id: string; text: string }[];
  verified: boolean;
  model: string;
  fallback: boolean;
  attempts: number;
  rejected_issues: string[];
}

export interface RaceForecast {
  race_id: string; label: string; discipline: string; category: string; start: string;
  field_source: 'start_list' | 'provisional'; n_sims: number; generated_at: string;
  model_version: string; athletes: AthleteForecast[]; explanation: Explanation | null;
}

export interface ForecastIndex {
  season: string;
  races: { race_id: string; label: string; start: string; field_source: string; category: string;
    favourites: { name: string; nat: string; p_win: number }[] }[];
}

interface Scores { brier: number; log_loss: number }
interface Group { model: Scores; baseline: Scores; n: number; brier_skill: number }
interface CalBin { from: number; to: number; n: number; predicted: number; observed: number }
export interface BacktestReport {
  n_races: number; n_rows: number;
  targets: Record<'win' | 'podium' | 'top10', Record<string, Group> & {
    calibration: { model: CalBin[]; baseline: CalBin[] } }>;
}
export interface Evals {
  model_version: string; tuning_seasons: string[]; test_seasons: string[]; baseline: string;
  tuning: BacktestReport; test: BacktestReport; generated_at: string;
}
