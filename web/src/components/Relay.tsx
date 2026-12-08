// A relay, read exchange by exchange: where each team stood when it handed over, and what each leg did.
import { Fragment, useMemo, useState } from 'react';
import { AthleteIndex, ResultRow, useJson } from '../lib/data';
import { behind, displayName, ord, raceTime, teamName } from '../lib/format';
import { Head, Who } from './ui';

const HOME = 'FRA';
const legsOf = (r: ResultRow) => r.legs ?? [];
const sum = (r: ResultRow, k: 'loops' | 'spares') =>
  legsOf(r).reduce((n, l) => n + l.bouts.reduce((m, b) => m + b[k], 0), 0);

/** Rank of every team at each exchange. Podium and France are drawn in ink, the rest as contour lines. */
export function RelayChart({ teams }: { teams: ResultRow[] }) {
  const [hot, setHot] = useState<string | null>(null);
  const n = Math.max(0, ...teams.map(t => legsOf(t).length));
  const rows = teams.length;
  if (!n || !rows) return null;
  const W = 804, L = 132, R = 172, top = 34, step = 17, H = top + rows * step + 8;
  const x = (i: number) => L + (i * (W - L - R)) / Math.max(1, n - 1);
  const y = (p: number) => top + (p - 0.5) * step;
  const marked = (t: ResultRow) => (t.rank != null && t.rank <= 3) || t.nat === HOME;
  // Contour lines first, marked teams on top, the hovered one last.
  const order = [...teams].sort((a, b) => Number(marked(a)) - Number(marked(b)) || Number(a.bib === hot) - Number(b.bib === hot));
  return (
    <div className="relay">
      <svg viewBox={`0 0 ${W} ${H}`} role="img"
        aria-label="Rang de chaque équipe à chaque passage de relais. Le détail est dans le tableau ci-dessous.">
        {Array.from({ length: n }, (_, i) => (
          <g key={i}>
            <line className="relay__grid" x1={x(i)} x2={x(i)} y1={top - 6} y2={H - 4} />
            <text className="relay__col" x={x(i)} y={16} textAnchor="middle">
              {i === n - 1 ? 'Arrivée' : `Après le ${ord(i + 1, false)} relais`}
            </text>
          </g>
        ))}
        {order.map(t => {
          const pts = legsOf(t).filter(l => l.position != null).map(l => [x(l.leg - 1), y(l.position!)] as const);
          if (!pts.length) return null;
          const first = legsOf(t).find(l => l.position != null)!;
          const done = t.rank != null && legsOf(t)[n - 1]?.position != null;
          const cls = `relay__team${marked(t) ? ' is-marked' : ''}${t.rank === 1 ? ' is-first' : ''}${hot === t.bib ? ' is-hot' : ''}`;
          return (
            <g key={t.bib} className={cls} onMouseEnter={() => setHot(t.bib)} onMouseLeave={() => setHot(null)}>
              <polyline className="relay__hit" points={pts.map(p => p.join(',')).join(' ')} />
              <polyline className="relay__line" points={pts.map(p => p.join(',')).join(' ')} />
              {pts.map((p, i) => <circle key={i} className="relay__dot" cx={p[0]} cy={p[1]} r={marked(t) || hot === t.bib ? 3 : 2} />)}
              <text className="relay__name" x={L - 12} y={y(first.position!) + 4} textAnchor="end">
                {t.nat} <tspan className="relay__pos">{first.position}</tspan>
              </text>
              {done && (
                <text className="relay__name" x={W - R + 12} y={y(t.rank!) + 4}>
                  <tspan className="relay__pos">{t.rank}</tspan> {teamName(t.name, t.nat)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const shoot = (bouts: { loops: number; spares: number }[]) => bouts.map(b => `${b.loops}+${b.spares}`).join(' ');

/** Teams, each unfolding into its legs. */
export function RelayTable({ teams }: { teams: ResultRow[] }) {
  const index = useJson<AthleteIndex>('athletes/index.json');
  const sheets = useMemo(() => new Set((index.data?.athletes ?? []).map(a => a.id)), [index.data]);
  const [open, setOpen] = useState<Set<string>>(
    () => new Set(teams.filter(t => (t.rank != null && t.rank <= 3) || t.nat === HOME).map(t => t.bib)));
  const all = open.size === teams.length;
  const toggle = (bib: string) => setOpen(s => { const n = new Set(s); n.has(bib) ? n.delete(bib) : n.add(bib); return n; });
  return (
    <section>
      <Head title="Classement" aside="tir : tours de pénalité + pioches, couché puis debout" />
      <div className="toolbar" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="textbtn" onClick={() => setOpen(all ? new Set() : new Set(teams.map(t => t.bib)))}>
          {all ? 'Replier toutes les équipes' : 'Déplier toutes les équipes'}
        </button>
      </div>
      <div className="table-wrap">
        <table className="t t--relay">
          <thead>
            <tr>
              <th style={{ width: 44 }}>Rang</th><th>Équipe, puis relayeurs</th>
              <th>Tir</th><th className="num">Temps</th><th className="num">Rang du relais</th>
              <th className="num">Rang à ski</th><th className="num">Au passage</th><th className="num">Écart</th>
            </tr>
          </thead>
          <tbody>
            {teams.map(t => {
              const shown = open.has(t.bib);
              return (
                <Fragment key={t.bib}>
                  <tr className={`relay-team${t.rank === 1 ? ' is-lead' : ''}`}>
                    <td className="rank">{t.rank ?? <span className="irm">{t.irm ?? '–'}</span>}</td>
                    <td>
                      <button type="button" className="fold" aria-expanded={shown} onClick={() => toggle(t.bib)}>
                        <span className="fold__mark" aria-hidden="true">{shown ? '−' : '+'}</span>
                        <span className="who">{teamName(t.name, t.nat)}<span className="who__nat">{t.nat}</span></span>
                      </button>
                    </td>
                    <td className="mono">{t.shootings ?? ''}</td>
                    <td className="num mono">{t.time != null ? raceTime(t.time) : <span className="muted">doublée</span>}</td>
                    <td /><td /><td />
                    <td className="num mono muted">{behind(t.behind)}</td>
                  </tr>
                  {shown && legsOf(t).map(l => (
                    <tr key={l.leg} className="relay-leg">
                      <td className="rank">{l.leg}</td>
                      <td><Who name={displayName(l.name)} to={sheets.has(l.id) ? `/athletes/${l.id}` : undefined} /></td>
                      <td className="mono">{shoot(l.bouts)}</td>
                      <td className="num mono">{l.time != null ? raceTime(l.time) : ''}</td>
                      <td className="num mono">{l.time_rank != null ? ord(l.time_rank, false) : ''}</td>
                      <td className="num mono">{l.ski_rank != null ? ord(l.ski_rank, false) : ''}</td>
                      <td className="num mono">{l.position != null ? ord(l.position, true) : ''}</td>
                      <td className="num mono muted">{l.position === 1 ? 'en tête' : behind(l.behind)}</td>
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="note">
        « Rang du relais » compare le temps de ce relayeur à ceux des autres équipes sur le même relais ; « Au passage » est la place
        de l'équipe quand il ou elle passe le relais. Une équipe doublée est arrêtée : elle n'a plus de temps ensuite.
      </p>
    </section>
  );
}

/** A few counts that tell how the relay was shot. */
export function relayFacts(teams: ResultRow[]) {
  const ranked = teams.filter(t => t.rank != null && t.time != null);
  return {
    ranked: ranked.length,
    lapped: teams.length - ranked.length,
    noLoop: ranked.filter(t => sum(t, 'loops') === 0).length,
    spares: ranked.length ? ranked.reduce((n, t) => n + sum(t, 'spares'), 0) / ranked.length : 0,
  };
}
