// The site's signature: a race drawn as it unfolds. One arch per ski loop,
// a lying bar for a prone bout, an upright bar for a standing bout.
import { fr1 } from '../lib/format';

const WORD: Record<string, string> = { P: 'couché', S: 'debout' };

export function Trace({ stops, width, height, km = null, big = false }: {
  stops: string | null; width: number; height: number; km?: number | null; big?: boolean;
}) {
  if (!stops) return <span className="muted small" style={{ whiteSpace: 'nowrap' }}>relais par équipes</span>;
  const n = stops.length + 1;
  const pad = big ? 14 : 5, base = height - (big ? 34 : 5), top = big ? 10 : 3;
  const step = (width - 2 * pad) / n;
  const r = big ? 4 : 2.5;
  let d = `M${pad} ${base}`;
  for (let i = 0; i < n; i++) {
    const x0 = pad + i * step, x1 = x0 + step;
    d += ` C${x0 + step * 0.25} ${top}, ${x1 - step * 0.25} ${top}, ${x1} ${base}`;
  }
  const label = `${n} boucles, tirs : ${[...stops].map(s => WORD[s]).join(', ')}`;
  return (
    <svg className={`trace${big ? ' trace--big' : ''}`} role="img" aria-label={label}
      viewBox={`0 0 ${width} ${height}`} style={{ maxWidth: width }}>
      <line x1="0" y1={base} x2={width} y2={base} className="trace__ground" />
      <path d={d} className="trace__loop" />
      {big && km != null && Array.from({ length: n }, (_, i) => {
        const xm = pad + (i + 0.5) * step;
        return step < 110 ? null : (
          <g key={i}>
            <text x={xm} y={base - 30} textAnchor="middle" className="trace__label">Boucle {i + 1}</text>
            <text x={xm} y={base - 13} textAnchor="middle" className="trace__km">{fr1(km / n)} km</text>
          </g>
        );
      })}
      {[...stops].map((s, i) => {
        const x = pad + (i + 1) * step;
        const [w, h] = s === 'P' ? (big ? [22, 7] : [9, 3.5]) : (big ? [7, 22] : [3.5, 9]);
        return (
          <g key={i}>
            <rect x={x - w / 2} y={base - h} width={w} height={h} className="trace__stop" />
            {big && <text x={x} y={base + 18} textAnchor="middle" className="trace__label">
              {step < 110 ? WORD[s] : `Tir ${WORD[s]}`}</text>}
            {big && km != null && <text x={x} y={base + 33} textAnchor="middle" className="trace__km">
              km {fr1(km * (i + 1) / n)}</text>}
          </g>
        );
      })}
      {big && <text x={pad} y={base + 18} className="trace__label">Départ</text>}
      {big && <text x={width - pad} y={base + 18} textAnchor="end" className="trace__label">Arrivée</text>}
      {big && km != null && <text x={width - pad} y={base + 33} textAnchor="end" className="trace__km">km {fr1(km)}</text>}
      <circle cx={pad} cy={base} r={r} className="trace__start" />
      <rect x={width - pad - r} y={base - r} width={2 * r} height={2 * r} className="trace__finish" />
    </svg>
  );
}

export function TraceLegend() {
  return (
    <p className="legend">
      <span><svg viewBox="0 0 12 10" width="12" height="10" aria-hidden="true"><rect y="6" width="11" height="4" className="trace__stop" /></svg>Tir couché</span>
      <span><svg viewBox="0 0 6 12" width="6" height="12" aria-hidden="true"><rect x="1" width="4" height="11" className="trace__stop" /></svg>Tir debout</span>
      <span>Une arche = une boucle de ski</span>
    </p>
  );
}
