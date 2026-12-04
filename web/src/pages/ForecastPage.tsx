import { Link, useParams } from 'react-router-dom';
import { RaceDetail, RaceForecast, useJson } from '../lib/data';
import { dayParis, displayName, flag, hourParis, pct } from '../lib/format';

export function ForecastPage() {
  const { id = '' } = useParams();
  const { data, error } = useJson<RaceForecast>(`predictions/${id}.json`);
  const started = data ? new Date(data.start).getTime() <= Date.now() : false;
  const result = useJson<RaceDetail>(started ? `races/${id}.json` : 'calendar.json');
  if (error) return <p className="empty">Pas de pronostic pour cette course. <Link to="/pronostics">Retour</Link></p>;
  if (!data) return <div className="skeleton" />;

  const actual = new Map<string, number | string | null>();
  if (started && result.data && 'results' in result.data) {
    result.data.results.forEach(r => actual.set(r.id, r.rank ?? r.irm));
  }
  const pursuit = data.discipline === 'PU';
  const shown = data.athletes.slice(0, 30);

  return (
    <div>
      <Link to="/pronostics" className="back">← Pronostics</Link>
      <h1 className="page__title">{data.label}</h1>
      <p className="page__lede">
        {dayParis(data.start)} · {hourParis(data.start)} · {data.n_sims.toLocaleString('fr-FR')} simulations
        {data.field_source === 'provisional' && ' · liste de départ provisoire (celle de la dernière course)'}
        {started && ' · pronostic figé au départ'}
      </p>

      {data.explanation && (
        <section className="explain">
          <p className="explain__kicker">L'avis du copilote {data.explanation.verified && <span className="chip">chiffres vérifiés</span>}</p>
          <p className="explain__summary">{data.explanation.summary}</p>
          <ul className="explain__list">
            {data.explanation.favourites.map(f => {
              const a = data.athletes.find(x => x.ibu_id === f.ibu_id);
              return <li key={f.ibu_id}><span className="explain__flag">{a ? flag(a.nat) : ""}</span> {f.text}</li>;
            })}
          </ul>
          <p className="explain__foot">
            {data.explanation.fallback
              ? <>Le texte du modèle de langue a été refusé par l'agent vérificateur ({data.explanation.rejected_issues[0]}) : voici le texte de secours, écrit sans LLM à partir des mêmes chiffres.</>
              : <>Texte rédigé par {data.explanation.model.split('/')[0].replace('-GGUF', '')}, un petit modèle open source, à partir des seuls chiffres ci-dessous, puis contrôlé par l'agent vérificateur{data.explanation.attempts > 1 ? ' (accepté au 2e essai)' : ''}.</>}
          </p>
        </section>
      )}

      <div className="table-wrap">
        <table className="results forecast">
          <thead>
            <tr>
              <th>Athlète</th>
              {pursuit && <th className="num hide-sm">Départ</th>}
              <th className="num">Victoire</th>
              <th className="num">Podium</th>
              <th className="num hide-sm">Top 10</th>
              <th className="num hide-sm" title="Place probable (8 fois sur 10 entre ces deux places)">Place</th>
              <th className="num hide-sm" title="Fautes en moyenne">Fautes</th>
              <th className="num hide-sm" title="Réussite au tir sur les dernières saisons">Tir C / D</th>
              {started && <th className="num">Réel</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map(a => {
              const real = actual.get(a.ibu_id);
              return (
                <tr key={a.ibu_id}>
                  <td>
                    <span className="who">
                      <span className="who__flag">{flag(a.nat)}</span>
                      <span className="who__name">{displayName(a.name)}</span>
                      <span className="who__nat">{a.nat}</span>
                    </span>
                  </td>
                  {pursuit && <td className="num mono muted hide-sm">{a.start_gap_s ? `+${a.start_gap_s.toFixed(0)} s` : '—'}</td>}
                  <td className="num"><Prob p={a.p_win} strong /></td>
                  <td className="num"><Prob p={a.p_podium} /></td>
                  <td className="num mono hide-sm">{pct(a.p_top10)}</td>
                  <td className="num mono muted hide-sm">{a.rank_median.toFixed(0)}<small> ({a.rank_p10.toFixed(0)}–{a.rank_p90.toFixed(0)})</small></td>
                  <td className="num mono muted hide-sm">{a.misses_mean.toFixed(1)}</td>
                  <td className="num mono muted hide-sm">{Math.round(a.hit_prone * 100)} / {Math.round(a.hit_standing * 100)}</td>
                  {started && <td className={`num mono ${typeof real === 'number' && real <= 3 ? `real--${real}` : ''}`}>{real ?? ''}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {data.athletes.length > shown.length && (
        <p className="empty small">Et {data.athletes.length - shown.length} autres athlètes, sous 1 % de chances de podium pour la plupart.</p>
      )}
      <p className="empty small">
        Modèle {data.model_version}. Non modélisés : chutes, abandons, fartage, tactique du dernier tour.
        Calculé le {dayParis(data.generated_at, { weekday: undefined })} à {hourParis(data.generated_at)}.
      </p>
    </div>
  );
}

function Prob({ p, strong = false }: { p: number; strong?: boolean }) {
  return (
    <span className={`prob ${strong ? 'prob--strong' : ''}`}>
      <span className="prob__bar"><span style={{ width: `${Math.min(100, p * 100)}%` }} /></span>
      <span className="prob__v">{pct(p)}</span>
    </span>
  );
}
