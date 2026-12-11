import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ForecastIndex, useJson } from '../lib/data';
import { clock, countdown, dayParis, displayName } from '../lib/format';
import {
  Bet, BoardRow, Challenge, Entry, GameRace, GROUPS, Kind, League, Market, Params, Wallet,
  coins, consumeRedirect, factLabel, gameReady, marketId, odds2, rpc, select, sendLink, signOut, usePlayer,
} from '../lib/game';

type Tab = 'parier' | 'mes-paris' | 'ligues' | 'regles';
const TABS: [Tab, string][] = [['parier', 'Parier'], ['mes-paris', 'Mes paris'], ['ligues', 'Ligues'], ['regles', 'Règles']];

export function GamePage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('onglet') as Tab) ?? 'parier';
  const invite = params.get('ligue');
  const [authError] = useState(() => (gameReady ? consumeRedirect() : null));
  const player = usePlayer();
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t); } }, [toast]);
  const go = (t: Tab) => setParams(p => { p.set('onglet', t); return p; });

  // An invitation link (/jeu?ligue=CODE): join as soon as the player has a pseudo.
  useEffect(() => {
    if (!invite || !player.wallet) return;
    rpc('join_league', { code: invite })
      .then(() => { setToast('Vous avez rejoint la ligue.'); setParams(p => { p.delete('ligue'); p.set('onglet', 'ligues'); return p; }); })
      .catch(e => setToast(e.message));
  }, [invite, player.wallet, setParams]);

  return (
    <div className="game">
      <header className="game__head">
        <div>
          <p className="game__kicker">Biathlon Copilot</p>
          <h1 className="game__title">Le Jeu</h1>
          <p className="game__lede">100 pièces chaque semaine. Pariez contre le modèle, défiez vos amis.</p>
        </div>
        {player.wallet && <Purse w={player.wallet} />}
      </header>

      {!gameReady && (
        <p className="game__banner">
          Le jeu ouvre bientôt. En attendant, voici les cotes que le modèle propose pour les prochaines courses.
        </p>
      )}
      {authError && <p className="game__banner is-error">Connexion impossible : {authError}</p>}
      {gameReady && !player.loading && !player.session && <SignIn invited={Boolean(invite)} />}
      {gameReady && player.session && !player.loading && !player.wallet && <Pseudo onDone={player.refresh} />}

      <nav className="game__tabs" aria-label="Le jeu">
        {TABS.map(([t, label]) => (
          <button key={t} type="button" className={`game__tab${tab === t ? ' is-on' : ''}`} onClick={() => go(t)}>{label}</button>
        ))}
      </nav>

      {tab === 'parier' && <Bets wallet={player.wallet} onBet={msg => { setToast(msg); player.refresh(); }} />}
      {tab === 'mes-paris' && (player.wallet ? <MyBets /> : <NeedPlayer />)}
      {tab === 'ligues' && (player.wallet ? <Leagues me={player.userId!} wallet={player.wallet} toast={setToast} refresh={player.refresh} /> : <NeedPlayer />)}
      {tab === 'regles' && <Rules />}

      {player.session && (
        <p className="game__foot">
          Connecté{player.wallet ? ` comme ${player.wallet.pseudo}` : ''}. <button type="button" className="linkish" onClick={signOut}>Se déconnecter</button>
        </p>
      )}
      {toast && <div className="game__toast" role="status">{toast}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function Coin({ size = 18 }: { size?: number }) {
  return <span className="coin" style={{ width: size, height: size }} aria-hidden="true" />;
}

function Purse({ w }: { w: Wallet }) {
  const profit = w.balance + w.staked - w.granted;
  return (
    <div className="purse">
      <span className="purse__n"><Coin size={22} />{coins(w.balance)}</span>
      <span className="purse__sub">
        {w.staked > 0 && <>{coins(w.staked)} en jeu · </>}
        bilan <b className={profit >= 0 ? 'up' : 'down'}>{profit >= 0 ? '+' : ''}{coins(profit)}</b>
      </span>
    </div>
  );
}

function NeedPlayer() {
  return <p className="game__empty">{gameReady ? 'Connectez-vous et choisissez un pseudo pour voir cette partie.' : 'Disponible à l\'ouverture du jeu.'}</p>;
}

function SignIn({ invited }: { invited: boolean }) {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | string>('idle');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setState('sending');
    try { await sendLink(email.trim()); setState('sent'); } catch (err) { setState((err as Error).message); }
  };
  if (state === 'sent') return <p className="game__card">Lien envoyé à <b>{email}</b>. Ouvrez-le sur cet appareil pour entrer dans le jeu.</p>;
  return (
    <form className="game__card game__form" onSubmit={submit}>
      <p><b>{invited ? 'Vous êtes invité dans une ligue.' : 'Entrer dans le jeu'}</b> Un lien de connexion arrive par e-mail, sans mot de passe.</p>
      <div className="game__row">
        <input type="email" required placeholder="vous@exemple.fr" value={email} onChange={e => setEmail(e.target.value)} aria-label="Adresse e-mail" />
        <button className="btn" disabled={state === 'sending'}>Recevoir le lien</button>
      </div>
      {state !== 'idle' && state !== 'sending' && <p className="game__err">{state}</p>}
      <p className="note">Votre e-mail sert seulement à vous connecter ; les autres joueurs ne voient que votre pseudo.</p>
    </form>
  );
}

function Pseudo({ onDone }: { onDone: () => void }) {
  const [p, setP] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try { await rpc('set_pseudo', { p }); onDone(); } catch (x) { setErr((x as Error).message); }
  };
  return (
    <form className="game__card game__form" onSubmit={submit}>
      <p><b>Choisissez votre pseudo.</b> C'est le nom que verront vos amis dans les classements.</p>
      <div className="game__row">
        <input required minLength={3} maxLength={20} value={p} onChange={e => setP(e.target.value)} aria-label="Pseudo" />
        <button className="btn">Recevoir mes 100 pièces</button>
      </div>
      {err && <p className="game__err">{err}</p>}
    </form>
  );
}

// ---- the races and their bets -----------------------------------------------------------------
interface RaceBets { race: GameRace; markets: Market[]; entries: Entry[] }

/** Open races with their bets: from Supabase, or before the game opens from the bot's files. */
function useOpenRaces(): RaceBets[] | null {
  const idx = useJson<ForecastIndex>('predictions/index.json');
  const [out, setOut] = useState<RaceBets[] | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      if (gameReady) {
        const now = new Date().toISOString();
        const races = await select<GameRace>('game_races', `status=eq.open&start=gt.${now}&order=start`);
        if (!races.length) { if (live) setOut([]); return; }
        const ids = races.map(r => r.race_id).join(',');
        const [markets, entries] = await Promise.all([
          select<Market>('markets', `race_id=in.(${ids})&status=eq.open&order=odds`),
          select<Entry>('race_entries', `race_id=in.(${ids})`),
        ]);
        if (live) setOut(races.map(race => ({ race, markets: markets.filter(m => m.race_id === race.race_id),
          entries: entries.filter(e => e.race_id === race.race_id) })));
        return;
      }
      if (!idx.data) return;
      const soon = idx.data.races.filter(r => r.kind !== 'relay' && new Date(r.start) > new Date());
      const files = await Promise.all(soon.map(r => fetch(`/data/markets/${r.race_id}.json`).then(x => (x.ok ? x.json() : null)).catch(() => null)));
      if (!live) return;
      setOut(files.filter(Boolean).map(f => ({
        race: { race_id: f.race_id, label: f.label, discipline: f.discipline, category: f.category, start: f.start, status: 'open' },
        entries: f.entries.map((e: Omit<Entry, 'race_id'>) => ({ ...e, race_id: f.race_id })),
        markets: f.markets.map((m: { kind: Kind; params: Params; label: string; p_model: number; odds: number }) => ({
          ...m, id: marketId(f.race_id, m.kind, m.params), race_id: f.race_id, closes_at: f.start, status: 'open' as const })),
      })));
    })().catch(() => live && setOut([]));
    return () => { live = false; };
  }, [idx.data]);
  return out;
}

function Bets({ wallet, onBet }: { wallet: Wallet | null; onBet: (msg: string) => void }) {
  const races = useOpenRaces();
  const [pick, setPick] = useState<Market | null>(null);
  if (!races) return <div className="skeleton" />;
  if (!races.length) return <p className="game__empty">Aucune course ouverte aux paris pour l'instant : les paris ouvrent quelques jours avant chaque course.</p>;
  return (
    <div className="game__races">
      {races.map(({ race, markets, entries }) => {
        const names = new Map(entries.map(e => [e.ibu_id, e.name]));
        return (
          <section key={race.race_id} className="game__race">
            <header className="game__racehead">
              <div>
                <h2>{race.label}</h2>
                <p className="muted">{dayParis(race.start, { weekday: 'long', month: 'long' })}, {clock(race.start)}. Paris ouverts jusqu'au départ, {countdown(race.start)}.</p>
              </div>
              <Link className="game__why" to={`/pronostics/${race.race_id}`}>Pourquoi ces cotes ? Le pronostic détaillé →</Link>
            </header>
            {GROUPS.map(g => {
              const ms = markets.filter(m => g.kinds.includes(m.kind));
              if (!ms.length) return null;
              return (
                <div key={g.title} className="game__group">
                  <h3>{g.title}</h3>
                  <div className="game__grid">
                    {ms.map(m => (
                      <button key={m.id} type="button" className={`odd${pick?.id === m.id ? ' is-on' : ''}`}
                        onClick={() => setPick(pick?.id === m.id ? null : m)} disabled={!gameReady}>
                        <span className="odd__label">{factLabel(m.kind, m.params, names)}</span>
                        <span className="odd__n">{odds2(m.odds)}</span>
                        <span className="odd__p">modèle {Math.round(m.p_model * 100)} %</span>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
      {pick && (
        <Slip market={pick} label={factLabel(pick.kind, pick.params, new Map(races.flatMap(r => r.entries).map(e => [e.ibu_id, e.name])))}
          wallet={wallet} onClose={() => setPick(null)} onDone={msg => { setPick(null); onBet(msg); }} />
      )}
    </div>
  );
}

function Stake({ value, set, max }: { value: number; set: (n: number) => void; max: number }) {
  return (
    <div className="stake">
      <input type="number" min={1} max={max} value={value} onChange={e => set(Math.max(1, Math.floor(Number(e.target.value) || 1)))} aria-label="Mise" />
      {[10, 25, 50].filter(x => x <= max).map(x => <button key={x} type="button" className="chip" onClick={() => set(x)}>{x}</button>)}
      {max > 0 && <button type="button" className="chip" onClick={() => set(max)}>Tout</button>}
    </div>
  );
}

function Slip({ market, label, wallet, onClose, onDone }: {
  market: Market; label: string; wallet: Wallet | null; onClose: () => void; onDone: (msg: string) => void;
}) {
  const [stake, setStake] = useState(10);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const gain = Math.floor(stake * market.odds);
  const go = async () => {
    setBusy(true); setErr(null);
    try { await rpc('place_bet', { market: market.id, stake }); onDone(`Pari enregistré : ${stake} pièces sur « ${label} ».`); }
    catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  return (
    <aside className="slip" aria-label="Votre pari">
      <button type="button" className="slip__x" onClick={onClose} aria-label="Fermer">×</button>
      <p className="slip__what">{label}</p>
      <p className="slip__odds">cote <b>{odds2(market.odds)}</b> · le modèle y croit à {Math.round(market.p_model * 100)} %</p>
      {wallet ? (
        <>
          <Stake value={stake} set={setStake} max={wallet.balance} />
          <p className="slip__gain">Si c'est gagné : <Coin /> <b>{coins(gain)}</b></p>
          <button type="button" className="btn btn--big" onClick={go} disabled={busy || stake > wallet.balance}>Miser {stake} pièces</button>
          {err && <p className="game__err">{err}</p>}
        </>
      ) : <p className="muted">Connectez-vous pour miser.</p>}
    </aside>
  );
}

// ---- my bets ----------------------------------------------------------------------------------
const STATUS: Record<string, [string, string]> = {
  open: ['en cours', 'is-open'], won: ['gagné', 'is-won'], lost: ['perdu', 'is-lost'], void: ['remboursé', 'is-void'],
};

function MyBets() {
  const [bets, setBets] = useState<Bet[] | null>(null);
  const [names, setNames] = useState(new Map<string, string>());
  useEffect(() => {
    select<Bet>('bets', 'select=*,markets(label,race_id,kind,params)&order=created_at.desc&limit=200').then(async b => {
      setBets(b);
      const races = [...new Set(b.map(x => x.markets?.race_id).filter(Boolean))];
      if (races.length) {
        const e = await select<Entry>('race_entries', `race_id=in.(${races.join(',')})`);
        setNames(new Map(e.map(x => [x.ibu_id, x.name])));
      }
    }).catch(() => setBets([]));
  }, []);
  if (!bets) return <div className="skeleton" />;
  if (!bets.length) return <p className="game__empty">Pas encore de pari. Tout se passe dans l'onglet Parier.</p>;
  const won = bets.filter(b => b.status === 'won').length, done = bets.filter(b => b.status === 'won' || b.status === 'lost').length;
  return (
    <section>
      {done > 0 && <p className="game__stat">{won} pari{won > 1 ? 's' : ''} gagné{won > 1 ? 's' : ''} sur {done}.</p>}
      <ul className="mybets">
        {bets.map(b => {
          const [word, cls] = STATUS[b.status];
          const m = b.markets!;
          return (
            <li key={b.id} className={cls}>
              <span className="mybets__what">
                {factLabel(m.kind, m.params, names)}
                <span className="muted small"> · {dayParis(b.created_at, { month: 'short' })} · cote {odds2(b.odds)}</span>
              </span>
              <span className="mybets__stake"><Coin size={14} /> {b.stake}</span>
              <span className={`tag ${cls}`}>{word}{b.status === 'won' ? ` +${coins(b.payout ?? 0)}` : ''}</span>
              {b.status !== 'open' && <Link className="small" to={`/course/${m.race_id}`}>Revoir la course →</Link>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---- leagues and challenges -------------------------------------------------------------------
function Leagues({ me, wallet, toast, refresh }: { me: string; wallet: Wallet; toast: (m: string) => void; refresh: () => void }) {
  const [leagues, setLeagues] = useState<League[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const load = useCallback(() => select<League>('leagues', 'order=created_at').then(l => {
    setLeagues(l); setOpen(o => o ?? l[0]?.id ?? null);
  }), []);
  useEffect(() => { load().catch(() => setLeagues([])); }, [load]);
  const create = async (e: FormEvent) => {
    e.preventDefault();
    try { const r = await rpc<{ id: string; code: string }>('create_league', { name }); setName(''); await load(); setOpen(r.id); toast(`Ligue créée. Code : ${r.code}`); }
    catch (x) { toast((x as Error).message); }
  };
  const join = async (e: FormEvent) => {
    e.preventDefault();
    try { const id = await rpc<string>('join_league', { code }); setCode(''); await load(); setOpen(id); toast('Bienvenue dans la ligue.'); }
    catch (x) { toast((x as Error).message); }
  };
  if (!leagues) return <div className="skeleton" />;
  const league = leagues.find(l => l.id === open);
  return (
    <div className="leagues">
      <aside className="leagues__side">
        {leagues.map(l => (
          <button key={l.id} type="button" className={`leagues__item${l.id === open ? ' is-on' : ''}`} onClick={() => setOpen(l.id)}>{l.name}</button>
        ))}
        <button type="button" className={`leagues__item${open === 'monde' ? ' is-on' : ''}`} onClick={() => setOpen('monde')}>Tous les joueurs</button>
        <form onSubmit={create} className="game__form">
          <input required minLength={3} maxLength={40} placeholder="Nom de la nouvelle ligue" value={name} onChange={e => setName(e.target.value)} aria-label="Nom de la ligue" />
          <button className="btn">Créer</button>
        </form>
        <form onSubmit={join} className="game__form">
          <input required placeholder="Code reçu d'un ami" value={code} onChange={e => setCode(e.target.value)} aria-label="Code de ligue" />
          <button className="btn btn--ghost">Rejoindre</button>
        </form>
      </aside>
      <div className="leagues__main">
        {open === 'monde' ? <Board rows={null} /> : league ? <LeagueView league={league} me={me} wallet={wallet} toast={toast} refresh={refresh} />
          : <p className="game__empty">Créez une ligue et envoyez le lien à vos amis : chacun reçoit ses 100 pièces par semaine, et vous lancez des défis entre vous.</p>}
      </div>
    </div>
  );
}

function Board({ rows }: { rows: BoardRow[] | null }) {
  const [all, setAll] = useState<BoardRow[] | null>(rows);
  useEffect(() => { if (!rows) rpc<BoardRow[]>('global_board').then(setAll).catch(() => setAll([])); else setAll(rows); }, [rows]);
  if (!all) return <div className="skeleton" />;
  return (
    <ol className="board">
      {all.map((r, i) => (
        <li key={r.pseudo} className={i < 3 ? `is-top is-${i + 1}` : ''}>
          <span className="board__rank">{i + 1}</span>
          <span className="board__who">{r.pseudo}</span>
          <span className="muted small">{r.bets} pari{r.bets > 1 ? 's' : ''}</span>
          <b className={r.profit >= 0 ? 'up' : 'down'}>{r.profit >= 0 ? '+' : ''}{coins(r.profit)}</b>
        </li>
      ))}
      {!all.length && <li className="muted">Personne n'a encore parié.</li>}
    </ol>
  );
}

function LeagueView({ league, me, wallet, toast, refresh }: { league: League; me: string; wallet: Wallet; toast: (m: string) => void; refresh: () => void }) {
  const [board, setBoard] = useState<BoardRow[] | null>(null);
  const [chals, setChals] = useState<Challenge[] | null>(null);
  const [pseudos, setPseudos] = useState(new Map<string, string>());
  const [names, setNames] = useState(new Map<string, string>());
  const load = useCallback(async () => {
    const [b, c] = await Promise.all([
      rpc<BoardRow[]>('league_board', { league: league.id }),
      select<Challenge>('challenges', `league_id=eq.${league.id}&select=*,challenge_entries(user_id,side,stake,payout)&order=closes_at.desc&limit=50`),
    ]);
    setBoard(b); setChals(c);
    const users = [...new Set(c.flatMap(x => [x.creator, ...(x.challenge_entries ?? []).map(e => e.user_id)]))];
    const races = [...new Set(c.map(x => x.race_id))];
    const [p, e] = await Promise.all([
      users.length ? select<{ id: string; pseudo: string }>('profiles', `id=in.(${users.join(',')})&select=id,pseudo`) : [],
      races.length ? select<Entry>('race_entries', `race_id=in.(${races.join(',')})`) : [],
    ]);
    setPseudos(new Map(p.map(x => [x.id, x.pseudo]))); setNames(new Map(e.map(x => [x.ibu_id, x.name])));
  }, [league.id]);
  useEffect(() => { load().catch(() => { setBoard([]); setChals([]); }); }, [load]);
  const link = `${location.origin}/jeu?ligue=${league.code}`;
  const share = async () => {
    const text = `Rejoins ma ligue « ${league.name} » sur Biathlon Copilot : 100 pièces par semaine pour parier sur le biathlon.`;
    if (navigator.share) { try { await navigator.share({ title: 'Biathlon Copilot, le jeu', text, url: link }); return; } catch { /* closed */ } }
    await navigator.clipboard.writeText(`${text} ${link}`); toast('Lien d\'invitation copié.');
  };
  return (
    <div className="stack">
      <header className="league__head">
        <h2>{league.name}</h2>
        <span className="muted">code <b className="mono">{league.code}</b></span>
        <button type="button" className="btn" onClick={share}>Inviter des amis</button>
      </header>
      <section>
        <h3 className="game__h3">Classement</h3>
        {board ? <Board rows={board} /> : <div className="skeleton" />}
        <p className="note">Classement au bilan : pièces gagnées moins pièces reçues. Arriver tard ne pénalise pas.</p>
      </section>
      <section>
        <h3 className="game__h3">Les défis</h3>
        <NewChallenge league={league} wallet={wallet} onDone={() => { load(); refresh(); toast('Défi lancé : à vos amis de le relever.'); }} toast={toast} />
        {!chals ? <div className="skeleton" /> : !chals.length ? <p className="game__empty">Aucun défi pour l'instant.</p> : (
          <ul className="chals">
            {chals.map(c => <ChallengeCard key={c.id} c={c} me={me} wallet={wallet} names={names} pseudos={pseudos}
              onDone={() => { load(); refresh(); }} toast={toast} />)}
          </ul>
        )}
      </section>
    </div>
  );
}

function ChallengeCard({ c, me, wallet, names, pseudos, onDone, toast }: {
  c: Challenge; me: string; wallet: Wallet; names: Map<string, string>; pseudos: Map<string, string>; onDone: () => void; toast: (m: string) => void;
}) {
  const [stake, setStake] = useState(10);
  const es = c.challenge_entries ?? [];
  const yes = es.filter(e => e.side), no = es.filter(e => !e.side);
  const sum = (x: typeof es) => x.reduce((a, e) => a + e.stake, 0);
  const mine = es.find(e => e.user_id === me);
  const open = c.status === 'open' && new Date(c.closes_at) > new Date();
  const join = async (side: boolean) => {
    try { await rpc('join_challenge', { challenge: c.id, side, stake }); onDone(); toast('Vous êtes dans le défi.'); }
    catch (x) { toast((x as Error).message); }
  };
  const side = (title: string, x: typeof es, cls: string): ReactNode => (
    <div className={`chal__side ${cls}`}>
      <span className="chal__sidehead">{title} · <Coin size={13} /> {sum(x)}</span>
      <span className="small">{x.map(e => pseudos.get(e.user_id) ?? '?').join(', ') || 'personne'}</span>
    </div>
  );
  const [word, cls] = STATUS[c.status];
  return (
    <li className="chal">
      <p className="chal__what">{factLabel(c.kind, c.params, names)}</p>
      <p className="muted small">lancé par {pseudos.get(c.creator) ?? '?'} · <Link to={`/course/${c.race_id}`}>la course</Link> · {open ? `ferme ${countdown(c.closes_at)}` : <span className={`tag ${cls}`}>{word}</span>}</p>
      <div className="chal__sides">{side('Pour', yes, 'is-yes')}{side('Contre', no, 'is-no')}</div>
      {mine && <p className="small">Vous : {mine.side ? 'pour' : 'contre'}, {mine.stake} pièces{mine.payout != null ? ` → ${mine.payout}` : ''}.</p>}
      {open && !mine && (
        <div className="chal__join">
          <Stake value={stake} set={setStake} max={wallet.balance} />
          <button type="button" className="btn" onClick={() => join(true)}>Pour</button>
          <button type="button" className="btn btn--ghost" onClick={() => join(false)}>Contre</button>
        </div>
      )}
    </li>
  );
}

const TEMPLATES: { kind: Kind; text: string; needs: ('a' | 'b' | 'nat' | 's')[] }[] = [
  { kind: 'win', text: '… gagne', needs: ['a'] },
  { kind: 'podium', text: '… sur le podium', needs: ['a'] },
  { kind: 'top10', text: '… dans le top 10', needs: ['a'] },
  { kind: 'clean', text: '… sans faute au tir', needs: ['a'] },
  { kind: 'ahead', text: '… devant …', needs: ['a', 'b'] },
  { kind: 'nation_podium', text: 'Telle nation sur le podium', needs: ['nat'] },
  { kind: 'winner_clean', text: 'Le vainqueur ne fait aucune faute', needs: [] },
  { kind: 'margin_under', text: 'Moins de … s entre le 1er et le 2e', needs: ['s'] },
];

function NewChallenge({ league, wallet, onDone, toast }: { league: League; wallet: Wallet; onDone: () => void; toast: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const [races, setRaces] = useState<GameRace[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [race, setRace] = useState('');
  const [kind, setKind] = useState<Kind>('ahead');
  const [p, setP] = useState<Params>({ s: '5' });
  const [side, setSide] = useState(true);
  const [stake, setStake] = useState(10);
  useEffect(() => {
    if (!open) return;
    select<GameRace>('game_races', `status=eq.open&start=gt.${new Date().toISOString()}&order=start`).then(r => { setRaces(r); setRace(x => x || r[0]?.race_id || ''); });
  }, [open]);
  useEffect(() => { if (race) select<Entry>('race_entries', `race_id=eq.${race}&order=name`).then(setEntries); }, [race]);
  const tpl = TEMPLATES.find(t => t.kind === kind)!;
  const names = useMemo(() => new Map(entries.map(e => [e.ibu_id, e.name])), [entries]);
  const nats = useMemo(() => [...new Set(entries.map(e => e.nat))].sort(), [entries]);
  const ready = tpl.needs.every(n => p[n]) && (kind !== 'ahead' || p.a !== p.b);
  if (!open) return <button type="button" className="btn" onClick={() => setOpen(true)}>Lancer un défi</button>;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const params = Object.fromEntries(tpl.needs.map(n => [n, p[n]]));
    try { await rpc('create_challenge', { league: league.id, race, kind, params, side, stake }); setOpen(false); onDone(); }
    catch (x) { toast((x as Error).message); }
  };
  const athlete = (k: 'a' | 'b') => (
    <select value={p[k] ?? ''} onChange={e => setP({ ...p, [k]: e.target.value })} aria-label={k === 'a' ? 'Athlète' : 'Second athlète'}>
      <option value="">Athlète…</option>
      {entries.map(e => <option key={e.ibu_id} value={e.ibu_id}>{displayName(e.name)} ({e.nat})</option>)}
    </select>
  );
  return (
    <form className="game__card newchal" onSubmit={submit}>
      <label>Course
        <select value={race} onChange={e => setRace(e.target.value)}>
          {races.map(r => <option key={r.race_id} value={r.race_id}>{r.label}, {dayParis(r.start, { month: 'short' })}</option>)}
        </select>
      </label>
      <label>Le pari
        <select value={kind} onChange={e => setKind(e.target.value as Kind)}>
          {TEMPLATES.map(t => <option key={t.kind} value={t.kind}>{t.text}</option>)}
        </select>
      </label>
      <div className="game__row">
        {tpl.needs.includes('a') && athlete('a')}
        {tpl.needs.includes('b') && athlete('b')}
        {tpl.needs.includes('nat') && (
          <select value={p.nat ?? ''} onChange={e => setP({ ...p, nat: e.target.value })} aria-label="Nation">
            <option value="">Nation…</option>{nats.map(n => <option key={n}>{n}</option>)}
          </select>
        )}
        {tpl.needs.includes('s') && <input type="number" min={1} max={120} value={p.s ?? '5'} onChange={e => setP({ ...p, s: e.target.value })} aria-label="Secondes" />}
      </div>
      {ready && <p className="newchal__preview">« {factLabel(kind, p, names)} »</p>}
      <div className="game__row">
        <button type="button" className={`chip${side ? ' is-on' : ''}`} onClick={() => setSide(true)}>J'y crois</button>
        <button type="button" className={`chip${!side ? ' is-on' : ''}`} onClick={() => setSide(false)}>Je n'y crois pas</button>
      </div>
      <Stake value={stake} set={setStake} max={wallet.balance} />
      <div className="game__row">
        <button className="btn" disabled={!ready || !race}>Lancer le défi</button>
        <button type="button" className="linkish" onClick={() => setOpen(false)}>Annuler</button>
      </div>
      <p className="note">Pas de cote dans un défi : à la fin, le camp gagnant se partage toutes les mises, au prorata. Si personne ne vous suit, vous êtes remboursé.</p>
    </form>
  );
}

function Rules() {
  return (
    <section className="game__rules">
      <h2>Les règles</h2>
      <ol>
        <li><b>100 pièces chaque semaine</b>, versées le lundi à votre première visite. Les pièces non jouées se gardent.</li>
        <li><b>Les paris du site</b> sont proposés par le modèle de prédiction, avec sa cote : cote = 0,92 ÷ probabilité du modèle. Votre gain est la mise multipliée par la cote, figée au moment où vous misez. Les paris ferment au départ de la course.</li>
        <li><b>Les défis</b> se lancent entre amis, dans une ligue. Le camp gagnant se partage toutes les mises au prorata ; si un camp est vide, chacun est remboursé.</li>
        <li><b>Tout est réglé automatiquement</b> à partir des résultats officiels, quelques heures après la course. Un athlète non partant : pari remboursé. Un abandon compte comme perdu.</li>
        <li><b>Le classement</b> se fait au bilan (pièces gagnées moins pièces reçues), pour ne pas avantager les anciens.</li>
      </ol>
      <p className="game__legal">
        Les pièces sont virtuelles : elles ne s'achètent pas, ne se revendent pas et ne donnent droit à aucun lot.
        Ce n'est pas un jeu d'argent. Projet indépendant, sans lien avec l'IBU.
      </p>
      <p>Envie de comprendre les cotes ? <Link to="/pronostics">Le modèle et ses résultats</Link>, <Link to="/sous-le-capot">sous le capot</Link>.</p>
    </section>
  );
}
