// The site's signature: biathlon targets. A hit flips the black target to white,
// exactly like the real ones on the range.

export function Targets({ hits, position, compact = false }: {
  hits: string | null; position?: string; compact?: boolean;
}) {
  if (!hits) return <span className="targets targets--unknown">—</span>;
  const label = `${position === 'S' ? 'Debout' : position === 'P' ? 'Couché' : 'Tir'} : ` +
    `${[...hits].filter(h => h === '1').length}/5`;
  return (
    <span className={`targets${compact ? ' targets--compact' : ''}`} role="img" aria-label={label} title={label}>
      {[...hits].map((h, i) => (
        <span key={i} className={`target ${h === '1' ? 'target--hit' : 'target--miss'}`} />
      ))}
    </span>
  );
}
