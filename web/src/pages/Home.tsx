import { Link } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { allRaces, Calendar, Race, Stage, useJson } from '../lib/data';
import { behind, countdown, dayKey, dayParis, displayName, flag, hourParis } from '../lib/format';

type R = Race & { stage: Stage };

function useNow(ms = 30000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export function Home() {
  const { data, error } = useJson<Calendar>('calendar.json');
  const now = useNow();
  if (error) return <p className="empty">Données indisponibles ({error}).</p>;
  if (!data) return <div className="skeleton" />;

  const races = allRaces(data);
  const upcoming = races.filter(r => !r.final && new Date(r.start).getTime() > now - 3 * 3600e3);
  const next = upcoming[0];
  const done = races.filter(r => r.final).slice(-4).reverse();
  const weekEnd = now + 7 * 86400e3;
  const week = upcoming.filter(r => new Date(r.start).getTime() < weekEnd);
  const byDay = groupBy(week, r => dayKey(r.start));

  return (
    <div className="home">
      {next && <NextRace race={next} now={now} />}

      <section className="section">
        <h2 className="section__title">Programme des 7 prochains jours</h2>
        {byDay.length === 0 && <p className="empty">Pas de course cette semaine.</p>}
        {byDay.map(([day, rs]) => (
          <div key={day} className="day">
            <h3 className="day__title">{dayParis(rs[0].start)}</h3>
            <ul className="schedule">
              {rs.map(r => (
                <li key={r.id} className="schedule__row">
                  <time className="schedule__time">{hourParis(r.start)}</time>
                  <span className="schedule__label">{r.label}</span>
                  <span className="schedule__where">{r.stage.name}</span>
                  {r.forecast
                    ? <Link to={`/pronostics/${r.id}`} className="chip chip--accent">Voir le pronostic</Link>
                    : r.start_list ? <span className="chip">Départs publiés</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <section className="section">
        <div className="section__head">
          <h2 className="section__title">Derniers résultats</h2>
          <Link to="/calendrier" className="more">Toute la saison →</Link>
        </div>
        <div className="cards">
          {done.map(r => <ResultCard key={r.id} race={r} />)}
        </div>
      </section>
    </div>
  );
}

function NextRace({ race, now }: { race: R; now: number }) {
  const live = new Date(race.start).getTime() <= now;
  return (
    <section className="hero">
      <p className="hero__kicker">{live ? 'En ce moment' : 'Prochaine course'} · {race.stage.name}
        {race.stage.altitude ? ` · ${race.stage.altitude} m` : ''}</p>
      <h1 className="hero__title">{race.label}</h1>
      <p className="hero__when">
        <span className="hero__day">{dayParis(race.start)}</span>
        <span className="hero__hour">{hourParis(race.start)}</span>
        <span className="hero__countdown">{countdown(race.start, now)}</span>
      </p>
      {race.forecast && <Link to={`/pronostics/${race.id}`} className="hero__cta">Voir le pronostic →</Link>}
      <div className="hero__targets" aria-hidden="true">
        {[0, 1, 2, 3, 4].map(i => <span key={i} className="hero__target" style={{ animationDelay: `${i * 0.18}s` }} />)}
      </div>
    </section>
  );
}

function ResultCard({ race }: { race: R }) {
  const team = race.discipline === 'RL' || race.discipline === 'SR';
  return (
    <Link to={`/course/${race.id}`} className="card">
      <p className="card__meta">{race.stage.name} · {dayParis(race.start, { weekday: 'short', month: 'short' })}</p>
      <h3 className="card__title">{race.label}</h3>
      <ol className="podium">
        {race.podium?.map((p, i) => (
          <li key={i} className={`podium__row podium__row--${i + 1}`}>
            <span className="podium__rank">{i + 1}</span>
            <span className="podium__flag">{flag(p.nat)}</span>
            <span className="podium__name">{displayName(p.name, team)}</span>
            <span className="podium__gap">{behind(p.behind)}</span>
          </li>
        ))}
      </ol>
    </Link>
  );
}

function groupBy<T>(xs: T[], key: (x: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  xs.forEach(x => { const k = key(x); m.set(k, [...(m.get(k) ?? []), x]); });
  return [...m.entries()];
}
