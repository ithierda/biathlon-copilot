import { useEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Meta, useJson } from '../lib/data';
import { clock, dayParis } from '../lib/format';

// Five destinations, the same on every screen size.
const LINKS = [
  { to: '/', label: 'Saison' },
  { to: '/pronostics', label: 'Pronostics' },
  { to: '/et-si', label: 'Et si' },
  { to: '/athletes', label: 'Athlètes' },
  { to: '/sous-le-capot', label: 'Sous le capot' },
];

export function Logo() {
  return (
    <span className="logo">
      <svg viewBox="0 0 34 20" width="34" height="20" aria-hidden="true">
        <path d="M2 17 C6 1, 12 1, 17 17 C22 1, 28 1, 32 17" className="logo__loops" />
        <rect x="14" y="14" width="6" height="3" className="logo__stop" />
      </svg>
      Biathlon Copilot
    </span>
  );
}

/** Jump to #anchors after navigation (the season profile links to a stage of the calendar). */
function useHashScroll() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) { window.scrollTo(0, 0); return; }
    const t = setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView(), 80);
    return () => clearTimeout(t);
  }, [pathname, hash]);
}

export function Layout() {
  const { data: meta } = useJson<Meta>('meta.json');
  const { pathname } = useLocation();
  useHashScroll();
  const season = pathname === '/' || pathname.startsWith('/calendrier') || pathname.startsWith('/course');
  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar__in">
          <NavLink to="/" className="topbar__brand" aria-label="Biathlon Copilot, accueil"><Logo /></NavLink>
          <nav className="topnav" aria-label="Navigation principale">
            {LINKS.map(l => (
              <NavLink key={l.to} to={l.to} end={l.to === '/'}
                className={({ isActive }) => `topnav__link${isActive || (l.to === '/' && season) ? ' is-active' : ''}`}>
                {l.label}
              </NavLink>
            ))}
          </nav>
          {meta && (
            <p className="topbar__fresh">
              Données du {dayParis(meta.generated_at, { weekday: undefined, month: 'short' })}, {clock(meta.generated_at)}
            </p>
          )}
        </div>
      </header>
      <main className="main"><Outlet /></main>
      <footer className="footer">
        <p>Données : IBU (biathlonresults.com), conditions extraites des PDF officiels.
          Projet indépendant, sans lien avec l'IBU. <NavLink to="/sous-le-capot">Comment ça marche</NavLink></p>
      </footer>
    </div>
  );
}
