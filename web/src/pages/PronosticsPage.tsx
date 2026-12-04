import { Link } from 'react-router-dom';
import { Evals, ForecastIndex, useJson } from '../lib/data';
import { dayParis, displayName, flag, hourParis, pct, season } from '../lib/format';

export function PronosticsPage() {
  const idx = useJson<ForecastIndex>('predictions/index.json');
  const now = Date.now();
  if (idx.error) return <p className="empty">Pas encore de pronostic publié.</p>;
  if (!idx.data) return <div className="skeleton" />;
  const races = idx.data.races;
  const upcoming = races.filter(r => new Date(r.start).getTime() > now);
  const past = races.filter(r => new Date(r.start).getTime() <= now).reverse();

  return (
    <div>
      <h1 className="page__title">Pronostics</h1>
      <p className="page__lede">
        Chaque course est simulée 10 000 fois à partir de la vitesse à ski, du temps au pas de tir
        et de la réussite au tir, couché et debout, de chaque athlète. Les pronostics sont
        recalculés jusqu'au départ, puis figés.
      </p>

      <section className="section">
        <h2 className="section__title">À venir</h2>
        {upcoming.length === 0 && (
          <p className="empty">Aucune course dans les 10 prochains jours avec une liste de départ connue.</p>
        )}
        <div className="cards">
          {upcoming.map(r => (
            <Link key={r.race_id} to={`/pronostics/${r.race_id}`} className="card">
              <p className="card__meta">{dayParis(r.start, { weekday: 'short', month: 'short' })} · {hourParis(r.start)}</p>
              <h3 className="card__title">{r.label}</h3>
              <ol className="odds">
                {r.favourites.map(f => (
                  <li key={f.name} className="odds__row">
                    <span className="odds__flag">{flag(f.nat)}</span>
                    <span className="odds__name">{displayName(f.name)}</span>
                    <span className="odds__bar"><span style={{ width: `${f.p_win * 100}%` }} /></span>
                    <span className="odds__p">{pct(f.p_win)}</span>
                  </li>
                ))}
              </ol>
              {r.field_source === 'provisional' && <span className="chip">Liste de départ provisoire</span>}
            </Link>
          ))}
        </div>
      </section>

      <Scorecard />
      <NarratorBench />

      {past.length > 0 && (
        <section className="section">
          <h2 className="section__title">Pronostic contre résultat</h2>
          <ul className="schedule">
            {past.map(r => (
              <li key={r.race_id} className="schedule__row">
                <Link to={`/pronostics/${r.race_id}`} className="schedule__label">{r.label}</Link>
                <span className="schedule__where">{dayParis(r.start, { weekday: 'short', month: 'short' })}</span>
                <span className="schedule__where">favori·te : {displayName(r.favourites[0]?.name ?? '')} ({pct(r.favourites[0]?.p_win ?? 0)})</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const TARGET_FR = { win: 'Victoire', podium: 'Podium', top10: 'Top 10' } as const;

export function Scorecard() {
  const { data } = useJson<Evals>('evals/predictions.json');
  if (!data) return null;
  const t = data.test;
  return (
    <section className="section">
      <h2 className="section__title">Le modèle est-il bon ?</h2>
      <p className="page__lede">
        Rejoué course par course sur {t.n_races} courses des saisons {data.test_seasons.map(season).join(' et ')},
        sans jamais voir le futur, et comparé au plus simple des pronostics : le classement
        de la Coupe du monde des 12 derniers mois. Les réglages ont été choisis
        sur {data.tuning_seasons.map(season).join(', ')} uniquement.
      </p>
      <div className="score-grid">
        {(Object.keys(TARGET_FR) as (keyof typeof TARGET_FR)[]).map(k => {
          const g = t.targets[k].all;
          return (
            <div key={k} className="score">
              <p className="score__label">{TARGET_FR[k]}</p>
              <p className="score__gain">{g.brier_skill > 0 ? '−' : '+'}{Math.abs(Math.round(g.brier_skill * 100))} %</p>
              <p className="score__text">d'erreur (score de Brier) par rapport au classement CM
                · {g.model.brier.toFixed(4)} contre {g.baseline.brier.toFixed(4)}</p>
            </div>
          );
        })}
      </div>
      <Calibration bins={t.targets.podium.calibration.model} />
    </section>
  );
}

function Calibration({ bins }: { bins: { predicted: number; observed: number; n: number }[] }) {
  const W = 260, P = 28;
  const x = (v: number) => P + v * (W - 2 * P), y = (v: number) => W - P - v * (W - 2 * P);
  return (
    <figure className="calib">
      <svg viewBox={`0 0 ${W} ${W}`} role="img" aria-label="Calibration des probabilités de podium">
        <line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)} className="calib__diag" />
        <line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(0)} className="calib__axis" />
        <line x1={x(0)} y1={y(0)} x2={x(0)} y2={y(1)} className="calib__axis" />
        {[0, 0.5, 1].map(v => (
          <g key={v}>
            <text x={x(v)} y={W - 8} className="calib__tick" textAnchor="middle">{v * 100}</text>
            <text x={10} y={y(v) + 4} className="calib__tick" textAnchor="middle">{v * 100}</text>
          </g>
        ))}
        <polyline points={bins.map(b => `${x(b.predicted)},${y(b.observed)}`).join(' ')} className="calib__line" />
        {bins.map((b, i) => (
          <circle key={i} cx={x(b.predicted)} cy={y(b.observed)} r={3 + Math.min(6, Math.sqrt(b.n) / 6)} className="calib__dot">
            <title>{`annoncé ${pct(b.predicted)}, observé ${pct(b.observed)} (${b.n} cas)`}</title>
          </circle>
        ))}
      </svg>
      <figcaption>
        <b>Calibration du podium.</b> En abscisse la probabilité annoncée, en ordonnée la fréquence
        observée (en %). Sur la diagonale, « 30 % » veut dire 30 % : les points en restent proches.
      </figcaption>
    </figure>
  );
}

interface Engine {
  engine: string; cases: number; json_valid: number; verified_first_try: number;
  llm_text_published: number; invented_number: number; athlete_not_in_race: number;
  latency_ms_p50: number | null; tokens_per_s: number | null;
}

const ENGINE_FR: Record<string, string> = {
  'qwen3-4b': 'Qwen3 4B', 'gemma3-4b': 'Gemma 3 4B', 'qwen2.5-3b': 'Qwen2.5 3B',
  'qwen2.5-0.5b': 'Qwen2.5 0,5B',
};

const rate = (x: number) => `${Math.round(x * 100)} %`;

export function NarratorBench() {
  const { data } = useJson<{ cases: number; engines: Engine[] }>('evals/narrator.json');
  if (!data) return null;
  const rows = [...data.engines].sort((a, b) =>
    b.llm_text_published - a.llm_text_published || b.verified_first_try - a.verified_first_try);
  return (
    <section className="section">
      <h2 className="section__title">Qui écrit les textes ?</h2>
      <p className="page__lede">
        Un petit modèle de langue open source, qui tourne sans carte graphique dans GitHub Actions.
        Il ne calcule rien : il raconte une fiche de chiffres préparée par le modèle statistique,
        et un agent vérificateur rejette tout texte qui contient un nombre absent de la fiche ou
        un athlète absent de la course. Les candidats ont été comparés sur les mêmes {data.cases} courses passées.
      </p>
      <div className="table-wrap">
        <table className="results">
          <thead>
            <tr>
              <th>Modèle</th>
              <th className="num">Textes publiés</th>
              <th className="num hide-sm">Validés du 1er coup</th>
              <th className="num hide-sm">Chiffres inventés</th>
              <th className="num">Temps par texte</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e, i) => (
              <tr key={e.engine} className={i === 0 ? 'top top--1' : ''}>
                <td><b>{ENGINE_FR[e.engine] ?? e.engine}</b>{i === 0 && <span className="chip chip--accent" style={{ marginLeft: 8 }}>en service</span>}</td>
                <td className="num mono">{rate(e.llm_text_published)}</td>
                <td className="num mono hide-sm">{rate(e.verified_first_try)}</td>
                <td className="num mono hide-sm">{rate(e.invented_number)}</td>
                <td className="num mono muted">{e.latency_ms_p50 ? `${Math.round(e.latency_ms_p50 / 1000)} s` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="empty small">« Chiffres inventés » : part des réponses où le vérificateur a trouvé un nombre absent de la fiche. Ces textes ne sont jamais publiés : le modèle a une seconde chance, puis un texte de secours sans LLM prend le relais.</p>
    </section>
  );
}
