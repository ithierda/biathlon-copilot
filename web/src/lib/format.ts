// French formatting helpers. All times are shown in Paris time.
const TZ = 'Europe/Paris';

export const hourParis = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })
    .format(new Date(iso)).replace(':', ' h ');

export const dayParis = (iso: string, opts: Intl.DateTimeFormatOptions = {}) =>
  new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', ...opts })
    .format(new Date(iso));

export const dayKey = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(iso)); // YYYY-MM-DD

export const stageDates = (start: string, end: string) => {
  const f = (d: string, o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', ...o }).format(new Date(`${d}T12:00:00Z`));
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  return `${f(start, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' })} – ${f(end, { day: 'numeric', month: 'short' })}`;
};

/** 1212.6 -> "20:12,6", 4277.9 -> "1:11:17,9" */
export function raceTime(s: number | null): string {
  if (s == null) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const ss = sec.toFixed(1).padStart(4, '0').replace('.', ',');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function behind(s: number | null): string {
  if (s == null) return '';
  if (s === 0) return '';
  return `+${s < 60 ? s.toFixed(1).replace('.', ',') : raceTime(s)}`;
}

// The IBU feed is ASCII-only: restore the few spellings fans expect.
// Same list as SPELLING in pipeline/copilot/agents/narrator.py.
const ASCII: Record<string, string> = {
  OEBERG: 'Öberg', LAEGREID: 'Lægreid', STROEMSHEIM: 'Strømsheim', SOERUM: 'Sørum', KUEHN: 'Kühn',
};
const GIVEN: Record<string, string> = { Oceane: 'Océane', Emilien: 'Émilien', Smoerdal: 'Smørdal' };
const VENUE: Record<string, string> = {
  Oestersund: 'Östersund', Otepaa: 'Otepää', 'Nove Mesto na Morave': 'Nové Město',
  'Le Grand Bornand': 'Le Grand-Bornand', 'Antholz-Anterselva': 'Antholz', 'Oslo Holmenkollen': 'Oslo',
};
/** Same fix inside a sentence written by the narrator ("Elvira Oeberg (SWE) est…"). */
export const fixNames = (text: string) =>
  Object.entries(GIVEN).reduce((t, [k, v]) => t.replaceAll(k, v),
    Object.entries(ASCII).reduce((t, [k, v]) => t.replaceAll(k.charAt(0) + k.slice(1).toLowerCase(), v), text));
export const venue = (name: string) => VENUE[name] ?? name;

/** "VITTOZZI Lisa" -> "Lisa Vittozzi" */
export function displayName(raw: string, team = false): string {
  if (team) return raw.charAt(0) + raw.slice(1).toLowerCase();
  const parts = raw.split(' ');
  const family = parts.filter(p => p === p.toUpperCase() && /[A-Z]/.test(p));
  const given = parts.filter(p => !family.includes(p));
  const cap = (w: string) => ASCII[w] ?? w.split('-').map(x => x.charAt(0) + x.slice(1).toLowerCase()).join('-');
  return [...given.map(g => GIVEN[g] ?? g), ...family.map(cap)].join(' ');
}

export function countdown(iso: string, now = Date.now()): string {
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return 'en cours';
  const d = Math.floor(ms / 86400000), h = Math.floor((ms % 86400000) / 3600000),
    m = Math.floor((ms % 3600000) / 60000);
  if (d > 0) return `dans ${d} j ${h} h`;
  if (h > 0) return `dans ${h} h ${String(m).padStart(2, '0')}`;
  return `dans ${m} min`;
}

export const NAT_FR: Record<string, string> = {
  FRA: 'France', NOR: 'Norvège', GER: 'Allemagne', SWE: 'Suède', ITA: 'Italie', AUT: 'Autriche',
  SUI: 'Suisse', FIN: 'Finlande', CZE: 'Tchéquie', SLO: 'Slovénie', POL: 'Pologne', USA: 'États-Unis',
  CAN: 'Canada', EST: 'Estonie', SVK: 'Slovaquie', UKR: 'Ukraine', BEL: 'Belgique', BUL: 'Bulgarie',
  LAT: 'Lettonie', LTU: 'Lituanie', ROU: 'Roumanie', KAZ: 'Kazakhstan', JPN: 'Japon', CHN: 'Chine',
  AUS: 'Australie', CRO: 'Croatie', DEN: 'Danemark', GBR: 'Grande-Bretagne', GRL: 'Groenland',
  KOR: 'Corée du Sud', MDA: 'Moldavie',
};

/** Relay teams come in English from the feed ("NORWAY"): use the nation code instead. */
export const teamName = (raw: string, nat: string) => NAT_FR[nat] ?? displayName(raw, true);

/** Shooting order by discipline: P = prone, S = standing. Relays are drawn differently. */
const STOPS: Record<string, string> = { SP: 'PS', PU: 'PPSS', MS: 'PPSS', IN: 'PSPS', SI: 'PSPS' };
export const stopsOf = (discipline: string): string | null => STOPS[discipline] ?? null;
export const isTeam = (discipline: string) => discipline === 'RL' || discipline === 'SR';

/** "Sprint 7,5 km femmes" -> 7.5 */
export function distanceKm(label: string): number | null {
  const m = /(\d+(?:,\d+)?) km/.exec(label);
  return m ? parseFloat(m[1].replace(',', '.')) : null;
}

export const fr1 = (x: number) => x.toFixed(1).replace('.', ',');

export const shortDay = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'short', day: 'numeric' }).format(new Date(iso));
export const clock = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/** 0.4728 -> "47 %", 0.004 -> "<1 %" */
export function pct(p: number): string {
  if (p <= 0) return '0 %';
  if (p < 0.01) return '<1 %';
  if (p > 0.99) return '>99 %';
  return `${Math.round(p * 100)} %`;
}

export const season = (s: string) => `20${s.slice(0, 2)}-${s.slice(2)}`;

/** 1 -> "1re" / "1er", 12 -> "12e" */
export const ord = (n: number, female: boolean) => (n === 1 ? (female ? '1re' : '1er') : `${n}e`);

/** -2.95 -> "−3,0", 1.2 -> "+1,2" (typographic minus) */
export const signed = (x: number, digits = 1) =>
  `${x < 0 ? '−' : x > 0 ? '+' : ''}${Math.abs(x).toFixed(digits).replace('.', ',')}`;
