import { NavLink, Outlet } from 'react-router-dom';

const LINKS = [
  { to: '/', label: 'Accueil', icon: 'M3 11l9-7 9 7v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z' },
  { to: '/calendrier', label: 'Calendrier', icon: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4' },
  { to: '/pronostics', label: 'Pronostics', icon: 'M4 19h16M7 15l3-4 3 2 4-6' },
  { to: '/et-si', label: 'Et si… ?', icon: 'M12 3a9 9 0 100 18 9 9 0 000-18zm0 4v6m0 3v.5' },
  { to: '/athletes', label: 'Athlètes', icon: 'M12 12a4 4 0 100-8 4 4 0 000 8zm-7 9a7 7 0 0114 0' },
  { to: '/chat', label: 'Chat', icon: 'M4 5h16v11H9l-5 4z' },
];

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="logo">
      <svg viewBox="0 0 120 24" height="18" aria-hidden="true">
        {[0, 1, 2, 3, 4].map(i => (
          <circle key={i} cx={12 + i * 24} cy="12" r="9"
            fill={i === 4 ? 'var(--accent)' : 'currentColor'} opacity={i === 4 ? 1 : 0.92} />
        ))}
      </svg>
      <span className="logo__text">Biathlon<b>Copilot</b></span>
    </span>
  );
}

export function Layout() {
  return (
    <div className="app">
      <header className="topbar">
        <NavLink to="/" className="topbar__brand" aria-label="Accueil"><Logo /></NavLink>
        <nav className="topnav" aria-label="Navigation principale">
          {LINKS.map(l => (
            <NavLink key={l.to} to={l.to} end={l.to === '/'} className="topnav__link">{l.label}</NavLink>
          ))}
          <NavLink to="/sous-le-capot" className="topnav__link topnav__link--muted">Sous le capot</NavLink>
        </nav>
      </header>
      <main className="main"><Outlet /></main>
      <footer className="footer">
        <p>Données : IBU (biathlonresults.com), conditions extraites des PDF officiels.
          Projet indépendant, sans lien avec l'IBU. <NavLink to="/sous-le-capot">Comment ça marche</NavLink></p>
      </footer>
      <nav className="tabbar" aria-label="Navigation">
        {LINKS.slice(0, 5).map(l => (
          <NavLink key={l.to} to={l.to} end={l.to === '/'} className="tabbar__link">
            <Icon d={l.icon} /><span>{l.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
