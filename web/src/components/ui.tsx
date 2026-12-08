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

/** Where a competitor finishes 8 times out of 10 (thick line) and the median rank (red mark). */
export function Interval({ a, n }: { a: { rank_p10: number; rank_p90: number; rank_median: number }; n: number }) {
  const W = 190, x = (r: number) => ((Math.min(r, n) - 1) / Math.max(1, n - 1)) * W;
  const label = `Entre ${a.rank_p10.toFixed(0)}e et ${a.rank_p90.toFixed(0)}e, médiane ${a.rank_median.toFixed(0)}e`;
  return (
    <svg className="interval" viewBox={`0 0 ${W} 16`} role="img" aria-label={label}>
      <title>{label}</title>
      <line x1="0" y1="8" x2={W} y2="8" className="interval__axis" />
      <line x1={x(a.rank_p10)} y1="8" x2={x(a.rank_p90)} y2="8" className="interval__span" />
      <rect x={x(a.rank_median) - 2} y="1" width="4" height="14" className="interval__median" />
    </svg>
  );
}
