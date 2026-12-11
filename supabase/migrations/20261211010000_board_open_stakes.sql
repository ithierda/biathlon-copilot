-- Leaderboards: coins still in play (bets and challenges not settled yet) are not losses.
-- Profit = balance + coins in play - coins received, as in the player's purse on the site.

create or replace function public._in_play(uid uuid) returns integer
language sql stable security definer set search_path = public as $$
  select (coalesce((select sum(stake) from bets where user_id = uid and status = 'open'), 0)
        + coalesce((select sum(e.stake) from challenge_entries e join challenges c on c.id = e.challenge_id
                    where e.user_id = uid and c.status = 'open'), 0))::int
$$;
revoke all on function public._in_play(uuid) from public, anon, authenticated;

create or replace function public.league_board(league uuid) returns table (pseudo text, profit integer, balance integer, bets integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(league) then raise exception 'not in this league'; end if;
  return query
    select p.pseudo,
           (coalesce(sum(l.amount), 0) + _in_play(m.user_id)
            - coalesce(sum(l.amount) filter (where l.kind = 'weekly'), 0))::int,
           coalesce(sum(l.amount), 0)::int,
           (count(*) filter (where l.kind in ('bet', 'challenge')))::int
    from league_members m join profiles p on p.id = m.user_id
    left join ledger l on l.user_id = m.user_id
    where m.league_id = league
    group by p.pseudo, m.user_id order by 2 desc, 1;
end $$;

create or replace function public.global_board() returns table (pseudo text, profit integer, bets integer)
language sql stable security definer set search_path = public as $$
  select p.pseudo,
         (sum(l.amount) + _in_play(p.id) - coalesce(sum(l.amount) filter (where l.kind = 'weekly'), 0))::int,
         (count(*) filter (where l.kind in ('bet', 'challenge')))::int
  from profiles p join ledger l on l.user_id = p.id
  group by p.pseudo, p.id
  having count(*) filter (where l.kind in ('bet', 'challenge')) > 0
  order by 2 desc, 1 limit 50
$$;
