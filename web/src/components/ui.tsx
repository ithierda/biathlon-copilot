// Small shared pieces of the "Relevé" identity: ruled section heads, arrow links, bars.
import { ReactNode } from 'react';
import { Link } from 'react-router-dom';

export function Head({ title, aside, level = 2 }: { title: ReactNode; aside?: ReactNode; level?: 2 | 3 }) {
  const H = level === 2 ? 'h2' : 'h3';
  return (
    <div className="head">
      <H className="head__title">{title}</H>
      {aside && <p className="head__aside">{aside}</p>}
    </div>
  );
}

/** A link that goes somewhere: underlined text and an arrow. `strong` is the one filled action. */
export function Go({ to, children, strong = false }: { to: string; children: ReactNode; strong?: boolean }) {
  return strong
    ? <Link to={to} className="go go--strong"><span>{children}</span><span aria-hidden="true">→</span></Link>
    : <Link to={to} className="go">{children}<span aria-hidden="true">→</span></Link>;
}

export function Who({ name, nat, strong = false, to }: { name: string; nat?: string; strong?: boolean; to?: string }) {
  const body = <>{name}{nat && <span className="who__nat">{nat}</span>}</>;
  return to
    ? <Link to={to} className={`who who--link${strong ? ' who--strong' : ''}`}>{body}</Link>
    : <span className={`who${strong ? ' who--strong' : ''}`}>{body}</span>;
}

/** Share of `scale`, drawn as a ruled bar. The number is always printed next to it. */
export function Bar({ p, scale, first = false }: { p: number; scale: number; first?: boolean }) {
  return (
    <span className={`bar${first ? ' bar--first' : ''}`} aria-hidden="true">
      <span style={{ width: `${Math.min(100, (p / (scale || 1)) * 100)}%` }} />
    </span>
  );
}

export function PageHead({ crumbs, kicker, title, when, note }: {
  crumbs?: { to?: string; label: string }[]; kicker?: ReactNode; title: ReactNode; when?: ReactNode; note?: ReactNode;
}) {
  return (
    <header className="pagehead">
      {crumbs && (
        <nav aria-label="Fil d'Ariane" className="crumbs">
          {crumbs.map((c, i) => (
            <span key={i}>{i > 0 && ' / '}{c.to ? <Link to={c.to}>{c.label}</Link> : c.label}</span>
          ))}
        </nav>
      )}
      <div className="pagehead__row">
        <div>
          {kicker && <p className="pagehead__kicker">{kicker}</p>}
          <h1 className="pagehead__title">{title}</h1>
        </div>
        {(when || note) && (
          <div className="pagehead__when">
            {when && <p className="pagehead__date">{when}</p>}
            {note && <p className="pagehead__note">{note}</p>}
          </div>
        )}
      </div>
    </header>
  );
}
