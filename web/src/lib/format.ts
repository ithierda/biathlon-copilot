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
  return `${f(start, { day: 'numeric' })} – ${f(end, { day: 'numeric', month: 'short' })}`;
};

/** 1212.6 -> "20:12.6", 4277.9 -> "1:11:17.9" */
export function raceTime(s: number | null): string {
  if (s == null) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const ss = sec.toFixed(1).padStart(4, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function behind(s: number | null): string {
  if (s == null) return '';
  if (s === 0) return '';
  return `+${s < 60 ? s.toFixed(1) : raceTime(s)}`;
}

/** "VITTOZZI Lisa" -> "Lisa Vittozzi" */
export function displayName(raw: string, team = false): string {
  if (team) return raw.charAt(0) + raw.slice(1).toLowerCase();
  const parts = raw.split(' ');
  const family = parts.filter(p => p === p.toUpperCase() && /[A-Z]/.test(p));
  const given = parts.filter(p => !family.includes(p));
  const cap = (w: string) => w.split('-').map(x => x.charAt(0) + x.slice(1).toLowerCase()).join('-');
  return [...given, ...family.map(cap)].join(' ');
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

// IOC -> ISO 3166 alpha-2 for flag emoji (biathlon nations)
const IOC: Record<string, string> = {
  FRA: 'FR', NOR: 'NO', GER: 'DE', SWE: 'SE', ITA: 'IT', AUT: 'AT', SUI: 'CH', FIN: 'FI',
  CZE: 'CZ', SVK: 'SK', SLO: 'SI', POL: 'PL', USA: 'US', CAN: 'CA', EST: 'EE', LAT: 'LV',
  LTU: 'LT', UKR: 'UA', BLR: 'BY', RUS: 'RU', KAZ: 'KZ', CHN: 'CN', JPN: 'JP', KOR: 'KR',
  BUL: 'BG', ROU: 'RO', BEL: 'BE', NED: 'NL', GBR: 'GB', AUS: 'AU', CRO: 'HR', SRB: 'RS',
  MDA: 'MD', GRL: 'GL', ESP: 'ES', DEN: 'DK', HUN: 'HU', GRE: 'GR', MGL: 'MN', IRL: 'IE',
  ISL: 'IS', SLE: 'SL', BRA: 'BR', ARG: 'AR', CHI: 'CL', TUR: 'TR', ISR: 'IL', NZL: 'NZ',
};

export function flag(ioc: string): string {
  const iso = IOC[ioc];
  if (!iso) return '';
  return String.fromCodePoint(...[...iso].map(c => 0x1f1a5 + c.charCodeAt(0)));
}

export const NAT_FR: Record<string, string> = {
  FRA: 'France', NOR: 'Norvège', GER: 'Allemagne', SWE: 'Suède', ITA: 'Italie', AUT: 'Autriche',
  SUI: 'Suisse', FIN: 'Finlande', CZE: 'Tchéquie', SLO: 'Slovénie', POL: 'Pologne', USA: 'États-Unis',
  CAN: 'Canada', EST: 'Estonie', SVK: 'Slovaquie',
};

/** 0.4728 -> "47 %", 0.004 -> "<1 %" */
export function pct(p: number): string {
  if (p <= 0) return '0 %';
  if (p < 0.01) return '<1 %';
  if (p > 0.99) return '>99 %';
  return `${Math.round(p * 100)} %`;
}

export const season = (s: string) => `20${s.slice(0, 2)}-${s.slice(2)}`;
