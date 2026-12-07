// Five targets per bout. A hit is a solid disc, a miss is an empty red ring:
// shape and colour both carry the information.

export function Targets({ hits, position }: { hits: string | null; position?: string }) {
  if (!hits) return <span className="targets targets--unknown">—</span>;
  const label = `${position === 'S' ? 'Debout' : position === 'P' ? 'Couché' : 'Tir'} : ` +
    `${[...hits].filter(h => h === '1').length}/5`;
  return (
    <span className="targets" role="img" aria-label={label} title={label}>
      {[...hits].map((h, i) => (
        <span key={i} className={`target ${h === '1' ? 'target--hit' : 'target--miss'}`} />
      ))}
    </span>
  );
}

export function TargetLegend() {
  return (
    <span className="legend">
      <span><span className="target target--hit" />touchée</span>
      <span><span className="target target--miss" />manquée</span>
    </span>
  );
}
