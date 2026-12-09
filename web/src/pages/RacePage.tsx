import { Link, useParams } from 'react-router-dom';
import { allRaces, Calendar, RaceDetail, useJson } from '../lib/data';
import { behind, clock, dayParis, displayName, distanceKm, fr1, raceTime, teamName, venue } from '../lib/format';
import { TargetLegend, Targets } from '../components/Targets';
import { RaceDebriefList } from '../components/Debriefs';
import { RaceReplay } from '../components/Replay';
import { RelayChart, RelayTable, relayFacts } from '../components/Relay';
import { Trace, TraceLegend } from '../components/Trace';
import { Go, Head, PageHead, Who } from '../components/ui';

export function RacePage() {
  const { id = '' } = useParams();
  const { data, error } = useJson<RaceDetail>(`races/${id}.json`);
  const cal = useJson<Calendar>('calendar.json');
  if (error) return <p className="empty">Course introuvable. <Link to="/calendrier">Retour au calendrier</Link></p>;
  if (!data) return <div className="skeleton" />;
  const team = data.discipline === 'RL' || data.discipline === 'SR';
  const pos = [...(data.positions ?? '')];
  const ranked = data.results.filter(r => r.rank != null);
  const clean = ranked.filter(r => r.misses === 0).length;
  const relay = team ? relayFacts(data.results) : null;
  const stage = cal.data && allRaces(cal.data).find(r => r.id === id)?.stage;
  const forecast = cal.data && allRaces(cal.data).find(r => r.id === id)?.forecast;

  return (
    <div className="stack">
      <PageHead
        crumbs={[{ to: '/', label: 'Saison' }, ...(stage ? [{ to: `/calendrier#${stage.id}`, label: venue(stage.name) }] : []), { label: data.label }]}
        kicker={stage ? `${venue(stage.name)}${stage.altitude ? `, ${stage.altitude} m` : ''}` : undefined}
        title={data.label}
        when={`${dayParis(data.start, { weekday: 'short', month: 'short' })}, ${clock(data.start)}`}
        note="résultat officiel" />

      {!team && (
        <div className="split">
          <section className="split__main">
            <Head title="Le déroulé" aside="schéma des boucles, pas le relief réel" />
            <div style={{ padding: '18px 0 14px' }}>
              <Trace stops={data.positions} width={804} height={160} km={distanceKm(data.label)} big />
            </div>
            <TraceLegend />
          </section>
          <section className="split__side" style={{ width: 340, gap: 0 }}>
            <Head title="Le tir" />
            <dl className="kv">
              <div><dt>Classés</dt><dd>{ranked.length}</dd></div>
              <div><dt>Sans-faute</dt><dd>{clean}</dd></div>
              {data.penalty && <div><dt>Une cible manquée</dt><dd>{data.penalty.kind === 'minute' ? `${data.penalty.default_s} s de pénalité` : '1 tour de 150 m'}</dd></div>}
              {data.penalty?.kind === 'loop' && <div><dt>Coût moyen du tour</dt><dd>{fr1(data.penalty.default_s)} s</dd></div>}
            </dl>
            <div style={{ display: 'flex', gap: 24, paddingTop: 16, flexWrap: 'wrap' }}>
              <Go to={`/et-si/${data.id}`} strong>Rejouer le tir</Go>
              {forecast && <Go to={`/pronostics/${data.id}`}>Le pronostic d'avant-course</Go>}
            </div>
          </section>
        </div>
      )}

      {relay && (
        <div className="split">
          <section className="split__main">
            <Head title="Le rang à chaque passage de relais" aside="le podium et la France en trait plein" />
            <RelayChart teams={data.results} />
          </section>
          <section className="split__side" style={{ width: 340, gap: 0 }}>
            <Head title="Le tir" />
            <dl className="kv">
              <div><dt>Équipes classées</dt><dd>{relay.ranked}</dd></div>
              {relay.lapped > 0 && <div><dt>Équipes doublées</dt><dd>{relay.lapped}</dd></div>}
              <div><dt>Sans tour de pénalité</dt><dd>{relay.noLoop}</dd></div>
              <div><dt>Pioches par équipe, en moyenne</dt><dd>{fr1(relay.spares)}</dd></div>
              <div><dt>Par tir</dt><dd>5 cibles, 3 pioches</dd></div>
            </dl>
            <p className="note">Une cible encore debout après les trois pioches vaut un tour de pénalité de 150 m.</p>
          </section>
        </div>
      )}

      {!team && <RaceReplay raceId={data.id} />}

      {!team && <RaceDebriefList raceId={data.id} />}

      {team ? <RelayTable teams={data.results} /> : (
      <section>
        <Head title="Classement" aside={!team ? <TargetLegend /> : undefined} />
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th style={{ width: 44 }}>Rang</th><th>{team ? 'Équipe' : 'Athlète'}</th>
                {!team && <th>Tir, balle par balle</th>}
                <th className="num">Fautes</th><th className="num">Temps</th><th className="num">Écart</th>
              </tr>
            </thead>
            <tbody>
              {data.results.map(r => (
                <tr key={r.id + r.bib} className={r.rank === 1 ? 'is-lead' : ''}>
                  <td className="rank">{r.rank ?? <span className="irm">{r.irm}</span>}</td>
                  <td><Who name={r.team ? teamName(r.name, r.nat) : displayName(r.name)} nat={r.team ? undefined : r.nat} to={r.team ? undefined : `/athletes/${r.id}`} /></td>
                  {!team && (
                    <td><span className="bouts">{(r.hits ?? []).map((h, i) => <Targets key={i} hits={h} position={pos[i]} />)}</span></td>
                  )}
                  <td className="num mono">{r.shootings ?? ''}</td>
                  <td className="num mono">{raceTime(r.time)}</td>
                  <td className="num mono muted">{behind(r.behind)}</td>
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
