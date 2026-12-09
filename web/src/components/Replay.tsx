import { useEffect, useMemo, useRef, useState } from 'react';
import { Replay, ReplayAthlete, useJson } from '../lib/data';
import { clock, displayName, pct } from '../lib/format';
import { Bar, Head, Who } from './ui';

const HOME = 'FRA';
const REPLAY_S = 75;   // a whole race replays in about this many seconds

/** Last frame at or before `t` (frames are sorted by time). */
function at<T extends { t: number }>(frames: T[], t: number): number {
  let lo = 0, hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frames[mid].t <= t) lo = mid; else hi = mid - 1;
  }
  return lo;
}

const POS = { P: 'couché', S: 'debout' } as const;

/** Where an athlete is at `t`, in words. */
function where(a: ReplayAthlete, t: number, positions: string): string {
  if (a.finish != null && a.finish <= t) return a.rank ? `arrivé${a.id.charAt(5) === '2' ? 'e' : ''}, ${a.rank}${a.rank === 1 ? (a.id.charAt(5) === '2' ? 're' : 'er') : 'e'}` : 'arrivée';
  if (a.start > t) return 'pas encore parti';
  for (let b = a.bouts.length - 1; b >= 0; b--) {
    const x = a.bouts[b];
    const pos = POS[positions[b] as 'P' | 'S'] ?? '';
    if (x.leave != null && x.leave <= t) return `après le tir ${b + 1} (${pos}) : ${x.misses ?? '?'} faute${(x.misses ?? 0) > 1 ? 's' : ''}`;
    if (x.arrive != null && x.arrive <= t) return `au tir ${b + 1} (${pos})`;
  }
  return '1re boucle';
}

/** The latest shooting news before `t` among the athletes shown. */
function news(athletes: ReplayAthlete[], t: number, positions: string) {
  let best: { t: number; text: string } | null = null;
  for (const a of athletes) {
    a.bouts.forEach((x, b) => {
      if (x.leave != null && x.leave <= t && (!best || x.leave > best.t)) {
        const pos = POS[positions[b] as 'P' | 'S'] ?? '';
        const text = x.misses === 0 ? `${displayName(a.name)} : 5 sur 5 ${pos}` : `${displayName(a.name)} : ${x.misses} faute${(x.misses ?? 0) > 1 ? 's' : ''} ${pos}`;
        best = { t: x.leave, text };
      }
    });
  }
  return best as { t: number; text: string } | null;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function RaceReplay({ raceId }: { raceId: string }) {
  const { data } = useJson<Replay>(`replay/${raceId}.json`);
  const [t, setT] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const raf = useRef(0);
  const end = data ? data.frames[data.frames.length - 1].t : 0;
  const now = t ?? end;

  useEffect(() => {
    if (!playing || !data) return;
    let last = 0;
    const tick = (ms: number) => {
      if (last) setT(v => {
        const next = (v ?? 0) + ((ms - last) / 1000) * Math.max(20, end / REPLAY_S);
        if (next >= end) { setPlaying(false); return end; }
        return next;
      });
      last = ms;
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [playing, data, end]);

  const marked = useMemo(() => {
    if (!data) return new Set<number>();
    const fra = data.athletes.map((a, i) => [a, i] as const).filter(([a]) => a.nat === HOME && a.rank != null)
      .sort(([a], [b]) => (a.rank ?? 99) - (b.rank ?? 99))[0];
    return new Set(data.athletes.flatMap((a, i) => ((a.rank ?? 99) <= 3 || (fra && fra[1] === i) ? [i] : [])));
  }, [data]);
  if (!data || data.frames.length < 2) return null;

  const f = data.frames[at(data.frames, now)];
  // ties (often 0 % late in the race): the better final rank first
  const order = data.athletes.map((_, i) => i)
    .sort((a, b) => f.p[b] - f.p[a] || (data.athletes[a].rank ?? 999) - (data.athletes[b].rank ?? 999));
  const top = order.slice(0, 6);
  const W = 804, H = 230, L = 36, R = 12, T = 12, B = 26;
  const x = (s: number) => L + (s / end) * (W - L - R);
  const y = (p: number) => T + (1 - p) * (H - T - B);
  const path = (i: number) => data.frames.map((fr, k) => `${k ? 'L' : 'M'}${x(fr.t).toFixed(1)},${y(fr.p[i]).toFixed(1)}`).join('');
  const lines = data.athletes.map((_, i) => i).sort((a, b) => Number(marked.has(a)) - Number(marked.has(b)));
  const n = news(data.athletes, now, data.positions);
  const startClock = new Date(data.start).getTime();

  return (
    <section>
      <Head title="La course rejouée" aside="chances de victoire à chaque instant, avec ce qui était connu à cet instant" />
      <div className="replay">
        <div className="replay__main">
          <div className="replay__bar">
            <button type="button" className="chip is-on" onClick={() => {
              if (!playing && (t == null || t >= end)) setT(0);
              setPlaying(!playing);
            }}>{playing ? 'Pause' : t == null || t >= end ? 'Rejouer la course' : 'Reprendre'}</button>
            <input type="range" min={0} max={end} step={1} value={now} aria-label="Moment de la course"
              onChange={e => { setPlaying(false); setT(Number(e.target.value)); }} />
            <span className="mono replay__clock">{mmss(now)} · {clock(new Date(startClock + now * 1000).toISOString())}</span>
          </div>
          <svg viewBox={`0 0 ${W} ${H}`} className="replay__chart" role="img"
            aria-label="Chances de victoire des favoris au fil de la course">
            {[0, 0.25, 0.5, 0.75, 1].map(p => (
              <g key={p}>
                <line className="replay__grid" x1={L} x2={W - R} y1={y(p)} y2={y(p)} />
                <text className="replay__axis" x={L - 6} y={y(p) + 4} textAnchor="end">{p * 100}</text>
              </g>
            ))}
            <text className="replay__axis" x={L} y={H - 6}>départ</text>
            <text className="replay__axis" x={W - R} y={H - 6} textAnchor="end">{mmss(end)}</text>
            {lines.map(i => (
              <path key={i} d={path(i)}
                className={`replay__line${marked.has(i) ? ' is-marked' : ''}${data.athletes[i].rank === 1 ? ' is-first' : ''}${data.athletes[i].nat === HOME ? ' is-home' : ''}`} />
            ))}
            <line className="replay__now" x1={x(now)} x2={x(now)} y1={T - 4} y2={H - B} />
          </svg>
          <p className="note">
            Trait plein : le podium final et le meilleur Français ; en clair, les autres athlètes qui ont eu au moins 2 % de chances.
            À chaque passage au tir, le modèle reprend la simulation de la fin de course à partir du temps réel et des fautes déjà faites.
          </p>
        </div>
        <aside className="replay__side">
          <p className="minihead"><b>À {mmss(now)} de course</b></p>
          {n && <p className="replay__news">{n.text}</p>}
          <ol className="odds">
            {top.map((i, k) => {
              const a = data.athletes[i];
              return (
                <li key={a.id} style={{ alignItems: 'start' }}>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <Who name={displayName(a.name)} nat={a.nat} to={`/athletes/${a.id}`} />
                    <span className="replay__where">{where(a, now, data.positions)}</span>
                  </span>
                  <Bar p={f.p[i]} scale={Math.max(f.p[top[0]], 0.01)} first={k === 0} />
                  <b>{pct(f.p[i])}</b>
                </li>
              );
            })}
          </ol>
        </aside>
      </div>
    </section>
  );
}
