import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AthleteIndex, AthleteLine, useJson } from '../lib/data';
import { displayName, season } from '../lib/format';
import { Go, Head, PageHead, Who } from '../components/ui';

type Key = 'wc_rank' | 'points' | 'races' | 'best' | 'podiums' | 'ski_rank' | 'hit_prone' | 'hit_standing';
// Which way is "best first" for each column.
const COLS: { key: Key; label: string; desc?: boolean }[] = [
  { key: 'points', label: 'Points', desc: true },
  { key: 'races', label: 'Courses', desc: true },
  { key: 'best', label: 'Meilleur rang' },
  { key: 'podiums', label: 'Podiums', desc: true },
  { key: 'ski_rank', label: 'Rang à ski' },
  { key: 'hit_prone', label: 'Couché', desc: true },
  { key: 'hit_standing', label: 'Debout', desc: true },
];

export function AthletesPage() {
  const { data, error } = useJson<AthleteIndex>('athletes/index.json');
  const [gender, setGender] = useState<'W' | 'M'>('W');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Key>('wc_rank');

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const desc = COLS.find(c => c.key === sort)?.desc ?? false;
    const val = (a: AthleteLine) => a[sort] ?? (desc ? -Infinity : Infinity);
    return (data?.athletes ?? [])
      .filter(a => a.gender === gender)
      .filter(a => !q || displayName(a.name).toLowerCase().includes(q) || a.nat.toLowerCase() === q)
      .sort((a, b) => (desc ? val(b) - val(a) : val(a) - val(b)) || a.wc_rank - b.wc_rank);
  }, [data, gender, query, sort]);

  if (error) return <p className="empty">Fiches indisponibles ({error}).</p>;
  if (!data) return <div className="skeleton" />;
  const total = data.athletes.filter(a => a.gender === gender).length;

  return (
    <div className="stack">
      <PageHead title="Athlètes" note={`saison ${season(data.season)}`} />
      <p className="lede">
        Toutes celles et ceux qui ont pris le départ d'une course individuelle cette saison.
        Le rang à ski et la réussite au tir sont les niveaux estimés par le modèle de pronostic,
        à partir des courses passées.
      </p>
      <p><Go to="/athletes/similaires">Qui ressemble à qui ?</Go></p>
      <section>
        <Head title={gender === 'W' ? 'Femmes' : 'Hommes'} aside={`${rows.length} sur ${total} athlètes`} />
        <div className="toolbar">
          <div className="filters" role="group" aria-label="Catégorie">
            <button type="button" aria-pressed={gender === 'W'} onClick={() => setGender('W')}>Femmes</button>
            <button type="button" aria-pressed={gender === 'M'} onClick={() => setGender('M')}>Hommes</button>
          </div>
          <label className="search">
            <span>Chercher</span>
            <input type="search" value={query} onChange={e => setQuery(e.target.value)}
              placeholder="Nom ou code pays (FRA)" />
          </label>
        </div>
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th style={{ width: 64 }} aria-sort={sort === 'wc_rank' ? 'ascending' : undefined}>
                  <button type="button" className="sort" aria-pressed={sort === 'wc_rank'} onClick={() => setSort('wc_rank')}>Rang CM</button>
                </th>
                <th>Athlète</th>
                {COLS.map(c => (
                  <th key={c.key} className="num" aria-sort={sort === c.key ? (c.desc ? 'descending' : 'ascending') : undefined}>
                    <button type="button" className="sort" aria-pressed={sort === c.key} onClick={() => setSort(c.key)}>{c.label}</button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(a => (
                <tr key={a.id}>
                  <td className="rank">{a.wc_rank}</td>
                  <td><Link to={`/athletes/${a.id}`} className="race"><Who name={displayName(a.name)} nat={a.nat} /></Link></td>
                  <td className="num mono">{a.points}</td>
                  <td className="num mono">{a.races}</td>
                  <td className="num mono">{a.best ?? '—'}</td>
                  <td className="num mono">{a.podiums || '—'}</td>
                  <td className="num mono">{a.ski_rank ?? '—'}</td>
                  <td className="num mono">{Math.round(a.hit_prone * 100)} %</td>
                  <td className="num mono">{Math.round(a.hit_standing * 100)} %</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <p className="empty">Personne ne correspond à « {query} ».</p>}
        <p className="note">Rang CM : classement aux points des courses individuelles de la saison. Cliquez un en-tête de colonne pour trier.</p>
      </section>
    </div>
  );
}
