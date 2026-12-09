import { Link } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { allRaces, Calendar, ForecastIndex, Race, Stage, useJson } from '../lib/data';
import {
  behind, clock, countdown, dayKey, dayParis, displayName, distanceKm, hourParis, isTeam, pct,
  season, shortDay, stageDates, stopsOf, teamName, venue,
} from '../lib/format';
import { SeasonProfile } from '../components/SeasonProfile';
import { Trace, TraceLegend } from '../components/Trace';
import { Bar, Go, Head, Who } from '../components/ui';
import { stadium3d } from '../lib/venues';

type R = Race & { stage: Stage };
type Fav = ForecastIndex['races'][number];

function useNow(ms = 30000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

const FILTERS = [
  { key: 'all', label: 'Tout', keep: (_: Race) => true },
  { key: 'SW', label: 'Femmes', keep: (r: Race) => r.category === 'SW' && !isTeam(r.discipline) },
  { key: 'SM', label: 'Hommes', keep: (r: Race) => r.category === 'SM' && !isTeam(r.discipline) },
  { key: 'RL', label: 'Relais', keep: (r: Race) => isTeam(r.discipline) },
];

export function Home() {
  const { data, error } = useJson<Calendar>('calendar.json');
  const idx = useJson<ForecastIndex>('predictions/index.json');
  const now = useNow();
  const [filter, setFilter] = useState('all');
  if (error) return <p className="empty">Données indisponibles ({error}).</p>;
  if (!data) return <div className="skeleton" />;

  const today = dayKey(new Date(now).toISOString());
  const races = allRaces(data);
  const next = races.find(r => !r.final && new Date(r.start).getTime() > now - 3 * 3600e3);
  // The stage to show: the one of the next race, or the last one once the season is over.
  const current = next ? data.stages.findIndex(s => s.id === next.stage.id) : data.stages.length - 1;
  const stage = data.stages[current];
  const done = data.stages.filter(s => s.races.some(r => r.final));
  const last = [...done].reverse().find(s => s.id !== stage.id) ?? done[done.length - 1];
  const favs = new Map((idx.data?.races ?? []).map(r => [r.race_id, r]));
  const keep = FILTERS.find(f => f.key === filter)!.keep;
  const run = data.stages.filter(s => s.end < today).length;

  return (
    <div className="stack">
      <section>
        <Head title={`Saison ${season(data.season)}`}
          aside={<>{data.stages.length} étapes, {run} courue{run > 1 ? 's' : ''}{' · '}<Link to="/calendrier" className="go">Tout le calendrier<span aria-hidden="true">→</span></Link>
            {' · '}<Link to="/carte" className="go">La carte<span aria-hidden="true">→</span></Link></>} />
        <SeasonProfile stages={data.stages} current={current} today={today} />
      </section>

      <div className="split">
        {next && <NextRace race={next} fav={favs.get(next.id)} now={now} />}
        <section className="split__main">
          <Head title={`${stage.start <= today && today <= stage.end ? 'Le programme de la semaine' : 'Le programme'} : ${venue(stage.name)}`}
            aside={<>{stageDates(stage.start, stage.end)}, heure de Paris
              {stadium3d(stage.name) && <>{' · '}<Link to={stadium3d(stage.name)!} className="go">Le stade en 3D<span aria-hidden="true">→</span></Link></>}</>} />
          <div className="toolbar">
            <div className="filters" role="group" aria-label="Filtrer les courses">
              {FILTERS.map(f => (
                <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</button>
              ))}
            </div>
            <TraceLegend />
          </div>
          <Programme stage={stage} races={stage.races.filter(keep)} favs={favs} nextId={next?.id} />
        </section>
      </div>

      {last && <Results stage={last} />}
    </div>
  );
}

function NextRace({ race, fav, now }: { race: R; fav?: Fav; now: number }) {
  const live = new Date(race.start).getTime() <= now;
  const stops = stopsOf(race.discipline);
  const km = distanceKm(race.label);
  const top = fav?.favourites ?? [];
  return (
    <section className="split__side">
      <Head title={live ? 'En ce moment' : 'Prochain départ'}
        aside={`${dayParis(race.start, { month: 'short' })}, ${hourParis(race.start)}`} />
      <div>
        <p className="next__place">{venue(race.stage.name)}{race.stage.altitude ? `, ${race.stage.altitude} m` : ''}</p>
        <h1 className="next__title">{race.label}</h1>
      </div>
      <Trace stops={stops} width={400} height={124} km={km} big />
      <dl className="facts">
        {km != null && <div><dt>Distance</dt><dd>{String(km).replace('.', ',')} km</dd></div>}
        {stops && <div><dt>Boucles</dt><dd>{stops.length + 1}</dd></div>}
        {stops && <div><dt>Tirs</dt><dd>{stops.length}</dd></div>}
        <div><dt>Départ</dt><dd>{countdown(race.start, now)}</dd></div>
      </dl>
      {top.length > 0 && (
        <div>
          <p className="minihead"><b>Chances de victoire</b><span>10 000 courses simulées</span></p>
          <ol className="odds">
            {top.map((f, i) => (
              <li key={f.name}>
                <Who name={isTeam(race.discipline) ? teamName(f.name, f.nat) : displayName(f.name)} nat={f.nat} />
                <Bar p={f.p_win} scale={top[0].p_win} first={i === 0} />
                <b>{pct(f.p_win)}</b>
              </li>
            ))}
          </ol>
        </div>
      )}
      {race.forecast && <div><Go to={`/pronostics/${race.id}`} strong>Ouvrir le pronostic</Go></div>}
    </section>
  );
}

function Programme({ stage, races, favs, nextId }: { stage: Stage; races: Race[]; favs: Map<string, Fav>; nextId?: string }) {
  if (races.length === 0) return <p className="empty">Aucune course de ce type à {venue(stage.name)}.</p>;
  return (
    <div className="table-wrap">
      <table className="t t--roomy">
        <thead>
          <tr><th>Jour</th><th>Heure</th><th>Épreuve</th><th>Déroulé</th><th>Favori du modèle ou vainqueur</th><th /></tr>
        </thead>
        <tbody>
          {races.map(r => {
            const f = favs.get(r.id)?.favourites[0];
            const win = r.podium?.[0];
            return (
              <tr key={r.id} className={r.id === nextId ? 'is-next' : ''}>
                <td className="day">{shortDay(r.start)}</td>
                <td className="mono">{clock(r.start)}</td>
                <td>
                  {r.final ? <Link to={`/course/${r.id}`} className="race">{r.label}</Link>
                    : r.forecast ? <Link to={`/pronostics/${r.id}`} className="race">{r.label}</Link>
                      : <span className="race">{r.label}</span>}
                  {r.id === nextId && <span className="flag-next">Prochain départ</span>}
                </td>
                <td style={{ width: 136 }}><Trace stops={stopsOf(r.discipline)} width={120} height={26} /></td>
                <td>
                  {win ? (
                    <><Who name={isTeam(r.discipline) ? teamName(win.name, win.nat) : displayName(win.name)} nat={isTeam(r.discipline) ? undefined : win.nat} />
                      <p className="fav__line">vainqueur</p></>
                  ) : f ? (
                    <><Who name={isTeam(r.discipline) ? teamName(f.name, f.nat) : displayName(f.name)} />
                      <p className="fav__line">{f.nat}, victoire {pct(f.p_win)}</p></>
                  ) : <span className="muted">{isTeam(r.discipline) ? 'Relais : pas encore de pronostic' : 'Après la liste de départ'}</span>}
                </td>
                <td className="num">
                  {r.final ? <Go to={`/course/${r.id}`}>Résultat</Go> : r.forecast ? <Go to={`/pronostics/${r.id}`}>Pronostic</Go> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Results({ stage }: { stage: Stage }) {
  const races = stage.races.filter(r => r.final);
  return (
    <section>
      <Head title={`Dernière étape : ${venue(stage.name)}`}
        aside={`${stage.altitude ? `${stage.altitude.toLocaleString('fr-FR')} m, ` : ''}${stageDates(stage.start, stage.end)}`} />
      <div className="table-wrap">
        <table className="t">
          <thead><tr><th>Jour</th><th>Épreuve</th><th>1er</th><th>2e</th><th>3e</th><th /></tr></thead>
          <tbody>
            {races.map(r => {
              const team = isTeam(r.discipline);
              return (
                <tr key={r.id}>
                  <td className="day muted">{shortDay(r.start)}</td>
                  <td><Link to={`/course/${r.id}`} className="race">{r.label}</Link></td>
                  {[0, 1, 2].map(i => {
                    const p = r.podium?.[i];
                    return (
                      <td key={i}>{p && <>
                        <Who name={team ? teamName(p.name, p.nat) : displayName(p.name)} nat={team ? undefined : p.nat} strong={i === 0} />
                        {i > 0 && <span className="gap">{behind(p.behind)}</span>}
                      </>}</td>
                    );
                  })}
                  <td className="num">{!team && <Go to={`/et-si/${r.id}`}>Et si</Go>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
