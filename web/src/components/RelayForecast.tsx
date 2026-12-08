import { Fragment, useMemo, useState } from 'react';
import { AthleteIndex, RelayForecast, ResultRow, Stage, useJson } from '../lib/data';
import { clock, countdown, dayParis, displayName, hourParis, ord, pct, teamName, venue } from '../lib/format';
import { Bar, Head, Interval, PageHead, Who } from './ui';

const HOME = 'FRA';
const FIRST = 12;

/** Forecast of a relay: teams ranked by chance of winning, each unfolding into its legs. */
export function RelayForecastView({ data, stage, started, results }: {
  data: RelayForecast; stage?: Stage; started: boolean; results: ResultRow[];
}) {
  const index = useJson<AthleteIndex>('athletes/index.json');
  const sheets = useMemo(() => new Set((index.data?.athletes ?? []).map(a => a.id)), [index.data]);
  const [open, setOpen] = useState<Set<string>>(
    () => new Set(data.teams.filter((t, i) => i < 3 || t.nat === HOME).map(t => t.nat)));
  const [all, setAll] = useState(false);
  const toggle = (nat: string) => setOpen(s => { const n = new Set(s); n.has(nat) ? n.delete(nat) : n.add(nat); return n; });
  const actual = new Map(results.filter(r => r.team).map(r => [r.nat, r.rank ?? r.irm]));
  const provisional = data.field_source === 'provisional';
  const n = data.teams.length;
  const scale = data.teams[0]?.p_win ?? 1;
  const shown = all ? data.teams : data.teams.filter((t, i) => i < FIRST || t.nat === HOME);

  return (
    <div className="stack">
      <PageHead
        crumbs={[{ to: '/pronostics', label: 'Pronostics' }, ...(stage ? [{ to: `/calendrier#${stage.id}`, label: venue(stage.name) }] : []), { label: data.label }]}
        kicker={stage ? `${venue(stage.name)}${stage.altitude ? `, ${stage.altitude} m` : ''}` : undefined}
        title={data.label}
        when={`${dayParis(data.start, { weekday: 'short', month: 'short' })}, ${clock(data.start)}`}
        note={[started ? 'pronostic figé au départ' : countdown(data.start),
          provisional ? 'compositions provisoires' : null].filter(Boolean).join(', ')} />

      <section>
        <Head title="Pronostic"
          aside={`${data.n_sims.toLocaleString('fr-FR')} relais simulés, calculé le ${dayParis(data.generated_at, { weekday: undefined, month: 'short' })} à ${hourParis(data.generated_at)}`} />
        {provisional && (
          <p className="lede" style={{ padding: '16px 0 6px' }}>
            Les compositions officielles ne sont connues que la veille. En attendant, chaque nation
            reçoit les relayeurs de son dernier relais du même format, dans le même ordre. Le
            pronostic sera recalculé dès la publication de la liste de départ.
          </p>
        )}
        <div className="table-wrap">
          <table className="t t--relay">
            <thead>
              <tr>
                <th style={{ width: 36 }} /><th>Équipe, puis relayeurs</th>
                <th className="num">Pioches</th><th className="num">Anneau</th>
                <th>Victoire</th><th className="num">Podium</th><th className="num">Top 6</th>
                <th>Rang probable (8 fois sur 10)</th>
                {started && <th className="num">Réel</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map(t => {
                const i = data.teams.indexOf(t);
                const real = actual.get(t.nat);
                const unfolded = open.has(t.nat);
                return (
                  <Fragment key={t.nat}>
                    <tr className={`relay-team${i === 0 ? ' is-lead' : ''}`}>
                      <td className="rank">{i + 1}</td>
                      <td>
                        <button type="button" className="fold" aria-expanded={unfolded} onClick={() => toggle(t.nat)}>
                          <span className="fold__mark" aria-hidden="true">{unfolded ? '−' : '+'}</span>
                          <span className="who">{teamName(t.name, t.nat)}<span className="who__nat">{t.nat}</span></span>
                        </button>
                      </td>
                      <td className="num mono">{t.spares_mean.toFixed(1).replace('.', ',')}</td>
                      <td className="num mono">{pct(t.p_loop)}</td>
                      <td><span className="prob"><Bar p={t.p_win} scale={scale} first={i === 0} /><b>{pct(t.p_win)}</b></span></td>
                      <td className="num mono">{pct(t.p_podium)}</td>
                      <td className="num mono">{pct(t.p_top6)}</td>
                      <td><Interval a={t} n={n} /></td>
                      {started && <td className={`num real${typeof real === 'number' && real <= 3 ? ' real--podium' : ''}`}>{real ?? ''}</td>}
                    </tr>
                    {unfolded && t.legs.map(l => (
                      <tr key={l.leg} className="relay-leg">
                        <td className="rank">{l.leg}</td>
                        <td><Who name={displayName(l.name)} to={sheets.has(l.ibu_id) ? `/athletes/${l.ibu_id}` : undefined} /></td>
                        <td className="num mono muted" colSpan={2}>
                          couché {Math.round(l.hit_prone * 100)} %, debout {Math.round(l.hit_standing * 100)} %
                        </td>
                        <td className="mono muted">{ord(l.ski_rank_leg, l.ibu_id.charAt(5) === '2')} à ski sur ce relais</td>
                        <td className="num mono muted" colSpan={2}>au passage : {ord(Math.round(t.exchange_rank[l.leg - 1] ?? 0), true)}</td>
                        <td />
                        {started && <td />}
                      </tr>
                    ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="toolbar">
          <p className="note" style={{ paddingTop: 0 }}>
            Pioches : balles de réserve utilisées par l'équipe, en moyenne. Anneau : chance de tourner au moins une fois sur
            l'anneau de pénalité. Par relayeur : réussite au tir en course individuelle, rang attendu à ski parmi les
            relayeurs du même relais, et place médiane de l'équipe quand il ou elle passe le relais.
          </p>
          {n > shown.length || all ? (
            <button type="button" className="textbtn" onClick={() => setAll(!all)}>
              {all ? 'Réduire' : `Voir les ${n} équipes`}
            </button>
          ) : null}
        </div>
        <p className="note">
          Modèle {data.model_version}. Non modélisés : tactique, aspiration, équipes doublées, changement de composition de dernière minute.
        </p>
      </section>
    </div>
  );
}
