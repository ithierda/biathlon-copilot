import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import maplibregl, { Map as GlMap, Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Calendar, Stage, useJson } from '../lib/data';
import { clock, dayParis, season, shortDay, venue } from '../lib/format';
import { VENUES, stadium3d } from '../lib/venues';
import { Go, Head, PageHead } from '../components/ui';

// Free services, no key: OpenFreeMap for the base map, public elevation tiles for the relief.
const STYLE = 'https://tiles.openfreemap.org/styles/positron';
const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const ORBIT_DEG_PER_S = 6;

type Spot = { stage: Stage; n: number; lat: number; lon: number; stadium: string };

export function MapPage() {
  const cal = useJson<Calendar>('calendar.json');
  const spots = useMemo<Spot[]>(() => (cal.data?.stages ?? []).flatMap((stage, i) => {
    const v = VENUES[stage.name];
    return v ? [{ stage, n: i + 1, ...v }] : [];
  }), [cal.data]);
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<GlMap | null>(null);
  const markers = useRef<Map<string, Marker>>(new Map());
  const spin = useRef(0);
  const [ready, setReady] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [relief, setRelief] = useState(false);
  const now = Date.now();
  const current = spots.find(s => new Date(`${s.stage.end}T23:59:59Z`).getTime() >= now)?.stage.id;
  const sel = spots.find(s => s.stage.id === picked);

  // ---- the map, once ----
  useEffect(() => {
    if (!box.current || map.current || spots.length === 0) return;
    const m = new maplibregl.Map({
      container: box.current, style: STYLE, center: [16, 55], zoom: 3.2, maxPitch: 75,
      attributionControl: { compact: true },
    });
    map.current = m;
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
    m.on('load', () => {
      m.addSource('dem', { type: 'raster-dem', tiles: [DEM], encoding: 'terrarium', tileSize: 256, maxzoom: 14,
        attribution: 'Relief : Mapzen, données publiques' });
      m.addSource('shade', { type: 'raster-dem', tiles: [DEM], encoding: 'terrarium', tileSize: 256, maxzoom: 14 });
      m.addLayer({ id: 'hillshade', type: 'hillshade', source: 'shade',
        paint: { 'hillshade-shadow-color': '#12312A', 'hillshade-exaggeration': 0.35 } });
      // the season's journey, stage after stage
      m.addSource('tour', { type: 'geojson', data: { type: 'Feature', properties: {},
        geometry: { type: 'LineString', coordinates: spots.map(s => [s.lon, s.lat]) } } });
      m.addLayer({ id: 'tour', type: 'line', source: 'tour',
        paint: { 'line-color': '#12312A', 'line-width': 1.4, 'line-dasharray': [2, 2], 'line-opacity': 0.7 } });
      // nordic trails and shooting ranges around each stadium (scripts/venue_trails.py)
      m.addSource('trails', { type: 'geojson', data: '/geo/trails.json' });
      m.addLayer({ id: 'trails', type: 'line', source: 'trails', minzoom: 9, filter: ['==', ['get', 'kind'], 'trail'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#12312A', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 14, 3.5] } });
      m.addLayer({ id: 'ranges', type: 'fill', source: 'trails', minzoom: 9, filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': '#B8341C', 'fill-opacity': 0.85 } });
      m.addLayer({ id: 'ranges-line', type: 'line', source: 'trails', minzoom: 9,
        filter: ['all', ['==', ['get', 'kind'], 'range'], ['==', ['geometry-type'], 'LineString']],
        paint: { 'line-color': '#B8341C', 'line-width': 4 } });
      m.fitBounds(bounds(spots), { padding: 60, duration: 0 });
      setReady(true);
    });
    spots.forEach(s => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'mapdot';
      el.textContent = String(s.n);
      el.setAttribute('aria-label', `Étape ${s.n}, ${venue(s.stage.name)}`);
      el.addEventListener('click', () => setPicked(s.stage.id));
      markers.current.set(s.stage.id, new maplibregl.Marker({ element: el }).setLngLat([s.lon, s.lat]).addTo(m));
    });
    const stop = () => cancelAnimationFrame(spin.current);
    const ro = new ResizeObserver(() => m.resize());   // the box gets its size after the styles load
    ro.observe(box.current);
    m.on('mousedown', stop); m.on('touchstart', stop); m.on('wheel', stop);
    return () => { stop(); ro.disconnect(); setReady(false); m.remove(); map.current = null; markers.current.clear(); };
  }, [spots]);

  // ---- markers follow the selection ----
  useEffect(() => {
    markers.current.forEach((mk, id) => {
      mk.getElement().classList.toggle('is-picked', id === picked);
      mk.getElement().classList.toggle('is-now', id === current);
    });
  }, [picked, current, ready]);

  // ---- camera: whole season, one stage flat, or one stage in relief with a slow orbit ----
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    cancelAnimationFrame(spin.current);
    if (!sel) {
      m.setTerrain(null);
      m.fitBounds(bounds(spots), { padding: 60, pitch: 0, bearing: 0, duration: 1400 });
      return;
    }
    m.setTerrain(relief ? { source: 'dem', exaggeration: 1.5 } : null);
    m.flyTo({ center: [sel.lon, sel.lat], zoom: relief ? 13.8 : 12.6, pitch: relief ? 66 : 0,
      bearing: relief ? m.getBearing() : 0, duration: 2600, essential: true });
    if (!relief || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let last = 0;
    const turn = (t: number) => {
      if (last) m.setBearing(m.getBearing() + ((t - last) / 1000) * ORBIT_DEG_PER_S);
      last = t;
      spin.current = requestAnimationFrame(turn);
    };
    m.once('moveend', () => { spin.current = requestAnimationFrame(turn); });
  }, [sel, relief, ready, spots]);

  if (cal.error) return <p className="empty">Calendrier indisponible.</p>;
  if (!cal.data) return <div className="skeleton" />;

  return (
    <div className="stack">
      <PageHead crumbs={[{ to: '/', label: 'Saison' }, { label: 'Carte' }]}
        title="La carte de la saison" when={`saison ${season(cal.data.season)}`}
        note={`${spots.length} étapes, de ${venue(spots[0]?.stage.name ?? '')} à ${venue(spots[spots.length - 1]?.stage.name ?? '')}`} />
      <div className="mapwrap">
        <ol className="maplist" aria-label="Étapes de la saison">
          <li>
            <button type="button" className={`maplist__item${!picked ? ' is-picked' : ''}`} onClick={() => { setPicked(null); setRelief(false); }}>
              <span className="maplist__n">∑</span><span><b>Toute la saison</b><span className="maplist__when">vue d'ensemble</span></span>
            </button>
          </li>
          {spots.map(s => (
            <li key={s.stage.id}>
              <button type="button" className={`maplist__item${picked === s.stage.id ? ' is-picked' : ''}`}
                onClick={() => setPicked(s.stage.id)}>
                <span className={`maplist__n${s.stage.id === current ? ' is-now' : ''}`}>{s.n}</span>
                <span><b>{venue(s.stage.name)}</b> <span className="who__nat">{s.stage.nat}</span>
                  <span className="maplist__when">{shortDay(`${s.stage.start}T12:00:00Z`)} – {shortDay(`${s.stage.end}T12:00:00Z`)}{s.stage.championship ? ', Mondiaux' : ''}</span></span>
              </button>
            </li>
          ))}
        </ol>
        <div className="mapbox">
          <div ref={box} className="mapbox__gl" />
          {sel && (
            <div className="mapbox__bar">
              <button type="button" className={`chip${!relief ? ' is-on' : ''}`} onClick={() => setRelief(false)}>À plat</button>
              <button type="button" className={`chip${relief ? ' is-on' : ''}`} onClick={() => setRelief(true)}>Survol en relief</button>
              {stadium3d(sel.stage.name) && <Link to={stadium3d(sel.stage.name)!} className="chip">Visiter le stade en 3D</Link>}
            </div>
          )}
        </div>
      </div>

      {sel ? (
        <section>
          <Head title={`${sel.n}. ${venue(sel.stage.name)}`}
            aside={<>{sel.stadium}{sel.stage.altitude ? `, ${sel.stage.altitude} m` : ''}
              {stadium3d(sel.stage.name) && <>{' · '}<Go to={stadium3d(sel.stage.name)!}>Le stade en 3D</Go></>}</>} />
          <div className="table-wrap">
            <table className="t t--roomy">
              <tbody>
                {sel.stage.races.map(r => (
                  <tr key={r.id}>
                    <td className="day" style={{ width: 110 }}>{dayParis(r.start, { weekday: 'short', month: 'short' })}</td>
                    <td className="mono" style={{ width: 70 }}>{clock(r.start)}</td>
                    <td><span className="race">{r.label}</span></td>
                    <td className="num">{r.final ? <Go to={`/course/${r.id}`}>Résultat</Go> : r.forecast ? <Go to={`/pronostics/${r.id}`}>Pronostic</Go> : <span className="muted">à venir</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <p className="note">
          Choisissez une étape dans la liste ou sur la carte, puis « Survol en relief » pour tourner autour du stade.
          La carte se déplace à la souris ou au doigt ; clic droit ou deux doigts pour l'incliner. <Link to="/calendrier">Tout le calendrier</Link>
        </p>
      )}
      <p className="note">
        Le pointillé relie les étapes dans l'ordre de la saison. Traits pleins : pistes de ski de fond autour du stade ;
        en rouge, le pas de tir. Ce sont les pistes du site, pas le tracé exact de chaque course.
        Le relief est exagéré de moitié pour se lire à l'écran.
        Fond de carte et pistes : OpenFreeMap, © OpenMapTiles, © contributeurs OpenStreetMap.
      </p>
    </div>
  );
}

function bounds(spots: Spot[]): [[number, number], [number, number]] {
  const lon = spots.map(s => s.lon), lat = spots.map(s => s.lat);
  return [[Math.min(...lon), Math.min(...lat)], [Math.max(...lon), Math.max(...lat)]];
}
