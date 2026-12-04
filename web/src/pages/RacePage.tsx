import { Link, useParams } from 'react-router-dom';
import { RaceDetail, useJson } from '../lib/data';
import { behind, dayParis, displayName, flag, hourParis, raceTime } from '../lib/format';
import { Targets } from '../components/Targets';

export function RacePage() {
  const { id = '' } = useParams();
  const { data, error } = useJson<RaceDetail>(`races/${id}.json`);
  if (error) return <p className="empty">Course introuvable. <Link to="/calendrier">Retour au calendrier</Link></p>;
  if (!data) return <div className="skeleton" />;
  const team = data.discipline === 'RL' || data.discipline === 'SR';
  const pos = [...(data.positions ?? '')];
  const ranked = data.results.filter(r => r.rank != null);
  const clean = ranked.filter(r => r.misses === 0).length;

  return (
    <div>
      <Link to="/calendrier" className="back">← Calendrier</Link>
      <h1 className="page__title">{data.label}</h1>
      <p className="page__lede">{dayParis(data.start)} · {hourParis(data.start)}</p>
      {!team && <Link to={`/et-si/${data.id}`} className="hero__cta whatif-cta">Et si… ? Rejouer le tir →</Link>}
      {!team && (
        <p className="stat-line">
          <b>{clean}</b> sans-faute sur {ranked.length} classés · tir balle par balle :
          <span className="legend"><span className="target target--hit" /> touchée</span>
          <span className="legend"><span className="target target--miss" /> manquée</span>
        </p>
      )}
      <div className="table-wrap">
        <table className="results">
          <thead>
            <tr>
              <th className="num">#</th><th>{team ? 'Équipe' : 'Athlète'}</th>
              {!team && <th className="hide-sm">Tir</th>}
              <th className="num">Fautes</th><th className="num">Temps</th><th className="num">Écart</th>
            </tr>
          </thead>
          <tbody>
            {data.results.map(r => (
              <tr key={r.id + r.bib} className={r.rank && r.rank <= 3 ? `top top--${r.rank}` : ''}>
                <td className="num">{r.rank ?? <span className="irm">{r.irm}</span>}</td>
                <td>
                  <span className="who">
                    <span className="who__flag">{flag(r.nat)}</span>
                    <span className="who__name">{displayName(r.name, r.team)}</span>
                    <span className="who__nat">{r.nat}</span>
                  </span>
                  {!team && r.hits && (
                    <span className="show-sm">
                      {r.hits.map((h, i) => <Targets key={i} hits={h} position={pos[i]} compact />)}
                    </span>
                  )}
                </td>
                {!team && (
                  <td className="hide-sm">
                    <span className="bouts">
                      {(r.hits ?? []).map((h, i) => <Targets key={i} hits={h} position={pos[i]} />)}
                    </span>
                  </td>
                )}
                <td className="num">{r.shootings ?? ''}</td>
                <td className="num mono">{raceTime(r.time)}</td>
                <td className="num mono muted">{behind(r.behind)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
