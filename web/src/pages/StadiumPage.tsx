import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { PageHead } from '../components/ui';
import { venue } from '../lib/format';
import { sceneBySlug } from '../lib/venues';
import { StadiumScene, Status, View } from '../stadium/Scene';
import { Stadium } from '../stadium/stadium';
import { LANES, Site, loadSite } from '../stadium/site';

const VIEWS: { id: View; label: string }[] = [
  { id: 'overview', label: "Vue d'ensemble" },
  { id: 'follow', label: 'Suivre la piste' },
  { id: 'walk', label: 'Se promener' },
  { id: 'range', label: 'Pas de tir' },
  { id: 'lane', label: 'Dans un couloir' },
  { id: 'penalty', label: 'Anneau de pénalité' },
  { id: 'stand', label: 'Depuis la tribune' },
];
const SPEEDS = [{ label: 'Allure de course', ms: 7 }, { label: '× 3', ms: 21 }, { label: '× 8', ms: 56 }];
const HIT_RATE = 0.85;   // roughly the World Cup average on a shooting bout

export function StadiumPage() {
  const { slug = '' } = useParams();
  const scene = sceneBySlug(slug);
  return scene ? <Venue key={slug} scene={scene} /> : <p className="empty">Ce stade n'a pas encore de scène en 3D.</p>;
}

function Venue({ scene }: { scene: NonNullable<ReturnType<typeof sceneBySlug>> }) {
  const place = venue(scene.name), arena = scene.stadium;
  const [site, setSite] = useState<Site | null>(null);
  const [failed, setFailed] = useState(false);
  const [night, setNight] = useState(false);
  const [view, setView] = useState<View>('overview');
  const [lane, setLane] = useState(15);
  const [hits, setHits] = useState<boolean[] | null>(null);
  const stadium = useRef<Stadium | null>(null);
  const fps = useRef<HTMLSpanElement>(null);
  const where = useRef<HTMLSpanElement>(null);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(SPEEDS[1].ms);
  const timers = useRef<number[]>([]);
  const step = useRef(0);   // the on-screen walk buttons, for touch screens

  useEffect(() => { loadSite(scene.slug).then(setSite, () => setFailed(true)); }, [scene.slug]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const onFps = useCallback((n: number, info: Status) => {
    if (fps.current) fps.current.textContent = `${n} images/s`;
    if (where.current) where.current.textContent = `${info.km.toFixed(2).replace('.', ',')} km sur ${info.lapKm.toFixed(1).replace('.', ',')} · ${Math.round(info.altitude)} m`;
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
    stadium.current?.screen(`COULOIR ${n}`, `${arena} · 50 m`);
  }, [arena]);
  const go = (v: View) => {
    clear(lane);
    setView(v);
    if (v === 'follow') setPlaying(true);
    if (v === 'lane') stadium.current?.screen(`COULOIR ${lane}`, `${arena} · 50 m`);
    else stadium.current?.screen(place.toUpperCase(), `${arena} · 30 couloirs · 50 m`);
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
        title={`${place}, le stade en 3D`} when={arena}
        note="Relief réel, boucle officielle, pas de tir à 30 couloirs, anneau de pénalité et tribunes : promenez-vous." />
      <div className={`stage${night ? ' is-night' : ''}`}>
        {site ? <StadiumScene site={site} night={night} view={view} lane={lane} ride={{ playing, speed }} step={step} onPick={pick} onFps={onFps} stadiumRef={stadium} />
          : <div className="skeleton stage__wait" />}
        <div className="stage__top">
          <div className="stage__title">
            <span className="stage__kicker">{scene.region}{site ? ` · ${Math.round(site.frame.y)} m` : ''}</span>
            <b>{view === 'lane' ? `Couloir ${lane}` : VIEWS.find(v => v.id === view)?.label}</b>
          </div>
          <div className="stage__mode">
            <button type="button" className={`chip${!night ? ' is-on' : ''}`} onClick={() => setNight(false)}>Jour</button>
            <button type="button" className={`chip${night ? ' is-on' : ''}`} onClick={() => setNight(true)}>Nuit</button>
            <span ref={fps} className="stage__fps" aria-hidden="true" />
          </div>
        </div>
        <div className="stage__bottom">
        {view === 'lane' && (
          <div className="stage__lane">
            <button type="button" className="chip" aria-label="Couloir précédent" onClick={() => pick(lane > 1 ? lane - 1 : LANES)}>‹</button>
            <button type="button" className="chip is-on" onClick={fire}>Tirer 5 balles</button>
            <button type="button" className="chip" aria-label="Couloir suivant" onClick={() => pick(lane < LANES ? lane + 1 : 1)}>›</button>
            {hits && <span className="stage__verdict" role="status">{verdict(hits)}</span>}
          </div>
        )}
        {view === 'follow' && (
          <div className="stage__lane">
            <button type="button" className="chip is-on" onClick={() => setPlaying(p => !p)}>{playing ? 'Pause' : 'Reprendre'}</button>
            {SPEEDS.map(v => (
              <button key={v.ms} type="button" className={`chip${speed === v.ms ? ' is-on' : ''}`} onClick={() => setSpeed(v.ms)}>{v.label}</button>
            ))}
            <span ref={where} className="stage__verdict stage__where" role="status" />
          </div>
        )}
        {view === 'walk' && (
          <div className="stage__lane">
            {([[1, 'Avancer'], [-1, 'Reculer']] as const).map(([dir, label]) => (
              <button key={dir} type="button" className="chip"
                onPointerDown={() => { step.current = dir; }} onPointerUp={() => { step.current = 0; }}
                onPointerLeave={() => { step.current = 0; }} onPointerCancel={() => { step.current = 0; }}>{label}</button>
            ))}
            <span className="stage__verdict stage__where">Z Q S D ou flèches · Maj pour courir · glisser pour regarder</span>
          </div>
        )}
        <div className="stage__views" role="group" aria-label="Points de vue">
          {VIEWS.map(v => (
            <button key={v.id} type="button" className={`chip${view === v.id ? ' is-on' : ''}`} onClick={() => go(v.id)}>{v.label}</button>
          ))}
        </div>
        </div>
      </div>
      <p className="note">
        Glissez pour tourner, molette pour zoomer, clic droit (ou deux doigts) pour vous déplacer.
        Cliquez sur un couloir du pas de tir pour prendre la place du tireur. « Suivre la piste » parcourt toute la boucle :
        mettez en pause pour regarder autour de vous. « Se promener » vous pose à pied là où vous êtes sur la piste :
        Z Q S D ou les flèches pour marcher, Maj pour courir, glisser pour regarder ; on ne traverse ni les chalets ni les
        arbres.
      </p>
      {site?.meta.credits ? (
        <p className="note">
          Le relief, les arbres, les routes et les bâtiments sont réels : {site.meta.credits.relief} ; {site.meta.credits.trees} ;
          tracés © contributeurs OpenStreetMap. {site.meta.credits.course} {site.meta.credits.stadium}
        </p>
      ) : (
        <p className="note">
          Le relief, les arbres, les routes et les bâtiments du village sont réels : relief mesuré par laser (IGN, LiDAR HD,
          maille de 2 m autour de la boucle), un sapin par arbre mesuré près de la piste, hauteur réelle des bâtiments,
          tracés © contributeurs OpenStreetMap. La boucle est celle de 3,3 km du plan de l'organisateur (édition 2021), relevée à la main, à quelques
          mètres près. Le stade suit le plan officiel (pas de tir à 30 couloirs, cibles à 50 m, anneau de 150 m, tribunes) ;
          les détails des installations provisoires sont reconstitués.
        </p>
      )}
    </div>
  );
}

function verdict(bout: boolean[]): string {
  const missed = bout.filter(h => !h).length;
  return missed === 0 ? 'Sans faute' : `${missed} faute${missed > 1 ? 's' : ''} : ${missed} tour${missed > 1 ? 's' : ''} de pénalité`;
}
