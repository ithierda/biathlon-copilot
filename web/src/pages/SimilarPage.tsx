// "Who looks like whom": neighbours in the athlete embedding of research/ (frozen season).
import { useSearchParams } from 'react-router-dom';
import { Similar, SimilarAthlete, useJson } from '../lib/data';
import { displayName, ord, season } from '../lib/format';
import { Head, PageHead, Who } from '../components/ui';

const QUALITIES = ['Ski', 'Premier tir', 'Rythme de tir', 'Couché', 'Debout'];
const STUDY = 'https://github.com/ithierda/biathlon-copilot/tree/main/research';

const byName = (a: SimilarAthlete, b: SimilarAthlete) => displayName(a.name).localeCompare(displayName(b.name), 'fr');
const total = (a: SimilarAthlete) => a.ranks.reduce((s, r) => s + r, 0);

export function SimilarPage() {
  const { data, error } = useJson<Similar>('similar.json');
  const [params, setParams] = useSearchParams();
  if (error) return <p className="empty">Profils indisponibles ({error}).</p>;
  if (!data) return <div className="skeleton" />;

  const best = (g: 'W' | 'M') => data.athletes.filter(a => a.gender === g).sort((a, b) => total(a) - total(b))[0];
  const me = data.athletes.find(a => a.id === params.get('a')) ?? best('W');
  const field = data.athletes.filter(a => a.gender === me.gender);
  const near = me.near.map(n => ({ ...field.find(a => a.id === n.id)!, votes: n.votes }));
  const select = (id: string) => setParams({ a: id }, { replace: true });
  const f = me.gender === 'W';

  return (
    <div className="stack">
      <PageHead
        crumbs={[{ to: '/athletes', label: 'Athlètes' }, { label: 'Profils proches' }]}
        title={'Qui ressemble à qui\u00a0?'} note={`profils de la saison ${season(data.season)}`} />
      <p className="lede">
        Un petit réseau de neurones a lu les courses tour par tour et balle par balle, et a appris à reconnaître
        un athlète à sa façon de skier et de tirer. Voici, pour chacun, les cinq autres qu'il juge les plus proches.
      </p>

      <section>
        <Head title={`${displayName(me.name)} et ses profils proches`} aside={`${me.races} courses lues`} />
        <div className="toolbar">
          <div className="filters" role="group" aria-label="Catégorie">
            <button type="button" aria-pressed={f} onClick={() => !f && select(best('W').id)}>Femmes</button>
            <button type="button" aria-pressed={!f} onClick={() => f && select(best('M').id)}>Hommes</button>
          </div>
          <label className="search">
            <span>Athlète</span>
            <select value={me.id} onChange={e => select(e.target.value)}>
              {[...field].sort(byName).map(a => <option key={a.id} value={a.id}>{displayName(a.name)} ({a.nat})</option>)}
            </select>
          </label>
        </div>
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th style={{ width: 40 }}><span aria-label="Ordre de ressemblance">N°</span></th><th>Athlète</th>
                {QUALITIES.map(q => <th key={q} className="num">{q}</th>)}
                <th className="num">Réseaux d'accord</th>
              </tr>
            </thead>
            <tbody>
              <tr className="is-me">
                <td className="rank" /><td><Who name={displayName(me.name)} nat={me.nat} /></td>
                {me.ranks.map((r, i) => <td key={i} className="num mono">{ord(r, f)}</td>)}
                <td className="num mono" />
              </tr>
              {near.map((a, i) => (
                <tr key={a.id}>
                  <td className="rank">{i + 1}</td>
                  <td><button type="button" className="textbtn" onClick={() => select(a.id)}>{displayName(a.name)}</button>
                    <span className="who__nat">{a.nat}</span></td>
                  {a.ranks.map((r, j) => <td key={j} className="num mono">{ord(r, f)}</td>)}
                  <td className="num mono">{a.votes} sur 3</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="note">
          Rangs parmi {field.length} {f ? 'femmes' : 'hommes'} ayant terminé au moins 5 courses individuelles ; 1 = plus rapide
          ou plus précis. Premier tir : délai entre l'arrivée au tapis et la première balle. Le réseau a été entraîné trois fois :
          « 3 sur 3 » veut dire que les trois versions placent cet athlète parmi les cinq plus proches.
        </p>
      </section>

      <section>
        <Head title="La carte des profils" aside="cliquez un point pour changer d'athlète" />
        <Map field={field} me={me} near={near.map(a => a.id)} onSelect={select} />
        <p className="note">
          En rouge, {displayName(me.name)} ; les numéros sont ceux du tableau. Deux points voisins ont des profils proches. Les axes n'ont pas d'unité, et la distance entre deux zones éloignées
          ne veut rien dire. Un proche peut donc être dessiné un peu plus loin que prévu : le tableau fait foi.
        </p>
      </section>

      <section>
        <Head title="Ce que cette page ne dit pas" />
        <p className="note" style={{ fontSize: 15 }}>
          Il n'y a pas de « familles » d'athlètes : nous avons testé, et les vrais athlètes ne forment pas de groupes plus nets
          que des athlètes fictifs. La ressemblance porte surtout sur le ski et le rythme de tir, peu sur la réussite, qui dépend
          beaucoup du hasard d'une course. Les profils sont figés sur {season(data.season)}. <a href={STUDY} className="linkish">Lire l'étude complète</a>
        </p>
      </section>
    </div>
  );
}

function Map({ field, me, near, onSelect }: {
  field: SimilarAthlete[]; me: SimilarAthlete; near: string[]; onSelect: (id: string) => void;
}) {
  const W = 900, H = 520, PAD = 30;
  const xs = field.map(a => a.x), ys = field.map(a => a.y);
  const scale = (v: number, all: number[], size: number) =>
    PAD + ((v - Math.min(...all)) / (Math.max(...all) - Math.min(...all) || 1)) * (size - 2 * PAD);
  const level = (a: SimilarAthlete) => (a.id === me.id ? 2 : near.includes(a.id) ? 1 : 0);
  return (
    <svg className="simmap" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`Carte de ${field.length} athlètes, ${displayName(me.name)} et ses cinq profils proches mis en évidence`}>
      {[...field].sort((a, b) => level(a) - level(b)).map(a => {
        const x = scale(a.x, xs, W), y = H - scale(a.y, ys, H), l = level(a);
        return (
          <g key={a.id} className={['', 'is-near', 'is-me'][l]}>
            <circle cx={x} cy={y} r={[5, 10, 9][l]} onClick={() => onSelect(a.id)}><title>{displayName(a.name)}</title></circle>
            {l === 1 && <text x={x} y={y} dominantBaseline="central">{near.indexOf(a.id) + 1}</text>}
          </g>
        );
      })}
    </svg>
  );
}
