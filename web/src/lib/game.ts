// The game (D27): a small client for Supabase, over plain HTTP (no SDK).
// The page only ever holds the public key; every write goes through a SQL function
// that checks the player, the balance and the clock.
import { useCallback, useEffect, useState } from 'react';
import { displayName } from './format';

const BASE = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
/** False until the Supabase project exists: the page then shows the odds, without betting. */
export const gameReady = Boolean(BASE && KEY);

// ---- types (mirror supabase/migrations/*_game.sql) ----
export type Kind = 'win' | 'podium' | 'top10' | 'clean' | 'ahead' | 'nation_podium' | 'winner_clean' | 'margin_under';
export type Params = { a?: string; b?: string; nat?: string; s?: string };
export type Status = 'open' | 'won' | 'lost' | 'void';
export interface GameRace { race_id: string; label: string; discipline: string; category: string; start: string; status: string }
export interface Entry { race_id: string; ibu_id: string; name: string; nat: string }
export interface Market {
  id: string; race_id: string; kind: Kind; params: Params; label: string;
  p_model: number; odds: number; closes_at: string; status: Status;
}
export interface Bet {
  id: string; market_id: string; stake: number; odds: number; status: Status; payout: number | null; created_at: string;
  markets?: { label: string; race_id: string; kind: Kind; params: Params };
}
export interface Wallet { pseudo: string; balance: number; granted: number; staked: number }
export interface League { id: string; name: string; code: string; owner: string }
export interface Challenge {
  id: string; league_id: string; creator: string; race_id: string; kind: Kind; params: Params;
  closes_at: string; status: Status; challenge_entries?: { user_id: string; side: boolean; stake: number; payout: number | null }[];
}
export interface BoardRow { pseudo: string; profit: number; balance?: number; bets: number }

// ---- session ----
interface Session { access_token: string; refresh_token: string; expires_at: number; user_id: string }
const LS = 'jeu.session';

function save(s: Session | null) {
  if (s) localStorage.setItem(LS, JSON.stringify(s)); else localStorage.removeItem(LS);
  window.dispatchEvent(new Event('jeu-session'));
}
function load(): Session | null {
  try { return JSON.parse(localStorage.getItem(LS) ?? 'null'); } catch { return null; }
}
function userOf(token: string): string {
  try { return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub; } catch { return ''; }
}

/** After the e-mail link: Supabase comes back with the tokens in the URL hash. */
export function consumeRedirect(): string | null {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('error_description')) {
    history.replaceState(null, '', location.pathname + location.search);
    return h.get('error_description');
  }
  const at = h.get('access_token'), rt = h.get('refresh_token');
  if (at && rt) {
    save({ access_token: at, refresh_token: rt, user_id: userOf(at),
      expires_at: Date.now() / 1000 + Number(h.get('expires_in') ?? 3600) });
    history.replaceState(null, '', location.pathname + location.search);
  }
  return null;
}

async function token(): Promise<string | null> {
  const s = load();
  if (!s) return null;
  if (s.expires_at - 60 > Date.now() / 1000) return s.access_token;
  const r = await fetch(`${BASE}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST', headers: { apikey: KEY!, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: s.refresh_token }),
  });
  if (!r.ok) { save(null); return null; }
  const d = await r.json();
  save({ access_token: d.access_token, refresh_token: d.refresh_token, user_id: userOf(d.access_token),
    expires_at: Date.now() / 1000 + d.expires_in });
  return d.access_token;
}

export async function sendLink(email: string) {
  const back = `${location.origin}/jeu${location.search}`;
  const r = await fetch(`${BASE}/auth/v1/otp?redirect_to=${encodeURIComponent(back)}`, {
    method: 'POST', headers: { apikey: KEY!, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, create_user: true }),
  });
  if (!r.ok) throw new Error(frenchError((await r.json().catch(() => ({}))).msg ?? r.statusText));
}

export function signOut() { save(null); }

// ---- requests ----
const FR: [RegExp, string][] = [
  [/not enough coins \((\d+) left\)/, 'Pas assez de pièces : il vous en reste $1.'],
  [/closed/, 'Trop tard : le départ est donné.'],
  [/choose a pseudo/, "Choisissez d'abord un pseudo."],
  [/not signed in/, 'Connectez-vous pour jouer.'],
  [/no league with this code/, 'Aucune ligue avec ce code.'],
  [/not in this league/, "Vous n'êtes pas dans cette ligue."],
  [/already in this challenge/, 'Vous êtes déjà dans ce défi.'],
  [/duplicate key.*pseudo|profiles_pseudo_key/, 'Ce pseudo est déjà pris.'],
  [/pseudo_check|check constraint/, 'Pseudo : 3 à 20 caractères, lettres, chiffres, espace, point, tiret.'],
  [/rate limit|over_email_send_rate_limit/i, 'Trop de demandes : réessayez dans une minute.'],
  [/not in this race|two different|margin between|unknown kind|no athlete of/, 'Ce défi ne correspond pas à la course.'],
];
function frenchError(msg: string): string {
  for (const [re, fr] of FR) {
    const m = msg.match(re);
    if (m) return fr.replace('$1', m[1] ?? '');
  }
  return 'Une erreur est survenue. Réessayez.';
}

async function rest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const t = await token();
  const r = await fetch(`${BASE}${path}`, {
    ...init,
    // New Supabase keys (sb_publishable_…) are not JWTs: send Authorization only for a signed-in player
    headers: { apikey: KEY!, ...(t ? { Authorization: `Bearer ${t}` } : {}), 'Content-Type': 'application/json', ...init.headers },
  });
  const body = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) throw new Error(frenchError(body?.message ?? body?.msg ?? r.statusText));
  return body as T;
}
export const rpc = <T>(fn: string, args: Record<string, unknown> = {}) =>
  rest<T>(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });
export const select = <T>(table: string, query: string) => rest<T[]>(`/rest/v1/${table}?${query}`);

// ---- hooks ----
/** The signed-in player (null: signed out), their wallet, and a refresh. */
export function usePlayer() {
  const [session, setSession] = useState<Session | null>(() => (gameReady ? load() : null));
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [loading, setLoading] = useState(gameReady);
  const refresh = useCallback(async () => {
    if (!gameReady || !load()) { setWallet(null); setLoading(false); return; }
    try { setWallet(await rpc<Wallet | null>('my_wallet')); } catch { setWallet(null); }
    setLoading(false);
  }, []);
  useEffect(() => {
    const on = () => { setSession(load()); refresh(); };
    window.addEventListener('jeu-session', on);
    refresh();
    return () => window.removeEventListener('jeu-session', on);
  }, [refresh]);
  return { session, userId: session?.user_id ?? null, wallet, loading, refresh };
}

// ---- words ----
export const NATIONS: Record<string, string> = {
  FRA: 'France', NOR: 'Norvège', SWE: 'Suède', GER: 'Allemagne', ITA: 'Italie', AUT: 'Autriche',
  SUI: 'Suisse', FIN: 'Finlande', CZE: 'Tchéquie', USA: 'États-Unis', CAN: 'Canada', SLO: 'Slovénie',
  POL: 'Pologne', UKR: 'Ukraine', EST: 'Estonie', BEL: 'Belgique', BUL: 'Bulgarie', LAT: 'Lettonie', SVK: 'Slovaquie',
};

/** Same wording as the bot (pipeline/copilot/game/facts.py). */
export function factLabel(kind: Kind, p: Params, names: Map<string, string>): string {
  const n = (id?: string) => (id && names.get(id) ? displayName(names.get(id)!) : '?');
  switch (kind) {
    case 'win': return `${n(p.a)} gagne`;
    case 'podium': return `${n(p.a)} sur le podium`;
    case 'top10': return `${n(p.a)} dans le top 10`;
    case 'clean': return `${n(p.a)} sans faute au tir`;
    case 'ahead': return `${n(p.a)} devant ${n(p.b)}`;
    case 'nation_podium': return `${NATIONS[p.nat ?? ''] ?? p.nat} sur le podium`;
    case 'winner_clean': return 'Le vainqueur ne fait aucune faute';
    case 'margin_under': return `Moins de ${p.s} s entre le 1er et le 2e`;
  }
}

export const GROUPS: { title: string; kinds: Kind[] }[] = [
  { title: 'Qui gagne ?', kinds: ['win'] },
  { title: 'Le podium', kinds: ['podium'] },
  { title: 'Les duels', kinds: ['ahead'] },
  { title: 'Sans faute au tir', kinds: ['clean'] },
  { title: 'Les nations', kinds: ['nation_podium'] },
  { title: 'Top 10', kinds: ['top10'] },
  { title: 'Pour les connaisseurs', kinds: ['winner_clean', 'margin_under'] },
];

export const odds2 = (x: number) => x.toFixed(2).replace('.', ',');
export const coins = (x: number) => x.toLocaleString('fr-FR');

/** Same rule as the bot: race_id:kind:params sorted by name. */
export function marketId(race: string, kind: Kind, p: Params): string {
  return [race, kind, ...Object.keys(p).sort().map(k => String(p[k as keyof Params]))].join(':');
}
