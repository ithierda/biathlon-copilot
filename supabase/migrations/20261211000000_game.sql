-- The betting game (D27): virtual coins, model-priced bets, challenges between friends.
--
-- Rules of access
--   * Players never write to a table directly: every write goes through a SECURITY DEFINER
--     function below, which checks the player, their balance and the clock.
--   * The bot (GitHub Actions, service key) publishes races, entries and markets, and
--     settles them with the settle_* functions, which only the service role may call.
--   * A balance is the sum of the player's ledger lines; nothing else stores money.

-- ---- tables ------------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  pseudo text not null unique
    check (char_length(pseudo) between 3 and 20 and pseudo ~ '^[[:alnum:]_ .-]+$'),
  created_at timestamptz not null default now()
);

create table public.game_races (
  race_id text primary key,
  label text not null,
  discipline text not null,
  category text not null,
  start timestamptz not null,
  status text not null default 'open' check (status in ('open', 'settled', 'void'))
);

create table public.race_entries (
  race_id text not null references public.game_races on delete cascade,
  ibu_id text not null,
  name text not null,          -- as the IBU writes it, e.g. "OEBERG Elvira"
  nat text not null,
  primary key (race_id, ibu_id)
);

-- A fact the data settles alone. kind and params (all strings):
--   win {a} · podium {a} · top10 {a} · clean {a} · ahead {a, b}
--   nation_podium {nat} · winner_clean {} · margin_under {s}  (1st to 2nd, seconds)
create table public.markets (
  id text primary key,                         -- race_id:kind:params, made by the bot
  race_id text not null references public.game_races on delete cascade,
  kind text not null,
  params jsonb not null default '{}',
  label text not null,
  p_model real not null check (p_model > 0 and p_model < 1),
  odds numeric(6, 2) not null check (odds >= 1.01),
  closes_at timestamptz not null,
  status text not null default 'open' check (status in ('open', 'won', 'lost', 'void')),
  settled_at timestamptz
);
create index on public.markets (race_id);

create table public.ledger (
  id bigserial primary key,
  user_id uuid not null references public.profiles on delete cascade,
  amount integer not null,
  kind text not null check (kind in ('weekly', 'bet', 'bet_payout', 'bet_refund',
                                     'challenge', 'challenge_payout', 'challenge_refund')),
  ref text,
  week date,
  created_at timestamptz not null default now()
);
create unique index ledger_one_grant_a_week on public.ledger (user_id, week) where kind = 'weekly';
create index on public.ledger (user_id);

create table public.bets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  market_id text not null references public.markets on delete cascade,
  stake integer not null check (stake > 0),
  odds numeric(6, 2) not null,
  status text not null default 'open' check (status in ('open', 'won', 'lost', 'void')),
  payout integer,
  created_at timestamptz not null default now()
);
create index on public.bets (user_id);
create index on public.bets (market_id);

create table public.leagues (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 3 and 40),
  code text not null unique,
  owner uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now()
);

create table public.league_members (
  league_id uuid not null references public.leagues on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (league_id, user_id)
);

create table public.challenges (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues on delete cascade,
  creator uuid not null references public.profiles on delete cascade,
  race_id text not null references public.game_races on delete cascade,
  kind text not null,
  params jsonb not null default '{}',
  closes_at timestamptz not null,
  status text not null default 'open' check (status in ('open', 'won', 'lost', 'void')),
  settled_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.challenges (league_id);

create table public.challenge_entries (
  challenge_id uuid not null references public.challenges on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  side boolean not null,                       -- true: the fact happens
  stake integer not null check (stake > 0),
  payout integer,
  created_at timestamptz not null default now(),
  primary key (challenge_id, user_id)
);

-- ---- read access ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.game_races enable row level security;
alter table public.race_entries enable row level security;
alter table public.markets enable row level security;
alter table public.ledger enable row level security;
alter table public.bets enable row level security;
alter table public.leagues enable row level security;
alter table public.league_members enable row level security;
alter table public.challenges enable row level security;
alter table public.challenge_entries enable row level security;

create function public.is_member(l uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from league_members where league_id = l and user_id = auth.uid())
$$;

create policy "pseudos are public" on public.profiles for select using (true);
create policy "races are public" on public.game_races for select using (true);
create policy "entries are public" on public.race_entries for select using (true);
create policy "markets are public" on public.markets for select using (true);
create policy "own ledger" on public.ledger for select using (user_id = auth.uid());
create policy "own bets" on public.bets for select using (user_id = auth.uid());
create policy "my leagues" on public.leagues for select using (public.is_member(id));
create policy "my leagues' members" on public.league_members for select using (public.is_member(league_id));
create policy "my leagues' challenges" on public.challenges for select using (public.is_member(league_id));
create policy "my leagues' challenge entries" on public.challenge_entries for select
  using (exists (select 1 from public.challenges c where c.id = challenge_id and public.is_member(c.league_id)));

-- ---- helpers -------------------------------------------------------------------------------
create function public.paris_week() returns date
language sql stable as $$ select date_trunc('week', now() at time zone 'Europe/Paris')::date $$;

create function public._me() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if not exists (select 1 from profiles where id = uid) then
    raise exception 'choose a pseudo first' using errcode = 'P0001';
  end if;
  return uid;
end $$;

-- 100 coins for the current week, once, and a lock so two requests can't spend twice.
create function public._open_wallet(uid uuid) returns integer
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext(uid::text));
  insert into ledger (user_id, amount, kind, week) values (uid, 100, 'weekly', paris_week())
    on conflict (user_id, week) where kind = 'weekly' do nothing;
  return (select coalesce(sum(amount), 0) from ledger where user_id = uid);
end $$;

create function public._check_fact(race text, k text, p jsonb) returns void
language plpgsql stable security definer set search_path = public as $$
declare
  athletes text[] := case k
    when 'ahead' then array[p->>'a', p->>'b']
    when 'win' then array[p->>'a'] when 'podium' then array[p->>'a']
    when 'top10' then array[p->>'a'] when 'clean' then array[p->>'a']
    else array[]::text[] end;
  x text;
begin
  if k not in ('win', 'podium', 'top10', 'clean', 'ahead', 'nation_podium', 'winner_clean', 'margin_under') then
    raise exception 'unknown kind %', k;
  end if;
  foreach x in array athletes loop
    if x is null or not exists (select 1 from race_entries where race_id = race and ibu_id = x) then
      raise exception 'athlete % is not in this race', x;
    end if;
  end loop;
  if k = 'ahead' and p->>'a' = p->>'b' then raise exception 'two different athletes'; end if;
  if k = 'nation_podium' and not exists (select 1 from race_entries where race_id = race and nat = p->>'nat') then
    raise exception 'no athlete of % in this race', p->>'nat';
  end if;
  if k = 'margin_under' and coalesce((p->>'s')::numeric, 0) not between 1 and 120 then
    raise exception 'margin between 1 and 120 s';
  end if;
end $$;

-- ---- player actions ------------------------------------------------------------------------
create function public.set_pseudo(p text) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  insert into profiles (id, pseudo) values (uid, trim(p))
    on conflict (id) do update set pseudo = excluded.pseudo;
  perform _open_wallet(uid);
end $$;

create function public.my_wallet() returns json
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); bal integer;
begin
  if uid is null or not exists (select 1 from profiles where id = uid) then return null; end if;
  bal := _open_wallet(uid);
  return json_build_object(
    'pseudo', (select pseudo from profiles where id = uid),
    'balance', bal,
    'granted', (select coalesce(sum(amount), 0) from ledger where user_id = uid and kind = 'weekly'),
    'staked', (select coalesce(sum(stake), 0) from bets where user_id = uid and status = 'open')
              + (select coalesce(sum(e.stake), 0) from challenge_entries e join challenges c on c.id = e.challenge_id
                 where e.user_id = uid and c.status = 'open'));
end $$;

create function public.place_bet(market text, stake integer) returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); m markets; bal integer; bet uuid;
begin
  bal := _open_wallet(uid);
  select * into m from markets where id = market;
  if m is null or m.status <> 'open' or now() >= m.closes_at then raise exception 'this bet is closed'; end if;
  if stake is null or stake < 1 then raise exception 'stake at least 1 coin'; end if;
  if stake > bal then raise exception 'not enough coins (% left)', bal; end if;
  insert into bets (user_id, market_id, stake, odds) values (uid, market, stake, m.odds) returning id into bet;
  insert into ledger (user_id, amount, kind, ref) values (uid, -stake, 'bet', bet::text);
  return bet;
end $$;

create function public.create_league(name text) returns json
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); c text; l uuid;
begin
  loop   -- 6 characters, without the ones that look alike (0/O, 1/I/L)
    c := (select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '')
          from generate_series(1, 6));
    exit when not exists (select 1 from leagues where code = c);
  end loop;
  insert into leagues (name, code, owner) values (trim(name), c, uid) returning id into l;
  insert into league_members (league_id, user_id) values (l, uid);
  return json_build_object('id', l, 'code', c);
end $$;

create function public.join_league(code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); l uuid;
begin
  select id into l from leagues where leagues.code = upper(trim(join_league.code));
  if l is null then raise exception 'no league with this code'; end if;
  insert into league_members (league_id, user_id) values (l, uid) on conflict do nothing;
  return l;
end $$;

create function public.join_challenge(challenge uuid, side boolean, stake integer) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); c challenges; bal integer;
begin
  bal := _open_wallet(uid);
  select * into c from challenges where id = challenge;
  if c is null or not exists (select 1 from league_members where league_id = c.league_id and user_id = uid) then
    raise exception 'not in this league';
  end if;
  if c.status <> 'open' or now() >= c.closes_at then raise exception 'this challenge is closed'; end if;
  if stake is null or stake < 1 then raise exception 'stake at least 1 coin'; end if;
  if stake > bal then raise exception 'not enough coins (% left)', bal; end if;
  if exists (select 1 from challenge_entries where challenge_id = challenge and user_id = uid) then
    raise exception 'already in this challenge';
  end if;
  insert into challenge_entries (challenge_id, user_id, side, stake) values (challenge, uid, side, stake);
  insert into ledger (user_id, amount, kind, ref) values (uid, -stake, 'challenge', challenge::text);
end $$;

create function public.create_challenge(league uuid, race text, kind text, params jsonb,
                                        side boolean, stake integer) returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); r game_races; ch uuid;
begin
  if not exists (select 1 from league_members where league_id = league and user_id = uid) then
    raise exception 'not in this league';
  end if;
  select * into r from game_races where race_id = race;
  if r is null or r.status <> 'open' or now() >= r.start then raise exception 'this race is closed'; end if;
  perform _check_fact(race, kind, coalesce(params, '{}'));
  insert into challenges (league_id, creator, race_id, kind, params, closes_at)
    values (league, uid, race, kind, coalesce(params, '{}'), r.start) returning id into ch;
  perform join_challenge(ch, side, stake);
  return ch;
end $$;

-- Profit = balance - coins received: old players get no head start.
create function public.league_board(league uuid) returns table (pseudo text, profit integer, balance integer, bets integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(league) then raise exception 'not in this league'; end if;
  return query
    select p.pseudo,
           (coalesce(sum(l.amount), 0) - coalesce(sum(l.amount) filter (where l.kind = 'weekly'), 0))::int,
           coalesce(sum(l.amount), 0)::int,
           (count(*) filter (where l.kind in ('bet', 'challenge')))::int
    from league_members m join profiles p on p.id = m.user_id
    left join ledger l on l.user_id = m.user_id
    where m.league_id = league
    group by p.pseudo order by 2 desc, 1;
end $$;

create function public.global_board() returns table (pseudo text, profit integer, bets integer)
language sql stable security definer set search_path = public as $$
  select p.pseudo,
         (sum(l.amount) - coalesce(sum(l.amount) filter (where l.kind = 'weekly'), 0))::int,
         (count(*) filter (where l.kind in ('bet', 'challenge')))::int
  from profiles p join ledger l on l.user_id = p.id
  group by p.pseudo
  having count(*) filter (where l.kind in ('bet', 'challenge')) > 0
  order by 2 desc, 1 limit 50
$$;

-- ---- settlement (bot only) -----------------------------------------------------------------
create function public.settle_market(market text, outcome text) returns integer
language plpgsql security definer set search_path = public as $$
declare b bets; pay integer; n integer := 0;
begin
  if outcome not in ('won', 'lost', 'void') then raise exception 'outcome won, lost or void'; end if;
  update markets set status = outcome, settled_at = now() where id = market and status = 'open';
  if not found then return 0; end if;
  for b in select * from bets where market_id = market and status = 'open' for update loop
    pay := case outcome when 'won' then floor(b.stake * b.odds)::int when 'void' then b.stake else 0 end;
    update bets set status = outcome, payout = pay where id = b.id;
    if pay > 0 then
      insert into ledger (user_id, amount, kind, ref)
        values (b.user_id, pay, case outcome when 'won' then 'bet_payout' else 'bet_refund' end, b.id::text);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- outcome null: void. The pot goes to the winning side, pro rata; one side empty: refunds.
create function public.settle_challenge(challenge uuid, outcome boolean) returns integer
language plpgsql security definer set search_path = public as $$
declare e challenge_entries; pot integer; win_stakes integer; refund boolean; pay integer; n integer := 0;
begin
  perform 1 from challenges where id = challenge and status = 'open' for update;
  if not found then return 0; end if;
  select sum(stake) into pot from challenge_entries where challenge_id = challenge;
  select sum(stake) into win_stakes from challenge_entries where challenge_id = challenge and side = outcome;
  refund := outcome is null or coalesce(win_stakes, 0) = 0 or win_stakes = pot;
  update challenges set settled_at = now(),
    status = case when refund then 'void' when outcome then 'won' else 'lost' end
    where id = challenge;
  for e in select * from challenge_entries where challenge_id = challenge loop
    pay := case when refund then e.stake when e.side = outcome then floor(pot::numeric * e.stake / win_stakes)::int else 0 end;
    update challenge_entries set payout = pay where challenge_id = challenge and user_id = e.user_id;
    if pay > 0 then
      insert into ledger (user_id, amount, kind, ref)
        values (e.user_id, pay, case when refund then 'challenge_refund' else 'challenge_payout' end, challenge::text);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---- who may call what ---------------------------------------------------------------------
revoke all on all functions in schema public from public, anon, authenticated;
grant execute on function public.set_pseudo(text), public.my_wallet(), public.place_bet(text, integer),
  public.create_league(text), public.join_league(text), public.join_challenge(uuid, boolean, integer),
  public.create_challenge(uuid, text, text, jsonb, boolean, integer), public.league_board(uuid),
  public.global_board(), public.is_member(uuid), public.paris_week() to authenticated;
grant execute on function public.global_board(), public.is_member(uuid) to anon;
grant execute on function public.settle_market(text, text), public.settle_challenge(uuid, boolean) to service_role;
revoke insert, update, delete on all tables in schema public from anon, authenticated;
-- Explicit table rights (new projects no longer grant them by default). Reads are then
-- filtered row by row by the policies above; players write only through the functions.
grant usage on schema public to anon, authenticated, service_role;
grant select on all tables in schema public to anon, authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
