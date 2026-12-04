import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { allRaces, Calendar, RaceDetail, ResultRow, useJson } from '../lib/data';
import { behind, dayParis, displayName, flag, raceTime } from '../lib/format';
import { replay } from '../lib/whatif';

const TEAM = new Set(['RL', 'SR']);

/** /et-si : pick a finished individual race. */
export function EtSiPage() {
  const { data, error } = useJson<Calendar>('calendar.json');
  if (error) return <p className="empty">Données indisponibles ({error}).</p>;
  if (!data) return <div className="skeleton" />;
  const races = allRaces(data).filter(r => r.final && !TEAM.has(r.discipline)).reverse();
  return (
    <div>
      <h1 className="page__title">Et si… ?</h1>
      <p className="page__lede">
        Choisissez une course terminée, puis touchez les cibles : une balle manquée devient
        touchée, ou l'inverse. Le classement est recalculé avec le vrai temps de boucle de
        pénalité de chaque athlète ce jour-là.
      </p>
      <div className="cards">
        {races.map(r => (
          <Link key={r.id} to={`/et-si/${r.id}`} className="card">
            <p className="card__meta">{r.stage.name} · {dayParis(r.start, { weekday: 'short', month: 'short' })}</p>
            <h3 className="card__title">{r.label}</h3>
            {r.podium?.[0] && <p className="card__meta">Vainqueur : {flag(r.podium[0].nat)} {displayName(r.podium[0].name)}</p>}
          </Link>
        ))}
      </div>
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
    <div>
      <Link to="/et-si" className="back">← Et si… ?</Link>
      <h1 className="page__title">{data.label}</h1>
      <p className="page__lede">
        Touchez une cible pour la changer. Une faute coûte {data.penalty.kind === 'minute'
          ? `${data.penalty.default_s} s (pénalité fixe)`
          : `une boucle de pénalité : ${data.penalty.default_s.toFixed(1).replace('.', ',')} s en moyenne ce jour-là, le vrai temps de chaque athlète quand il est connu`}.
      </p>

      <div className={`whatif-story ${story ? '' : 'whatif-story--idle'}`}>
        {story ?? 'Aucun changement pour l\'instant : c\'est le vrai classement.'}
        {changed.size > 0 && <button className="btn-ghost" onClick={() => setEdits({})}>Réinitialiser</button>}
      </div>

      <div className="table-wrap">
        <table className="results whatif">
          <thead>
            <tr>
              <th className="num">#</th><th className="num">±</th><th>Athlète</th>
              <th>Tir (touchez)</th><th className="num">Temps</th><th className="num">Écart</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(x => {
              const r = model.byId.get(x.id)!;
              const hs = edits[x.id] ?? model.base.get(x.id)!.hits;
              const move = r.rank != null && x.rank != null ? r.rank - x.rank : 0;
              return (
                <tr key={x.id} className={`${changed.has(x.id) ? 'whatif--edited' : ''} ${x.rank && x.rank <= 3 ? `top top--${x.rank}` : ''}`}>
                  <td className="num">{x.rank ?? <span className="irm">{r.irm}</span>}</td>
                  <td className={`num mono move ${move > 0 ? 'move--up' : move < 0 ? 'move--down' : ''}`}>
                    {move > 0 ? `▲${move}` : move < 0 ? `▼${-move}` : ''}
                  </td>
                  <td>
                    <span className="who">
                      <span className="who__flag">{flag(r.nat)}</span>
                      <span className="who__name">{displayName(r.name)}</span>
                    </span>
                  </td>
                  <td>
                    <span className="bouts">
                      {hs.map((h, b) => (
                        <span key={b} className="targets" title={POS_FR[data.positions[b]] ?? ''}>
                          {[...h].map((c, s) => (
                            <button key={s} type="button"
                              className={`target target--btn ${c === '1' ? 'target--hit' : 'target--miss'}`}
                              aria-label={`${displayName(r.name)}, tir ${b + 1} ${POS_FR[data.positions[b]] ?? ''}, balle ${s + 1} : ${c === '1' ? 'touchée' : 'manquée'}`}
                              onClick={() => toggle(x.id, b, s)} />
                          ))}
                        </span>
                      ))}
                    </span>
                    {!model.base.get(x.id)!.exact && <small className="muted"> ordre des balles inconnu</small>}
                  </td>
                  <td className="num mono">{raceTime(x.time)}</td>
                  <td className="num mono muted">{x.time != null && x.rank !== 1 ? behind(Math.round((x.time - leader) * 10) / 10) : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!all && out.length > shown.length && <button className="btn-ghost" onClick={() => setAll(true)}>Voir les {out.length} athlètes</button>}
      <p className="empty small">
        Calcul exact pour le tir, tout le reste de la course restant identique.
        {crowd && ' En poursuite et en mass start, changer de temps change aussi les groupes et l\'aspiration : ce n\'est pas pris en compte.'}
      </p>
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
