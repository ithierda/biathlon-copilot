import { useCallback, useEffect, useRef, useState } from 'react';
import { PageHead } from '../components/ui';
import { StadiumScene, View } from '../stadium/Scene';
import { Stadium } from '../stadium/stadium';
import { LANES, Site, loadSite } from '../stadium/site';

const VIEWS: { id: View; label: string }[] = [
  { id: 'overview', label: "Vue d'ensemble" },
  { id: 'range', label: 'Pas de tir' },
  { id: 'lane', label: 'Dans un couloir' },
  { id: 'penalty', label: 'Anneau de pénalité' },
  { id: 'stand', label: 'Depuis la tribune' },
];
const HIT_RATE = 0.85;   // roughly the World Cup average on a shooting bout

export function StadiumPage() {
  const [site, setSite] = useState<Site | null>(null);
  const [failed, setFailed] = useState(false);
  const [night, setNight] = useState(false);
  const [view, setView] = useState<View>('overview');
  const [lane, setLane] = useState(15);
  const [hits, setHits] = useState<boolean[] | null>(null);
  const stadium = useRef<Stadium | null>(null);
  const fps = useRef<HTMLSpanElement>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => { loadSite('le-grand-bornand').then(setSite, () => setFailed(true)); }, []);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const onFps = useCallback((n: number, info: { calls: number; triangles: number }) => {
    if (fps.current) fps.current.textContent = `${n} images/s`;
    (window as unknown as { __stade?: object }).__stade = { fps: n, ...info };
  }, []);

  const clear = (n: number) => {
    timers.current.forEach(clearTimeout); timers.current = [];
    stadium.current?.shoot(n, null);
    setHits(null);
  };
  const pick = useCallback((n: number) => {
    setLane(prev => { stadium.current?.shoot(prev, null); return n; });
    timers.current.forEach(clearTimeout); timers.current = [];
    setHits(null);
    setView('lane');
    stadium.current?.screen(`COULOIR ${n}`, 'Stade Sylvie-Becaert · 50 m');
  }, []);
  const go = (v: View) => {
    clear(lane);
    setView(v);
    if (v === 'lane') stadium.current?.screen(`COULOIR ${lane}`, 'Stade Sylvie-Becaert · 50 m');
    else stadium.current?.screen('LE GRAND-BORNAND', 'Stade Sylvie-Becaert · 30 couloirs · 50 m');
  };
  // five shots, one target at a time, like a real bout
  const fire = () => {
    clear(lane);
    const bout = Array.from({ length: 5 }, () => Math.random() < HIT_RATE), shown: boolean[] = [];
    bout.forEach((hit, i) => timers.current.push(window.setTimeout(() => {
      shown.push(hit);
      stadium.current?.shoot(lane, [...shown]);
      stadium.current?.screen(`COULOIR ${lane}`, i === 4 ? verdict(bout) : 'Tir en cours', [...shown, ...Array(4 - i).fill(false)]);
      if (i === 4) setHits(bout);
    }, 450 * (i + 1))));
  };

  if (failed) return <p className="empty">Scène indisponible.</p>;

  return (
    <div className="stack">
      <PageHead crumbs={[{ to: '/', label: 'Saison' }, { to: '/carte', label: 'Carte' }, { label: 'Stade en 3D' }]}
        title="Le Grand-Bornand, le stade en 3D" when="stade Sylvie-Becaert"
        note="Relief réel, pas de tir à 30 couloirs, anneau de pénalité et tribunes : promenez-vous." />
      <div className={`stage${night ? ' is-night' : ''}`}>
        {site ? <StadiumScene site={site} night={night} view={view} lane={lane} onPick={pick} onFps={onFps} stadiumRef={stadium} />
          : <div className="skeleton stage__wait" />}
        <div className="stage__top">
          <div className="stage__title">
            <span className="stage__kicker">Haute-Savoie{site ? ` · ${Math.round(site.frame.y)} m` : ''}</span>
            <b>{view === 'lane' ? `Couloir ${lane}` : VIEWS.find(v => v.id === view)?.label}</b>
          </div>
          <div className="stage__mode">
            <button type="button" className={`chip${!night ? ' is-on' : ''}`} onClick={() => setNight(false)}>Jour</button>
            <button type="button" className={`chip${night ? ' is-on' : ''}`} onClick={() => setNight(true)}>Nuit</button>
            <span ref={fps} className="stage__fps" aria-hidden="true" />
          </div>
        </div>
        {view === 'lane' && (
          <div className="stage__lane">
            <button type="button" className="chip" aria-label="Couloir précédent" onClick={() => pick(lane > 1 ? lane - 1 : LANES)}>‹</button>
            <button type="button" className="chip is-on" onClick={fire}>Tirer 5 balles</button>
            <button type="button" className="chip" aria-label="Couloir suivant" onClick={() => pick(lane < LANES ? lane + 1 : 1)}>›</button>
            {hits && <span className="stage__verdict" role="status">{verdict(hits)}</span>}
          </div>
        )}
        <div className="stage__views" role="group" aria-label="Points de vue">
          {VIEWS.map(v => (
            <button key={v.id} type="button" className={`chip${view === v.id ? ' is-on' : ''}`} onClick={() => go(v.id)}>{v.label}</button>
          ))}
        </div>
      </div>
      <p className="note">
        Glissez pour tourner, molette pour zoomer, clic droit (ou deux doigts) pour vous déplacer.
        Cliquez sur un couloir du pas de tir pour prendre la place du tireur.
      </p>
      <p className="note">
        Le relief, les forêts, les routes et les bâtiments du village sont réels (tuiles d'altitude publiques, © contributeurs
        OpenStreetMap). Le stade est reconstitué aux dimensions réglementaires (30 couloirs, cibles à 50 m, anneau de 150 m)
        à l'emplacement du pas de tir : les tribunes y sont provisoires, leur disposition et le tracé de la boucle sont indicatifs.
      </p>
    </div>
  );
}

function verdict(bout: boolean[]): string {
  const missed = bout.filter(h => !h).length;
  return missed === 0 ? 'Sans faute' : `${missed} faute${missed > 1 ? 's' : ''} : ${missed} tour${missed > 1 ? 's' : ''} de pénalité`;
}
