import { Link, useParams } from 'react-router-dom';
import { AthleteRelay, AthleteSheet, Measure, RelaySide, ShootingSide, Similar, useJson } from '../lib/data';
import { behind, dayParis, displayName, fr1, NAT_FR, ord, season, signed, venue } from '../lib/format';
import { AthleteDebrief } from '../components/Debriefs';
import { TargetLegend, Targets } from '../components/Targets';
import { Go, Head, PageHead } from '../components/ui';

export function AthletePage() {
  const { id = '' } = useParams();
  const { data: a, error } = useJson<AthleteSheet>(`athletes/${id}.json`);
  const { data: similar } = useJson<Similar>('similar.json');
  if (error) return <p className="empty">Pas de fiche pour cet athlète cette saison. <Link to="/athletes">Tous les athlètes</Link></p>;
  if (!a) return <div className="skeleton" />;
  const f = a.gender === 'W';
  const o = (n: number) => ord(n, f);
  const p = a.shooting.prone, s = a.shooting.standing;
  const last = a.recent.find(r => r.debrief);

  return (
    <div className="stack">
      <PageHead
        crumbs={[{ to: '/athletes', label: 'Athlètes' }, { label: displayName(a.name) }]}
        kicker={`${NAT_FR[a.nat] ?? a.nat}, ${f ? 'femmes' : 'hommes'}`}
        title={displayName(a.name)}
        when={`${o(a.wc_rank)} de la Coupe du monde`}
        note={`${a.points} points en ${a.races} course${a.races > 1 ? 's' : ''}, saison ${season(a.season)}`} />

      <dl className="facts facts--wide">
        <div><dt>Courses</dt><dd>{a.races}</dd></div>
        <div><dt>Victoires</dt><dd>{a.wins}</dd></div>
        <div><dt>Podiums</dt><dd>{a.podiums}</dd></div>
        <div><dt>Top 10</dt><dd>{a.top10}</dd></div>
        <div><dt>Meilleur rang</dt><dd>{a.best ?? '—'}</dd></div>
      </dl>

      {last && <AthleteDebrief raceId={last.race_id} athleteId={a.id}
        label={`${last.label}, ${venue(last.venue)}, ${dayParis(last.start, { weekday: undefined, month: 'short' })}`} />}

      <section>
        <Head title="Le profil" aside={`comparé aux ${a.field} ${f ? 'femmes' : 'hommes'} de la saison`} />
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th>Mesure</th><th className="num">Niveau estimé</th><th className="num">Rang</th>
                <th><span className="strip-head"><span>moins bien</span><span>milieu du plateau</span><span>mieux</span></span></th>
              </tr>
            </thead>
            <tbody>
              <Row label="Vitesse à ski" m={a.ski} o={o} text={m => `${signed(m.value)} % de temps de ski`} />
              <Row label="Temps au pas de tir" m={a.range} o={o} text={m => `${signed(m.value)} s par passage`} />
              <Row label="Réussite couché" m={p.estimate} o={o} text={m => `${fr1(m.value)} %`} />
              <Row label="Réussite debout" m={s.estimate} o={o} text={m => `${fr1(m.value)} %`} />
            </tbody>
          </table>
        </div>
        <p className="note">
          Niveaux estimés par le modèle de pronostic à partir des courses passées, les plus récentes pesant le plus
          {a.known_races < 4 ? ' ; peu de courses connues, donc estimation encore proche de celle d\'un débutant' : ''}.
          Ski et pas de tir : écart avec le milieu du plateau, négatif = plus rapide.
        </p>
        {similar?.athletes.some(s => s.id === a.id) && (
          <p style={{ paddingTop: 14 }}><Go to={`/athletes/similaires?a=${a.id}`}>Les athlètes au profil le plus proche</Go></p>
        )}
      </section>

      <div className="split">
        <Side title="Tir couché" side={p} o={o} />
        <Side title="Tir debout" side={s} o={o} />
      </div>

      {a.relay && a.relay.legs > 0 && (
        <RelayBlock relay={a.relay} season={a.season} female={f}
          individual={{ prone: p.estimate?.value ?? null, standing: s.estimate?.value ?? null }} />
      )}

      <section>
        <Head title="Dernières courses" aside={<TargetLegend />} />
        {a.recent.length === 0 ? <p className="empty">Aucune course connue.</p> : (
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr><th>Date</th><th>Lieu</th><th>Épreuve</th><th className="num">Rang</th><th className="num">Rang à ski</th><th>Tir</th><th className="num">Écart</th></tr>
              </thead>
              <tbody>
                {a.recent.map(r => (
                  <tr key={r.race_id}>
                    <td className="day muted">{dayParis(r.start, { weekday: undefined, month: 'short', year: r.season === a.season ? undefined : '2-digit' })}</td>
                    <td>{venue(r.venue)}</td>
                    <td>{r.season === a.season
                      ? <Link to={`/course/${r.race_id}`} className="race">{r.label}</Link>
                      : <span className="race">{r.label}</span>}</td>
                    <td className="num real">{r.rank ?? <span className="irm">{r.irm ?? '—'}</span>}</td>
                    <td className="num mono muted">{r.ski_rank ?? '—'}</td>
                    <td>{r.hits
                      ? <span className="bouts">{r.hits.map((h, i) => <Targets key={i} hits={h} position={r.positions[i]} />)}</span>
                      : <span className="mono muted">{r.shootings ?? '—'}</span>}</td>
                    <td className="num mono muted">{r.rank === 1 ? '' : behind(r.behind)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Row({ label, m, o, text }: { label: string; m: Measure | null; o: (n: number) => string; text: (m: Measure) => string }) {
  return (
    <tr>
      <td><b>{label}</b></td>
      <td className="num mono">{m ? text(m) : '—'}</td>
      <td className="num mono">{m ? <>{o(m.rank)}<span className="muted"> / {m.of}</span></> : '—'}</td>
      <td style={{ width: 380 }}>{m && <Strip m={m} />}</td>
    </tr>
  );
}

/** The field from worst (left) to best (right); the tick is the median, the mark is the athlete. */
function Strip({ m }: { m: Measure }) {
  const W = 360, span = m.best - m.worst || 1;
  const x = (v: number) => 4 + ((v - m.worst) / span) * (W - 8);
  return (
    <svg className="strip" viewBox={`0 0 ${W} 16`} role="img" aria-label={`rang ${m.rank} sur ${m.of}`}>
      <line x1="4" y1="8" x2={W - 4} y2="8" className="interval__axis" />
      <line x1={x(m.median)} y1="3" x2={x(m.median)} y2="13" className="strip__median" />
      <rect x={x(m.value) - 2.5} y="1" width="5" height="14" className="interval__median" />
    </svg>
  );
}

function Side({ title, side, o }: { title: string; side: ShootingSide; o: (n: number) => string }) {
  const kv = (label: string, m: Measure | null, digits = 1) => m && (
    <div><dt>{label}</dt><dd>{m.value.toFixed(digits).replace('.', ',')} s<span className="muted"> · {o(m.rank)} / {m.of}</span></dd></div>
  );
  return (
    <section className="split__main">
      <Head title={title} aside={side.season ? `cette saison : ${side.season.hits} sur ${side.season.shots}` : undefined} />
      {side.by_shot.length > 0 && (
        <>
          <p className="minihead" style={{ marginTop: 16 }}><b>Balle par balle</b><span>réussite sur {side.by_shot[0].n} tirs, deux dernières années ; barres de 50 à 100 %</span></p>
          <ol className="shots">
            {side.by_shot.map(b => {
              const rate = b.n ? b.hits / b.n : 0;
              return (
                <li key={b.shot}>
                  <span className="shots__bar" aria-hidden="true"><span style={{ height: `${Math.max(0, (rate - 0.5) * 200)}%` }} /></span>
                  <b>{Math.round(rate * 100)} %</b>
                  <span>balle {b.shot}</span>
                </li>
              );
            })}
          </ol>
        </>
      )}
      <dl className="kv">
        {kv('Durée d\'un tir', side.bout_s)}
        {kv('Avant la première balle', side.first_shot_s)}
        {kv('Entre deux balles', side.cadence_s, 2)}
      </dl>
    </section>
  );
}

const rate = (side: RelaySide) => (100 * side.hits) / side.shots;

function RelayBlock({ relay, season: current, female, individual }: {
  relay: AthleteRelay; season: string; female: boolean; individual: { prone: number | null; standing: number | null };
}) {
  const sides: [string, RelaySide, number | null][] = [];
  if (relay.prone) sides.push(['Couché', relay.prone, individual.prone]);
  if (relay.standing) sides.push(['Debout', relay.standing, individual.standing]);
  return (
    <section>
      <Head title="En relais"
        aside={`${relay.legs} relais courus en deux ans, dont ${relay.season_legs} cette saison`} />
      <div className="table-wrap">
        <table className="t t--narrow" style={{ maxWidth: 860 }}>
          <thead>
            <tr>
              <th>Tir</th><th className="num">Réussite en relais</th><th className="num">En individuel</th>
              <th className="num">Sans pioche</th><th className="num">Pioches par tir</th><th className="num">Anneaux</th>
            </tr>
          </thead>
          <tbody>
            {sides.map(([title, side, ind]) => (
              <tr key={title}>
                <td><b>{title}</b></td>
                <td className="num mono">{fr1(rate(side))} % <span className="muted">({side.hits} sur {side.shots})</span></td>
                <td className="num mono muted">{ind != null ? `${fr1(ind)} %` : '—'}</td>
                <td className="num mono">{side.clean} tir{side.clean > 1 ? 's' : ''} sur {side.bouts}</td>
                <td className="num mono">{fr1(side.spares / side.bouts)}</td>
                <td className="num mono">{side.loops}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note">
        En relais, {female ? 'elle' : 'il'} dispose de trois balles de pioche par tir avant l'anneau de pénalité : la réussite
        compte donc toutes les balles tirées, pioches comprises. La colonne « En individuel » est le niveau estimé par le modèle.
      </p>
      {relay.recent && relay.recent.length > 0 && (
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr><th>Date</th><th>Lieu</th><th>Épreuve</th><th className="num">Relais n°</th><th className="num">Rang de l'équipe</th><th>Tir (anneaux + pioches)</th></tr>
            </thead>
            <tbody>
              {relay.recent.map(r => (
                <tr key={`${r.race_id}-${r.leg}`}>
                  <td className="day muted">{dayParis(r.start, { weekday: undefined, month: 'short', year: r.season === current ? undefined : '2-digit' })}</td>
                  <td>{venue(r.venue)}</td>
                  <td>{r.season === current
                    ? <Link to={`/course/${r.race_id}`} className="race">{r.label}</Link>
                    : <span className="race">{r.label}</span>}</td>
                  <td className="num mono">{r.leg}</td>
                  <td className="num real">{r.team_rank ?? '—'}</td>
                  <td className="mono">{r.bouts.map(b => `${b.position === 'P' ? 'couché' : 'debout'} ${b.loops}+${b.spares}`).join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
