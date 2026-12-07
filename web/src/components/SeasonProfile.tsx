// The season as a stage profile: each stop of the World Cup at its real altitude.
import { Link } from 'react-router-dom';
import { Stage } from '../lib/data';
import { venue } from '../lib/format';

const MONTH = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

function dates(start: string, end: string) {
  const [, m1, d1] = start.split('-').map(Number), [, m2, d2] = end.split('-').map(Number);
  return m1 === m2 ? `${d1}–${d2} ${MONTH[m2 - 1]}` : `${d1} ${MONTH[m1 - 1]}–${d2} ${MONTH[m2 - 1]}`;
}

const metres = (m: number) => `${m.toLocaleString('fr-FR')} m`;

export function SeasonProfile({ stages, current, today }: { stages: Stage[]; current: number; today: string }) {
  const W = 1200, H = 250, base = 168;
  const step = (W - 112) / Math.max(1, stages.length - 1);
  const top = Math.max(1700, ...stages.map(s => s.altitude ?? 0));
  const y = (alt: number) => base - (alt / top) * 128;
  const pts = stages.map((s, i) => [56 + i * step, y(s.altitude ?? 0)] as const);
  const line = (ps: readonly (readonly [number, number])[]) => ps.map(([x, yy], i) => `${i ? 'L' : 'M'}${x} ${yy}`).join(' ');
  const area = `M${pts[0][0]} ${base} ${pts.map(([x, yy]) => `L${x} ${yy}`).join(' ')} L${pts[pts.length - 1][0]} ${base} Z`;
  const here = stages[current];
  const hereLabel = !here ? '' : here.start <= today && today <= here.end ? 'Cette semaine' : 'Prochaine étape';

  return (
    <div className="profile">
      <svg viewBox={`0 0 ${W} ${H}`} role="img"
        aria-label={`Les ${stages.length} étapes de la saison et leur altitude`}>
        {[500, 1000, 1500].map(a => (
          <g key={a}>
            <line x1="0" y1={y(a)} x2={W} y2={y(a)} className="profile__grid" />
            <text x="0" y={y(a) - 5} className="profile__scale">{a} m</text>
          </g>
        ))}
        <path d={area} className="profile__area" />
        <line x1="0" y1={base} x2={W} y2={base} className="profile__base" />
        <path d={line(pts.slice(Math.max(0, current)))} className="profile__future" />
        {current >= 0 && <path d={line(pts.slice(0, current + 1))} className="profile__past" />}
        {stages.map((s, i) => {
          const [x, yy] = pts[i];
          const state = i < current ? 'past' : i === current ? 'now' : 'future';
          const note = s.championship ? 'Mondiaux' : state === 'past' ? 'Terminée' : '';
          return (
            <Link key={s.id} to={`/calendrier#${s.id}`} className={`profile__stage profile__stage--${state}`}>
              <line x1={x} y1={yy} x2={x} y2={base} className="profile__drop" />
              {state === 'now'
                ? <rect x={x - 7} y={yy - 7} width="14" height="14" transform={`rotate(45 ${x} ${yy})`} className="profile__here" />
                : <circle cx={x} cy={yy} r="5" className="profile__dot" />}
              {state === 'now' && <text x={x} y={yy - 34} textAnchor="middle" className="profile__now">{hereLabel}</text>}
              {s.altitude != null && <text x={x} y={yy - 14} textAnchor="middle" className="profile__alt">{metres(s.altitude)}</text>}
              <text x={x} y={base + 22} textAnchor="middle" className="profile__name">{venue(s.name).replace(/^Le /, '')}</text>
              <text x={x} y={base + 40} textAnchor="middle" className="profile__dates">{dates(s.start, s.end)}</text>
              {note && <text x={x} y={base + 57} textAnchor="middle" className="profile__dates">{note}</text>}
            </Link>
          );
        })}
      </svg>
    </div>
  );
}
