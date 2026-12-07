import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { allRaces, AthleteForecast, Calendar, RaceDetail, RaceForecast, useJson } from '../lib/data';
import { clock, countdown, dayParis, displayName, distanceKm, fixNames, hourParis, pct, stopsOf, venue } from '../lib/format';
import { Trace, TraceLegend } from '../components/Trace';
import { Bar, Go, Head, PageHead, Who } from '../components/ui';

const FIRST = 15;

export function ForecastPage() {
  const { id = '' } = useParams();
  const { data, error } = useJson<RaceForecast>(`predictions/${id}.json`);
  const cal = useJson<Calendar>('calendar.json');
  const started = data ? new Date(data.start).getTime() <= Date.now() : false;
  const result = useJson<RaceDetail>(started ? `races/${id}.json` : 'calendar.json');
  const [all, setAll] = useState(false);
  if (error) return <p className="empty">Pas de pronostic pour cette course. <Link to="/pronostics">Retour</Link></p>;
  if (!data) return <div className="skeleton" />;

  const actual = new Map<string, number | string | null>();
  if (started && result.data && 'results' in result.data) {
    result.data.results.forEach(r => actual.set(r.id, r.rank ?? r.irm));
  }
  const pursuit = data.discipline === 'PU';
  const shown = all ? data.athletes : data.athletes.slice(0, FIRST);
  const scale = data.athletes[0]?.p_win ?? 1;
  const n = data.athletes.length;
  const stage = cal.data && allRaces(cal.data).find(r => r.id === id)?.stage;
  const ex = data.explanation;
  const model = ex ? ex.model.split('/')[0].replace('-GGUF', '') : '';

  return (
    <div className="stack">
      <PageHead
        crumbs={[{ to: '/pronostics', label: 'Pronostics' }, ...(stage ? [{ to: `/calendrier#${stage.id}`, label: venue(stage.name) }] : []), { label: data.label }]}
        kicker={stage ? `${venue(stage.name)}${stage.altitude ? `, ${stage.altitude} m` : ''}` : undefined}
        title={data.label}
        when={`${dayParis(data.start, { weekday: 'short', month: 'short' })}, ${clock(data.start)}`}
        note={[started ? 'pronostic figé au départ' : countdown(data.start),
          data.field_source === 'provisional' ? 'liste de départ provisoire' : null].filter(Boolean).join(', ')} />

      <section>
        <Head title="Le déroulé" aside="schéma des boucles, pas le relief réel" />
        <div style={{ padding: '18px 0 14px', maxWidth: 804 }}>
          <Trace stops={stopsOf(data.discipline)} width={804} height={160} km={distanceKm(data.label)} big />
        </div>
        <TraceLegend />
      </section>

      <section>
        <Head title="Pronostic"
          aside={`${data.n_sims.toLocaleString('fr-FR')} courses simulées, calculé le ${dayParis(data.generated_at, { weekday: undefined, month: 'short' })} à ${hourParis(data.generated_at)}`} />
        {ex && (
          <div className="explain">
            <div className="explain__text">
              <p className="lede">{fixNames(ex.summary)}</p>
              <ul className="explain__list">
                {ex.favourites.map(f => <li key={f.ibu_id}>{fixNames(f.text)}</li>)}
              </ul>
            </div>
            <p className="explain__side">
              {ex.fallback
                ? <>Le texte du modèle de langue a été refusé par le vérificateur ({ex.rejected_issues[0]}). Voici le texte de secours, écrit sans modèle de langue à partir des mêmes chiffres.</>
                : <>Texte rédigé par {model}, un petit modèle open source, à partir des seuls chiffres du tableau. Chaque nombre a été contrôlé par le vérificateur avant publication{ex.attempts > 1 ? ' (accepté au 2e essai)' : ''}.</>}
              <span style={{ display: 'block', marginTop: 8 }}><Go to="/pronostics">Comment c'est mesuré</Go></span>
            </p>
          </div>
        )}

        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th style={{ width: 36 }} /><th>Athlète</th>
                {pursuit && <th className="num">Départ</th>}
                <th className="num">Rang à ski</th><th className="num">Couché</th><th className="num">Debout</th>
                <th>Victoire</th><th className="num">Podium</th><th className="num">Top 10</th>
                <th>Rang probable (8 fois sur 10)</th>
                {started && <th className="num">Réel</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((a, i) => {
                const real = actual.get(a.ibu_id);
                return (
                  <tr key={a.ibu_id} className={i === 0 ? 'is-lead' : ''}>
                    <td className="rank">{i + 1}</td>
                    <td><Who name={displayName(a.name)} nat={a.nat} to={`/athletes/${a.ibu_id}`} /></td>
                    {pursuit && <td className="num mono muted">{a.start_gap_s ? `+${a.start_gap_s.toFixed(0)} s` : '0 s'}</td>}
                    <td className="num mono">{a.ski_rank_field}<span className="muted">e</span></td>
                    <td className="num mono">{Math.round(a.hit_prone * 100)} %</td>
                    <td className="num mono">{Math.round(a.hit_standing * 100)} %</td>
                    <td><span className="prob"><Bar p={a.p_win} scale={scale} first={i === 0} /><b>{pct(a.p_win)}</b></span></td>
                    <td className="num mono">{pct(a.p_podium)}</td>
                    <td className="num mono">{pct(a.p_top10)}</td>
                    <td><Interval a={a} n={n} /></td>
                    {started && <td className={`num real${typeof real === 'number' && real <= 3 ? ' real--podium' : ''}`}>{real ?? ''}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="toolbar">
          <p className="note" style={{ paddingTop: 0 }}>
            Trait épais : rang où l'athlète finit 8 fois sur 10. Repère rouge : rang médian. Échelle de 1 à {n}.
            Rang à ski : place attendue sur le seul temps de ski. Couché, debout : réussite au tir estimée.
          </p>
          {n > FIRST && (
            <button type="button" className="textbtn" onClick={() => setAll(!all)}>
              {all ? 'Réduire' : `Voir les ${n} athlètes`}
            </button>
          )}
        </div>
        <p className="note">
          Modèle {data.model_version}. Non modélisés : chutes, abandons, fartage, tactique du dernier tour.
        </p>
      </section>
    </div>
  );
}

function Interval({ a, n }: { a: AthleteForecast; n: number }) {
  const W = 190, x = (r: number) => ((Math.min(r, n) - 1) / Math.max(1, n - 1)) * W;
  const label = `Entre ${a.rank_p10.toFixed(0)}e et ${a.rank_p90.toFixed(0)}e, médiane ${a.rank_median.toFixed(0)}e`;
  return (
    <svg className="interval" viewBox={`0 0 ${W} 16`} role="img" aria-label={label}>
      <title>{label}</title>
      <line x1="0" y1="8" x2={W} y2="8" className="interval__axis" />
      <line x1={x(a.rank_p10)} y1="8" x2={x(a.rank_p90)} y2="8" className="interval__span" />
      <rect x={x(a.rank_median) - 2} y="1" width="4" height="14" className="interval__median" />
    </svg>
  );
}
