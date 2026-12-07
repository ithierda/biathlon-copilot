// Texts written by the coach agent. The page always says who wrote them and that they were checked.
import { DebriefItem, RaceDebriefs, useJson } from '../lib/data';
import { displayName, fixNames } from '../lib/format';
import { Head, Who } from './ui';

export function byline(items: DebriefItem[]) {
  const one = items.length === 1;
  const llm = items.filter(i => !i.fallback);
  const model = llm[0]?.model.split('/')[0].replace('-GGUF', '');
  if (llm.length === items.length) return `${one ? 'Texte rédigé' : 'Textes rédigés'} par ${model} à partir des chiffres de la course, puis ${one ? 'contrôlé' : 'contrôlés'} par le vérificateur.`;
  if (llm.length === 0) return `${one ? 'Texte de secours, écrit' : 'Textes de secours, écrits'} sans modèle de langue à partir des chiffres de la course.`;
  return `Textes rédigés par ${model} et contrôlés par le vérificateur ; ${items.length - llm.length} texte(s) de secours, écrits sans modèle de langue.`;
}

export function Debrief({ item, named = true }: { item: DebriefItem; named?: boolean }) {
  return (
    <li className="debrief">
      {named && <p className="debrief__who"><span className="rank">{item.rank}</span>
        <Who name={displayName(item.name)} nat={item.nat} to={`/athletes/${item.ibu_id}`} /></p>}
      <div>
        <p className="debrief__title">{fixNames(item.title)}</p>
        <p className="debrief__text">{fixNames(item.text)}</p>
      </div>
    </li>
  );
}

/** All debriefs of a race (race page). Renders nothing until the agent has written them. */
export function RaceDebriefList({ raceId }: { raceId: string }) {
  const { data } = useJson<RaceDebriefs>(`debriefs/${raceId}.json`);
  if (!data || data.items.length === 0) return null;
  return (
    <section>
      <Head title="Les débriefs du coach" aside={`${data.items.length} athlètes : les six premiers et le meilleur Français`} />
      <ol className="debriefs">{data.items.map(i => <Debrief key={i.ibu_id} item={i} />)}</ol>
      <p className="note">{byline(data.items)}</p>
    </section>
  );
}

/** One athlete's debrief of one race (athlete sheet). */
export function AthleteDebrief({ raceId, athleteId, label }: { raceId: string; athleteId: string; label: string }) {
  const { data } = useJson<RaceDebriefs>(`debriefs/${raceId}.json`);
  const item = data?.items.find(i => i.ibu_id === athleteId);
  if (!item) return null;
  return (
    <section>
      <Head title="Le dernier débrief" aside={label} />
      <ol className="debriefs"><Debrief item={item} named={false} /></ol>
      <p className="note">{byline([item])}</p>
    </section>
  );
}
