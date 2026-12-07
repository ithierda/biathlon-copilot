import { Link } from 'react-router-dom';
import { Calendar, useJson } from '../lib/data';
import { clock, dayKey, displayName, isTeam, season, shortDay, stageDates, stopsOf, teamName, venue, NAT_FR } from '../lib/format';
import { Trace, TraceLegend } from '../components/Trace';
import { Go, Head, PageHead, Who } from '../components/ui';

export function CalendarPage() {
  const { data, error } = useJson<Calendar>('calendar.json');
  if (error) return <p className="empty">Données indisponibles ({error}).</p>;
  if (!data) return <div className="skeleton" />;
  const today = dayKey(new Date().toISOString());

  return (
    <div className="stack">
      <PageHead crumbs={[{ to: '/', label: 'Saison' }, { label: 'Calendrier' }]}
        title={`Calendrier ${season(data.season)}`} note="Horaires à l'heure de Paris" />
      <TraceLegend />
      <div>
        {data.stages.map(s => {
          const state = s.end < today ? 'terminée' : s.start <= today ? 'cette semaine' : '';
          return (
            <section key={s.id} id={s.id} className="stage">
              <Head level={3}
                title={<>{venue(s.name)}{s.championship && <span className="tag">Championnats du monde</span>}{state === 'cette semaine' && <span className="tag">Cette semaine</span>}</>}
                aside={[NAT_FR[s.nat] ?? s.nat, s.altitude ? `${s.altitude.toLocaleString('fr-FR')} m` : null, stageDates(s.start, s.end), state === 'terminée' ? 'terminée' : null].filter(Boolean).join(', ')} />
              <div className="table-wrap">
                <table className="t">
                  <tbody>
                    {s.races.map(r => {
                      const team = isTeam(r.discipline);
                      const win = r.podium?.[0];
                      return (
                        <tr key={r.id}>
                          <td className="day" style={{ width: 90 }}>{shortDay(r.start)}</td>
                          <td className="mono" style={{ width: 70 }}>{clock(r.start)}</td>
                          <td style={{ width: 280 }}>
                            {r.final ? <Link to={`/course/${r.id}`} className="race">{r.label}</Link>
                              : r.forecast ? <Link to={`/pronostics/${r.id}`} className="race">{r.label}</Link>
                                : <span className="race">{r.label}</span>}
                          </td>
                          <td style={{ width: 150 }}><Trace stops={stopsOf(r.discipline)} width={120} height={26} /></td>
                          <td>{win && <><Who name={team ? teamName(win.name, win.nat) : displayName(win.name)} nat={team ? undefined : win.nat} /><span className="gap">vainqueur</span></>}</td>
                          <td className="num">
                            {r.final ? <Go to={`/course/${r.id}`}>Résultat</Go> : r.forecast ? <Go to={`/pronostics/${r.id}`}>Pronostic</Go> : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
