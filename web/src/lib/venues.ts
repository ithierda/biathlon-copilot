// Where each World Cup stadium is. Coordinates from OpenStreetMap (© OpenStreetMap contributors,
// ODbL), looked up by stadium name; keyed by the stage name the IBU uses.
export const VENUES: Record<string, { lat: number; lon: number; stadium: string }> = {
  'Kontiolahti': { lat: 62.71977, lon: 29.81511, stadium: 'Kontiolahden ampumahiihtokeskus' },
  'Hochfilzen': { lat: 47.47574, lon: 12.63887, stadium: 'Biathlon Hochfilzen' },
  'Le Grand Bornand': { lat: 45.94082, lon: 6.43176, stadium: 'Stade Sylvie-Becaert' },
  'Pokljuka': { lat: 46.34544, lon: 13.92321, stadium: 'Rudno polje' },
  'Ruhpolding': { lat: 47.715, lon: 12.64786, stadium: 'Chiemgau Arena' },
  'Antholz-Anterselva': { lat: 46.88442, lon: 12.15364, stadium: 'Südtirol Arena' },
  'Nove Mesto na Morave': { lat: 49.57714, lon: 16.05364, stadium: 'Vysočina Arena' },
  'Otepaa': { lat: 58.05266, lon: 26.5028, stadium: 'Tehvandi staadion' },
  'Oberhof': { lat: 50.70739, lon: 10.69482, stadium: 'Arena am Rennsteig' },
  'Oestersund': { lat: 63.19121, lon: 14.66022, stadium: 'Östersunds skidstadion' },
  'Oslo Holmenkollen': { lat: 59.96497, lon: 10.67251, stadium: 'Holmenkollen nasjonalanlegg' },
};

/** Stadiums that can be visited in 3D (/stade/<slug>, data in public/geo/scene/), keyed by the stage name the IBU uses.
 *  `region`: shown above the view. */
export const SCENES: Record<string, { slug: string; region: string }> = {
  'Le Grand Bornand': { slug: 'le-grand-bornand', region: 'Haute-Savoie' },
  'Hochfilzen': { slug: 'hochfilzen', region: 'Tyrol, Autriche' },
  'Pokljuka': { slug: 'pokljuka', region: 'Haute-Carniole, Slovénie' },
  'Ruhpolding': { slug: 'ruhpolding', region: 'Bavière, Allemagne' },
  'Antholz-Anterselva': { slug: 'antholz-anterselva', region: 'Tyrol du Sud, Italie' },
  'Nove Mesto na Morave': { slug: 'nove-mesto-na-morave', region: 'Vysočina, Tchéquie' },
  'Otepaa': { slug: 'otepaa', region: 'Valga, Estonie' },
  'Oberhof': { slug: 'oberhof', region: 'Thuringe, Allemagne' },
  'Oestersund': { slug: 'oestersund', region: 'Jämtland, Suède' },
  'Oslo Holmenkollen': { slug: 'oslo-holmenkollen', region: 'Oslo, Norvège' },
  'Kontiolahti': { slug: 'kontiolahti', region: 'Carélie du Nord, Finlande' },
};
/** Venues whose scene files are built (public/geo/scene/); the others wait for their survey. */
const BUILT = new Set(['le-grand-bornand', 'hochfilzen', 'ruhpolding', 'antholz-anterselva', 'otepaa', 'oberhof', 'oestersund', 'oslo-holmenkollen', 'nove-mesto-na-morave', 'pokljuka', 'kontiolahti']);
export const stadium3d = (stage: string): string | null =>
  (SCENES[stage] && BUILT.has(SCENES[stage].slug) ? `/stade/${SCENES[stage].slug}` : null);
export const sceneBySlug = (slug: string) => {
  const name = Object.keys(SCENES).find(k => SCENES[k].slug === slug);
  return name && BUILT.has(slug) ? { name, ...SCENES[name], ...VENUES[name] } : null;
};
