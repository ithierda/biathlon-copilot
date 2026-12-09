import { Link } from 'react-router-dom';
import { Evals, ForecastIndex, Group, LiveEval, useJson } from '../lib/data';
import { clock, displayName, pct, season, shortDay, teamName } from '../lib/format';
import { Bar, Go, Head, PageHead, Who } from '../components/ui';

export function PronosticsPage() {
  const idx = useJson<ForecastIndex>('predictions/index.json');
  const now = Date.now();
  if (idx.error) return <p className="empty">Pas encore de pronostic publié.</p>;
  if (!idx.data) return <div className="skeleton" />;
  const races = idx.data.races;
  const upcoming = races.filter(r => new Date(r.start).getTime() > now);
  const past = races.filter(r => new Date(r.start).getTime() <= now).reverse();

  return (
    <div className="stack">
      <PageHead title="Pronostics" />
      <p className="lede">
        Chaque course est simulée 10 000 fois à partir de la vitesse à ski, du temps au pas de tir
        et de la réussite au tir, couché et debout, de chaque athlète. Les pronostics sont
        recalculés jusqu'au départ, puis figés.
      </p>

      <section>
        <Head title="À venir" aside="chances de victoire des trois favoris" />
        {upcoming.length === 0 && (
          <p className="empty">Aucune course dans les 10 prochains jours avec une liste de départ connue.</p>
        )}
        {upcoming.length > 0 && (
          <div className="table-wrap">
            <table className="t t--roomy">
              <tbody>
                {upcoming.map(r => (
                  <tr key={r.race_id}>
                    <td className="day" style={{ width: 90 }}>{shortDay(r.start)}</td>
                    <td className="mono" style={{ width: 70 }}>{clock(r.start)}</td>
                    <td>
                      <Link to={`/pronostics/${r.race_id}`} className="race">{r.label}</Link>
                      {r.field_source === 'provisional' && <p className="fav__line">{r.kind === 'relay' ? 'compositions provisoires' : 'liste de départ provisoire'}</p>}
                    </td>
                    {r.favourites.slice(0, 3).map((f, i) => (
                      <td key={f.name}>
                        <Who name={r.kind === 'relay' ? teamName(f.name, f.nat) : displayName(f.name)} nat={f.nat} />
                        <span className="prob" style={{ marginTop: 4 }}><Bar p={f.p_win} scale={r.favourites[0].p_win} first={i === 0} /><b>{pct(f.p_win)}</b></span>
                      </td>
                    ))}
                    <td className="num"><Go to={`/pronostics/${r.race_id}`}>Ouvrir</Go></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Scorecard />
      <LiveScorecard />
      <NarratorBench />
      <NarratorBench file="evals/debrief.json" title="Qui écrit les débriefs ?" what="débriefs d'athlètes" />

      {past.length > 0 && (
        <section>
          <Head title="Pronostic contre résultat" aside="pronostics figés au départ" />
          <div className="table-wrap">
            <table className="t">
              <thead><tr><th>Jour</th><th>Épreuve</th><th>Favori du modèle</th><th className="num">Victoire annoncée</th><th /></tr></thead>
              <tbody>
                {past.map(r => (
                  <tr key={r.race_id}>
                    <td className="day muted">{shortDay(r.start)}</td>
                    <td><Link to={`/pronostics/${r.race_id}`} className="race">{r.label}</Link></td>
                    <td>{r.favourites[0] && <Who name={r.kind === 'relay' ? teamName(r.favourites[0].name, r.favourites[0].nat) : displayName(r.favourites[0].name)} nat={r.favourites[0].nat} />}</td>
                    <td className="num mono">{pct(r.favourites[0]?.p_win ?? 0)}</td>
                    <td className="num"><Go to={`/pronostics/${r.race_id}`}>Comparer</Go></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

const TARGET_FR = { win: 'Victoire', podium: 'Podium', top10: 'Top 10' } as const;
const RELAY_FR = { win: 'Victoire', podium: 'Podium', top6: 'Top 6' } as const;

export function Scorecard() {
  const { data } = useJson<Evals>('evals/predictions.json');
  if (!data) return null;
  const t = data.test;
  return (
    <section>
      <Head title="Le modèle est-il bon ?" aside={`${t.n_races} courses rejouées, ${t.n_rows.toLocaleString('fr-FR')} pronostics individuels`} />
      <p className="lede" style={{ padding: '16px 0 6px' }}>
        Rejoué course par course sur les saisons {data.test_seasons.map(season).join(' et ')},
        sans jamais voir le futur, et comparé au plus simple des pronostics : le classement
        de la Coupe du monde des 12 derniers mois. Les réglages ont été choisis
        sur {data.tuning_seasons.map(season).join(', ')} uniquement.
      </p>
      <ScoreTable rows={(Object.keys(TARGET_FR) as (keyof typeof TARGET_FR)[])
        .map(k => [TARGET_FR[k], t.targets[k].all])} baseline="Erreur du classement CM" />
      <p className="note">Erreur : score de Brier, de 0 (parfait) à 1. Plus bas, c'est mieux.</p>
      <Calibration bins={t.targets.podium.calibration.model} />
      {data.relay && (
        <>
          <p className="lede" style={{ padding: '22px 0 6px' }}>
            Même exercice pour les relais, avec les compositions réellement alignées
            : {data.relay.test.n_races} relais rejoués, comparés aux résultats de chaque nation
            en relais sur les 12 derniers mois. C'est peu de courses : l'écart est
            encourageant, pas encore établi.
          </p>
          <ScoreTable rows={(Object.keys(RELAY_FR) as (keyof typeof RELAY_FR)[])
            .map(k => [RELAY_FR[k], data.relay!.test.targets[k].all])}
            baseline="Erreur des résultats récents" />
        </>
      )}
    </section>
  );
}

function ScoreTable({ rows, baseline }: { rows: [string, Group][]; baseline: string }) {
  return (
    <div className="table-wrap">
      <table className="t t--narrow" style={{ maxWidth: 760 }}>
        <thead>
          <tr><th>Question posée</th><th className="num">Erreur du modèle</th><th className="num">{baseline}</th><th className="num">Écart</th></tr>
        </thead>
        <tbody>
          {rows.map(([label, g]) => (
            <tr key={label}>
              <td><b>{label}</b></td>
              <td className="num mono">{g.model.brier.toFixed(4).replace('.', ',')}</td>
              <td className="num mono muted">{g.baseline.brier.toFixed(4).replace('.', ',')}</td>
              <td className="num gain">{g.brier_skill > 0 ? '−' : '+'}{Math.abs(Math.round(g.brier_skill * 100))} %</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Calibration({ bins }: { bins: { predicted: number; observed: number; n: number }[] }) {
  const W = 280, P = 34;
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
            <text x={26} y={y(v) + 4} className="calib__tick" textAnchor="end">{v * 100}</text>
          </g>
        ))}
        <polyline points={bins.map(b => `${x(b.predicted)},${y(b.observed)}`).join(' ')} className="calib__line" />
        {bins.map((b, i) => (
          <circle key={i} cx={x(b.predicted)} cy={y(b.observed)} r={3 + Math.min(5, Math.sqrt(b.n) / 8)} className="calib__dot">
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

export function NarratorBench({ file = 'evals/narrator.json', title = 'Qui écrit les textes ?', what = 'courses passées' }: { file?: string; title?: string; what?: string }) {
  const { data } = useJson<{ cases: number; engines: Engine[] }>(file);
  if (!data || data.engines.length === 0) return null;
  const rows = [...data.engines].sort((a, b) =>
    b.llm_text_published - a.llm_text_published || b.verified_first_try - a.verified_first_try);
  return (
    <section>
      <Head title={title} aside={`${data.cases} ${what}, mêmes cas pour tous`} />
      <p className="lede" style={{ padding: '16px 0 6px' }}>
        Un petit modèle de langue open source, qui tourne sans carte graphique dans GitHub Actions.
        Il ne calcule rien : il raconte une fiche de chiffres préparée par le modèle statistique,
        et un vérificateur rejette tout texte qui contient un nombre absent de la fiche ou
        un athlète absent de la course.
      </p>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Modèle</th>
              <th className="num">Textes publiés</th>
              <th className="num">Validés du 1er coup</th>
              <th className="num">Chiffres inventés</th>
              <th className="num">Temps par texte</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e, i) => (
              <tr key={e.engine} className={i === 0 ? 'is-lead' : ''}>
                <td><span className="who">{ENGINE_FR[e.engine] ?? e.engine}</span>{i === 0 && <span className="tag">en service</span>}</td>
                <td className="num mono">{rate(e.llm_text_published)}</td>
                <td className="num mono">{rate(e.verified_first_try)}</td>
                <td className="num mono">{rate(e.invented_number)}</td>
                <td className="num mono muted">{e.latency_ms_p50 ? `${Math.round(e.latency_ms_p50 / 1000)} s` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note">« Chiffres inventés » : part des réponses où le vérificateur a trouvé un nombre absent de la fiche. Ces textes ne sont jamais publiés : le modèle a une seconde chance, puis un texte de secours sans LLM prend le relais.</p>
    </section>
  );
}

const signedPct = (x: number) => {
  const v = Math.round(x * 100);
  return v === 0 ? '=' : `${v < 0 ? '−' : '+'}${Math.abs(v)} %`;
};

/** How good the win probability is during the race (`copilot replay --eval`). */
function LiveScorecard() {
  const { data } = useJson<LiveEval>('evals/live.json');
  if (!data) return null;
  const shown = data.stages.filter(s => [0, 0.2, 0.4, 0.6, 0.8].includes(s.progress));
  const n2 = (x: number) => x.toFixed(2).replace('.', ',');
  return (
    <section>
      <Head title="Et pendant la course ?" aside={`${data.n_races} courses rejouées, saisons ${data.seasons.map(season).join(' et ')}`} />
      <p className="lede" style={{ padding: '16px 0 6px' }}>
        Sur chaque page de course, le modèle rejoue la course et recalcule les chances de victoire à chaque passage
        au tir, avec ce qui était connu à cet instant. Plus la course avance, plus il doit voir juste : l'erreur
        ci-dessous est comparée à celle du pronostic d'avant-course, gardé tel quel.
      </p>
      <div className="table-wrap">
        <table className="t t--narrow" style={{ maxWidth: 760 }}>
          <thead>
            <tr><th>Moment de la course</th><th className="num">Erreur en direct</th><th className="num">Erreur sans suivi</th><th className="num">Écart</th></tr>
          </thead>
          <tbody>
            {shown.map(s => (
              <tr key={s.progress}>
                <td><b>{s.progress === 0 ? 'Au départ' : `${Math.round(s.progress * 100)} % des passages`}</b></td>
                <td className="num mono">{n2(s.brier_live)}</td>
                <td className="num mono muted">{n2(s.brier_frozen)}</td>
                <td className="num gain">{signedPct(s.brier_live / s.brier_frozen - 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note">Erreur : score de Brier de la victoire, additionné sur tous les athlètes d'une course (0 = parfait), moyenne des courses. Les instants où le vainqueur a déjà franchi la ligne ne comptent pas.</p>
      <div className="table-wrap">
        <table className="t t--narrow" style={{ maxWidth: 760 }}>
          <thead>
            <tr><th>Chances annoncées en course</th><th className="num">Annoncé en moyenne</th><th className="num">Victoires observées</th><th className="num">Cas</th></tr>
          </thead>
          <tbody>
            {data.calibration.filter(c => c.from >= 0.05).map(c => (
              <tr key={c.from}>
                <td><b>de {Math.round(c.from * 100)} à {Math.round(c.to * 100)} %</b></td>
                <td className="num mono">{Math.round(c.predicted * 100)} %</td>
                <td className="num mono">{Math.round(c.observed * 100)} %</td>
                <td className="num mono muted">{c.n.toLocaleString('fr-FR')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note">
        Bien calibré, un athlète annoncé à 70 % doit gagner environ 7 fois sur 10. Le modèle reste trop sûr de lui
        quand il annonce plus de 65 % ; ce défaut est affiché tel quel, pas corrigé à la main.
        En tout début de course, les premiers temps de ski brouillent légèrement le pronostic au lieu de l'affiner.
      </p>
    </section>
  );
}
