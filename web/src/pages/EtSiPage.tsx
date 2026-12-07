import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { allRaces, Calendar, RaceDetail, ResultRow, useJson } from '../lib/data';
import { behind, clock, dayParis, displayName, fr1, raceTime, shortDay, stopsOf, venue } from '../lib/format';
import { Trace } from '../components/Trace';
import { TargetLegend } from '../components/Targets';
import { Go, Head, PageHead, Who } from '../components/ui';
import { replay } from '../lib/whatif';

const TEAM = new Set(['RL', 'SR']);

/** /et-si : pick a finished individual race. */
export function EtSiPage() {
  const { data, error } = useJson<Calendar>('calendar.json');
  if (error) return <p className="empty">Données indisponibles ({error}).</p>;
  if (!data) return <div className="skeleton" />;
  const races = allRaces(data).filter(r => r.final && !TEAM.has(r.discipline)).reverse();
  return (
    <div className="stack">
      <PageHead title="Et si" />
      <p className="lede">
        Choisissez une course terminée, puis changez les cibles : une balle manquée devient
        touchée, ou l'inverse. Le classement est recalculé avec le vrai temps de boucle de
        pénalité de chaque athlète ce jour-là.
      </p>
      <section>
        <Head title="Courses à rejouer" aside={`${races.length} courses individuelles terminées`} />
        <div className="table-wrap">
          <table className="t">
            <thead><tr><th>Jour</th><th>Lieu</th><th>Épreuve</th><th>Déroulé</th><th>Vainqueur réel</th><th /></tr></thead>
            <tbody>
              {races.map(r => (
                <tr key={r.id}>
                  <td className="day muted">{shortDay(r.start)}</td>
                  <td>{venue(r.stage.name)}</td>
                  <td><Link to={`/et-si/${r.id}`} className="race">{r.label}</Link></td>
                  <td style={{ width: 150 }}><Trace stops={stopsOf(r.discipline)} width={120} height={26} /></td>
                  <td>{r.podium?.[0] && <Who name={displayName(r.podium[0].name)} nat={r.podium[0].nat} />}</td>
                  <td className="num"><Go to={`/et-si/${r.id}`}>Rejouer</Go></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

/** Hit strings of an athlete: shot-by-shot if known, else rebuilt from misses per bout. */
function baseHits(r: ResultRow, bouts: number): { hits: string[]; exact: boolean } {
  if (r.hits && r.hits.length === bouts && r.hits.every(h => h && h.length === 5)) {
    return { hits: r.hits as string[], exact: true };
  }
  const per = (r.shootings ?? '').split('+').map(x => parseInt(x, 10) || 0);
  return { hits: Array.from({ length: bouts }, (_, i) => '1'.repeat(5 - (per[i] ?? 0)) + '0'.repeat(per[i] ?? 0)), exact: false };
}

const misses = (hs: string[]) => hs.join('').split('').filter(c => c === '0').length;
const POS_FR: Record<string, string> = { P: 'couché', S: 'debout' };

/** /et-si/:id : the interactive replay. */
export function EtSiRace() {
  const { id = '' } = useParams();
  const { data, error } = useJson<RaceDetail>(`races/${id}.json`);
  const [edits, setEdits] = useState<Record<string, string[]>>({});
  const [all, setAll] = useState(false);

  const model = useMemo(() => {
    if (!data || !data.penalty) return null;
    const bouts = data.positions.length;
    const base = new Map(data.results.map(r => [r.id, baseHits(r, bouts)]));
    const rows = data.results.map(r => ({ id: r.id, time: r.rank != null ? r.time : null, misses: r.misses ?? 0, loop: r.loop ?? data.penalty!.default_s }));
    return { bouts, base, rows, byId: new Map(data.results.map(r => [r.id, r])) };
  }, [data]);

  if (error) return <p className="empty">Course introuvable. <Link to="/et-si">Retour</Link></p>;
  if (!data || !model) return <div className="skeleton" />;
  if (!data.penalty) return <p className="empty">« Et si » ne couvre pas encore les relais. <Link to="/et-si">Retour</Link></p>;

  const delta: Record<string, number> = {};
  Object.entries(edits).forEach(([i, hs]) => { delta[i] = misses(hs) - misses(model.base.get(i)!.hits); });
  const out = replay(model.rows, delta);
  const leader = out[0]?.time ?? 0;
  const changed = new Set(Object.keys(edits).filter(i => delta[i] !== 0 || edits[i].join() !== model.base.get(i)!.hits.join()));
  const shown = all ? out : out.filter((x, k) => k < 30 || changed.has(x.id));

  const toggle = (who: string, b: number, s: number) => {
    const cur = edits[who] ?? model.base.get(who)!.hits;
    const next = cur.map((h, i) => i !== b ? h : h.slice(0, s) + (h[s] === '1' ? '0' : '1') + h.slice(s + 1));
    setEdits({ ...edits, [who]: next });
  };

  const story = summary(changed, edits, model, out, data.positions, data.category === 'SW');
  const crowd = data.discipline === 'PU' || data.discipline === 'MS';

  return (
    <div className="stack">
      <PageHead crumbs={[{ to: '/et-si', label: 'Et si' }, { label: data.label }]}
        title={data.label}
        when={`${dayParis(data.start, { weekday: 'short', month: 'short' })}, ${clock(data.start)}`}
        note="course terminée, rejouée au tir" />
      <p className="lede">
        Cliquez sur une cible pour la changer. Une faute coûte {data.penalty.kind === 'minute'
          ? `${data.penalty.default_s} s (pénalité fixe)`
          : `une boucle de pénalité : ${fr1(data.penalty.default_s)} s en moyenne ce jour-là, le vrai temps de chaque athlète quand il est connu`}.
      </p>

      <section>
        <p className={`story ${story ? '' : 'story--idle'}`} aria-live="polite">
          <span>{story ?? 'Aucun changement pour l\'instant : c\'est le vrai classement.'}</span>
          {changed.size > 0 && <button type="button" className="textbtn" onClick={() => setEdits({})}>Revenir au vrai classement</button>}
        </p>
        <div className="toolbar"><span /><TargetLegend /></div>
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th style={{ width: 44 }}>Rang</th><th style={{ width: 70 }}>Places</th><th>Athlète</th>
                <th>Tir (cliquez une cible)</th><th className="num">Temps</th><th className="num">Écart</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(x => {
                const r = model.byId.get(x.id)!;
                const hs = edits[x.id] ?? model.base.get(x.id)!.hits;
                const move = r.rank != null && x.rank != null ? r.rank - x.rank : 0;
                return (
                  <tr key={x.id} className={`${changed.has(x.id) ? 'is-edited' : ''} ${x.rank === 1 ? 'is-lead' : ''}`}>
                    <td className="rank">{x.rank ?? <span className="irm">{r.irm}</span>}</td>
                    <td className={`move ${move > 0 ? 'move--up' : move < 0 ? 'move--down' : ''}`}>
                      {move > 0 ? `+${move} ↑` : move < 0 ? `−${-move} ↓` : ''}
                    </td>
                    <td><Who name={displayName(r.name)} nat={r.nat} /></td>
                    <td>
                      <span className="bouts">
                        {hs.map((h, b) => (
                          <span key={b} className="targets" title={POS_FR[data.positions[b]] ?? ''} style={{ gap: 6 }}>
                            {[...h].map((c, s) => (
                              <button key={s} type="button"
                                className={`target ${c === '1' ? 'target--hit' : 'target--miss'}`}
                                aria-label={`${displayName(r.name)}, tir ${b + 1} ${POS_FR[data.positions[b]] ?? ''}, balle ${s + 1} : ${c === '1' ? 'touchée' : 'manquée'}`}
                                onClick={() => toggle(x.id, b, s)} />
                            ))}
                          </span>
                        ))}
                      </span>
                      {!model.base.get(x.id)!.exact && <span className="gap">ordre des balles inconnu</span>}
                    </td>
                    <td className="num mono">{raceTime(x.time)}</td>
                    <td className="num mono muted">{x.time != null && x.rank !== 1 ? behind(Math.round((x.time - leader) * 10) / 10) : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="toolbar">
          <p className="note" style={{ paddingTop: 0 }}>
            Calcul exact pour le tir, tout le reste de la course restant identique.
            {crowd && ' En poursuite et en mass start, changer de temps change aussi les groupes et l\'aspiration : ce n\'est pas pris en compte.'}
          </p>
          {!all && out.length > shown.length && <button type="button" className="textbtn" onClick={() => setAll(true)}>Voir les {out.length} athlètes</button>}
        </div>
      </section>
    </div>
  );
}

function summary(changed: Set<string>, edits: Record<string, string[]>, model: {
  base: Map<string, { hits: string[] }>; byId: Map<string, ResultRow>;
}, out: ReturnType<typeof replay>, positions: string, female: boolean): string | null {
  const ord = (n: number) => n === 1 ? (female ? '1re' : '1er') : `${n}e`;
  const pron = female ? 'elle' : 'il';
  if (changed.size === 0) return null;
  if (changed.size > 1) {
    const w = out[0] && model.byId.get(out[0].id);
    return `Avec ${changed.size} athlètes modifiés, ${w ? displayName(w.name) : '?'} gagnerait la course.`;
  }
  const id = [...changed][0];
  const r = model.byId.get(id)!;
  const before = model.base.get(id)!.hits, after = edits[id];
  const flips: string[] = [];
  after.forEach((h, b) => [...h].forEach((c, s) => {
    if (c !== before[b][s]) flips.push(`${c === '1' ? 'touché' : 'manqué'} sa ${s === 0 ? '1re' : `${s + 1}e`} balle au ${b === 0 ? '1er' : `${b + 1}e`} tir (${POS_FR[positions[b]] ?? ''})`);
  }));
  const x = out.find(o => o.id === id)!;
  const what = flips.length === 1 ? `avait ${flips[0]}` : `avait changé ${flips.length} balles`;
  if (x.rank == null || r.rank == null) return `Si ${displayName(r.name)} ${what}, son classement ne changerait pas (non classé${female ? 'e' : ''}).`;
  const where = x.rank === r.rank ? `${pron} resterait ${ord(x.rank)}`
    : `${pron} aurait fini ${ord(x.rank)} au lieu de ${ord(r.rank)}`;
  const gap = x.rank === 1 && out[1]?.time != null && x.time != null
    ? `, avec ${(out[1].time - x.time).toFixed(1).replace('.', ',')} s d'avance`
    : x.rank > 1 && out[0]?.time != null && x.time != null
      ? `, à ${(x.time - out[0].time).toFixed(1).replace('.', ',')} s du vainqueur` : '';
  return `Si ${displayName(r.name)} ${what}, ${where}${gap}.`;
}
