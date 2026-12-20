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
  legs?: RelayLeg[]; // relays only
}

/** One leg of a relay. `time` is the leg's own time; `position` and `behind` are the team's at the exchange. */
export interface RelayLeg {
  leg: number; name: string; id: string;
  time: number | null; time_rank: number | null;
  position: number | null; behind: number | null;
  ski: number | null; ski_rank: number | null;
  bouts: { loops: number; spares: number }[];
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

export interface LegForecast {
  leg: number; ibu_id: string; name: string; hit_prone: number; hit_standing: number;
  ski_rank_leg: number; races_known: number;
}
export interface TeamForecast {
  nat: string; name: string; bib: string | null;
  p_win: number; p_podium: number; p_top6: number;
  rank_median: number; rank_p10: number; rank_p90: number;
  spares_mean: number; p_loop: number; behind_median_s: number;
  exchange_rank: number[]; legs: LegForecast[];
}
export interface RelayForecast {
  kind: 'relay'; race_id: string; label: string; discipline: string; category: string; start: string;
  field_source: 'start_list' | 'provisional'; lineup_from: string | null; n_sims: number;
  generated_at: string; model_version: string; teams: TeamForecast[];
}
export const isRelayForecast = (f: RaceForecast | RelayForecast): f is RelayForecast =>
  'teams' in f;

export interface ForecastIndex {
  season: string;
  races: { race_id: string; label: string; start: string; field_source: string; category: string;
    kind?: 'relay' | 'individual';
    favourites: { name: string; nat: string; p_win: number }[] }[];
}

interface Scores { brier: number; log_loss: number }
export interface Group { model: Scores; baseline: Scores; n: number; brier_skill: number }
interface CalBin { from: number; to: number; n: number; predicted: number; observed: number }
export interface BacktestReport<T extends string = 'win' | 'podium' | 'top10'> {
  n_races: number; n_rows: number;
  targets: Record<T, Record<string, Group> & {
    calibration: { model: CalBin[]; baseline: CalBin[] } }>;
}
type RelayReport = BacktestReport<'win' | 'podium' | 'top6'>;
export interface Evals {
  model_version: string; tuning_seasons: string[]; test_seasons: string[]; baseline: string;
  tuning: BacktestReport; test: BacktestReport; generated_at: string;
  relay?: { baseline: string; tuning: RelayReport; test: RelayReport };
}

// ---- Athlete sheets (`copilot export`, pipeline/copilot/export/athletes.py) ----
export interface AthleteLine {
  id: string; name: string; nat: string; gender: 'W' | 'M';
  wc_rank: number; points: number; races: number; best: number | null;
  wins: number; podiums: number; top10: number;
  ski_rank: number | null; hit_prone: number; hit_standing: number;
}
export interface AthleteIndex { season: string; athletes: AthleteLine[] }

/** One quantity, and where the athlete stands in the season's field (same gender). */
export interface Measure { value: number; rank: number; of: number; median: number; best: number; worst: number }

export interface ShootingSide {
  estimate: Measure | null;
  season: { hits: number; shots: number } | null;
  by_shot: { shot: number; hits: number; n: number }[];
  bout_s: Measure | null; first_shot_s: Measure | null; cadence_s: Measure | null;
}

export interface AthleteRace {
  race_id: string; start: string; season: string; venue: string; label: string; positions: string;
  rank: number | null; irm: string | null; behind: number | null; shootings: string | null;
  ski_rank: number | null; hits: (string | null)[] | null; debrief?: boolean;
}

/** Relay shooting: 5 rounds, up to 3 spares, then a penalty loop per target left standing. */
export interface RelaySide {
  bouts: number; hits: number; shots: number; clean: number; spares: number; with_loop: number; loops: number;
}
export interface AthleteRelayLeg {
  race_id: string; start: string; season: string; venue: string; label: string; leg: number;
  nat: string; team_rank: number | null; bouts: { position: string; loops: number; spares: number }[];
}
export interface AthleteRelay {
  legs: number; season_legs: number; prone?: RelaySide; standing?: RelaySide; recent?: AthleteRelayLeg[];
}

export interface AthleteSheet extends Omit<AthleteLine, 'ski_rank' | 'hit_prone' | 'hit_standing'> {
  season: string; field: number; known_races: number;
  ski: Measure | null; range: Measure | null;
  shooting: { prone: ShootingSide; standing: ShootingSide };
  recent: AthleteRace[];
  relay?: AthleteRelay | null;
}

// ---- Similar athletes (research/race_lm/evaluate.py, frozen: not part of the data cron) ----
export interface SimilarAthlete {
  id: string; name: string; nat: string; gender: 'W' | 'M'; races: number;
  ranks: number[];                          // ski, first shot, tempo, prone, standing; 1 = best
  x: number; y: number;
  near: { id: string; votes: number }[];    // votes: how many of the 3 networks agree
}
export interface Similar { season: string; athletes: SimilarAthlete[] }

// ---- Coach agent (`copilot debrief`): one short text per athlete of a finished race ----
export interface DebriefItem {
  ibu_id: string; name: string; nat: string; rank: number; angle: string;
  title: string; text: string; verified: boolean; model: string; fallback: boolean; attempts: number;
}
export interface RaceDebriefs { race_id: string; label: string; venue: string; start: string; items: DebriefItem[] }

// ---- Race replay (`copilot replay`): win probability during a finished race ----
export interface ReplayAthlete {
  id: string; name: string; nat: string; rank: number | null; start: number; finish: number | null;
  bouts: { arrive: number | null; leave: number | null; misses: number | null }[];
}
export interface Replay {
  race_id: string; discipline: string; category: string; positions: string; start: string;
  model_version: string; n_sims: number; athletes: ReplayAthlete[];
  frames: { t: number; p: number[] }[];   // t: seconds from the race start; p: same order as athletes
}
export interface LiveEval {
  seasons: string[]; rho: number; n_races: number; brier_live: number; brier_frozen: number;
  stages: { progress: number; races: number; brier_live: number; brier_frozen: number }[];
  calibration: { from: number; to: number; n: number; predicted: number; observed: number }[];
}
