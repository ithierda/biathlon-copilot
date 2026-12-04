import { Link } from 'react-router-dom';
import { Calendar, useJson } from '../lib/data';
import { dayParis, displayName, flag, hourParis, stageDates } from '../lib/format';

export function CalendarPage() {
  const { data, error } = useJson<Calendar>('calendar.json');
  if (error) return <p className="empty">Données indisponibles ({error}).</p>;
  if (!data) return <div className="skeleton" />;
  const season = `20${data.season.slice(0, 2)}-${data.season.slice(2)}`;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div>
      <h1 className="page__title">Saison {season}</h1>
      <p className="page__lede">Toutes les étapes de Coupe du monde et les championnats. Horaires à l'heure de Paris.</p>
      <div className="stages">
        {data.stages.map(s => {
          const state = s.end < today ? 'past' : s.start <= today ? 'current' : 'future';
          return (
            <details key={s.id} className={`stage stage--${state}`} open={state === 'current'}>
              <summary className="stage__head">
                <span className="stage__dates">{stageDates(s.start, s.end)}</span>
                <span className="stage__name">{flag(s.nat)} {s.name}</span>
                {s.championship && <span className="chip chip--gold">Championnats</span>}
                {state === 'current' && <span className="chip chip--live">Cette semaine</span>}
                {s.altitude ? <span className="stage__alt">{s.altitude} m</span> : null}
              </summary>
              <ul className="stage__races">
                {s.races.map(r => (
                  <li key={r.id} className="race-line">
                    <span className="race-line__when">
                      {dayParis(r.start, { weekday: 'short', month: undefined })} · {hourParis(r.start)}
                    </span>
                    {r.final
                      ? <Link to={`/course/${r.id}`} className="race-line__label">{r.label}</Link>
                      : r.forecast
                        ? <Link to={`/pronostics/${r.id}`} className="race-line__label">{r.label} <span className="chip chip--accent">Pronostic</span></Link>
                        : <span className="race-line__label">{r.label}</span>}
                    {r.podium?.[0] && (
                      <span className="race-line__winner">
                        {flag(r.podium[0].nat)} {displayName(r.podium[0].name, r.discipline === 'RL' || r.discipline === 'SR')}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          );
        })}
      </div>
    </div>
  );
}
