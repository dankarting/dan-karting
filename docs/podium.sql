-- Dan Karting: podiums in the personal area (owner 2026-12-07). Run ONCE in Supabase > SQL Editor, after members.sql. Safe to run again.
-- Fastest lap per driver for today / this week (from Sunday) / this month / this year / all time, Israel time.
-- Only drivers with a personal area are ranked; names are shown as first name + last initial ("נאור כ.").

create index if not exists rides_by_best on public.rides (at, best_ms);

create or replace function public.member_podium(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  m members := member_of_key(p_key);
  ln timestamp := now() at time zone 'Asia/Jerusalem';
  d0 timestamp := date_trunc('day', ln);
  periods text[] := array['day', 'week', 'month', 'year', 'all'];
  starts timestamp[];
  res jsonb := '{}'::jsonb;
  i int; st timestamptz; top jsonb; mine int; rk int;
begin
  if m.id is null then raise exception 'no member'; end if;
  starts := array[d0, d0 - (extract(dow from ln)::int * interval '1 day'), date_trunc('month', ln), date_trunc('year', ln), '1900-01-01'::timestamp];
  for i in 1..5 loop
    st := starts[i] at time zone 'Asia/Jerusalem';
    with b as (
      select r.id_hash, min(r.best_ms) as best, count(*) as n
        from rides r join members mm on mm.id_hash = r.id_hash
       where r.at >= st and r.best_ms > 0
       group by r.id_hash
    ), ranked as (
      select b.*, rank() over (order by best) as pos from b
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'pos', ranked.pos, 'best', ranked.best, 'rides', ranked.n, 'me', ranked.id_hash = m.id_hash,
             'name', mm.first_name || ' ' || left(mm.last_name, 1) || '.') order by ranked.pos, mm.id), '[]'::jsonb)
      into top
      from ranked join members mm on mm.id_hash = ranked.id_hash
     where ranked.pos <= 10;
    select min(best_ms) into mine from rides where id_hash = m.id_hash and at >= st and best_ms > 0;
    rk := null;
    if mine is not null then
      select 1 + count(*) into rk from (
        select min(r.best_ms) as b from rides r join members mm on mm.id_hash = r.id_hash
         where r.at >= st and r.best_ms > 0 group by r.id_hash) x where x.b < mine;
    end if;
    res := res || jsonb_build_object(periods[i], jsonb_build_object('top', top, 'myBest', mine, 'myPos', rk,
             'drivers', (select count(distinct r.id_hash) from rides r join members mm on mm.id_hash = r.id_hash where r.at >= st and r.best_ms > 0)));
  end loop;
  return res;
end $$;

revoke all on function public.member_podium(text) from public;
grant execute on function public.member_podium(text) to anon, authenticated;

select 'podium ready' as result;
