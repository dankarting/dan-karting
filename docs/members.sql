-- Dan Karting: customer personal area (owner 2026-12-06). Run ONCE in Supabase > SQL Editor, after ticket-join.sql. Safe to run again.
-- First visit: ID number + first name + last name -> an account and a secret key saved on the phone (no password, no login again).
-- At the track: the phone scans the ticket -> the person goes into the open heat under their own name, and the ride
-- is filed in their personal area when the heat is saved (rides.id_hash, same as the ID check-in).
-- The ID number itself is never stored, only its salted fingerprint (tz_hash). The phone key is stored only as a sha256.

create table if not exists public.members (
  id         bigserial primary key,
  id_hash    text not null unique,
  first_name text not null,
  last_name  text not null,
  created_at timestamptz not null default now(),
  last_seen  timestamptz not null default now()
);
create table if not exists public.member_devices (
  key_hash   text primary key,
  member_id  bigint not null references public.members(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_used  timestamptz not null default now()
);
alter table public.members enable row level security;
alter table public.member_devices enable row level security;
drop policy if exists "staff read members" on public.members;
create policy "staff read members" on public.members for select to authenticated using (public.is_staff());
-- member_devices: no policies = nobody reads it directly; only the functions below.

alter table public.ticket_joins add column if not exists id_hash text;

create or replace function public.member_of_key(p_key text) returns public.members
language sql stable security definer set search_path = public as $$
  select m.* from member_devices d join members m on m.id = d.member_id
   where d.key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex');
$$;
revoke all on function public.member_of_key(text) from public, anon, authenticated;

-- Public: sign up (or this phone joins an existing account: the last name must match). Returns the phone key.
-- Errors: 'bad id', 'bad name', 'id taken', 'busy'.
create or replace function public.member_register(p_tz text, p_first text, p_last text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  t  text := lpad(regexp_replace(coalesce(p_tz, ''), '\D', '', 'g'), 9, '0');
  f  text := left(btrim(regexp_replace(coalesce(p_first, ''), '\s+', ' ', 'g')), 20);
  l  text := left(btrim(regexp_replace(coalesce(p_last, ''), '\s+', ' ', 'g')), 24);
  h  text; m members; k text;
begin
  if not tz_ok(t) then raise exception 'bad id'; end if;
  if f = '' or l = '' then raise exception 'bad name'; end if;
  perform checkin_throttle('member', 60, interval '5 minutes');
  h := tz_hash(t);
  select * into m from members where id_hash = h;
  if m.id is null then
    insert into members (id_hash, first_name, last_name) values (h, f, l) returning * into m;
    insert into id_customers (id_hash, names, visits) values (h, array[f || ' ' || l], 0) on conflict (id_hash) do nothing;
  elsif lower(m.last_name) <> lower(l) then
    raise exception 'id taken';
  end if;
  k := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into member_devices (key_hash, member_id) values (encode(sha256(convert_to(k, 'UTF8')), 'hex'), m.id);
  return jsonb_build_object('key', k, 'first', m.first_name, 'last', m.last_name);
end $$;

-- Public: my personal area by the phone key. Errors: 'no member'.
create or replace function public.member_me(p_key text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare m members := member_of_key(p_key);
begin
  if m.id is null then raise exception 'no member'; end if;
  update members set last_seen = now() where id = m.id;
  return jsonb_build_object(
    'first', m.first_name, 'last', m.last_name,
    'visits', (select count(distinct (at at time zone 'Asia/Jerusalem')::date) from rides where id_hash = m.id_hash),
    'best', (select min(best_ms) from rides where id_hash = m.id_hash and best_ms > 0),
    'rides', coalesce((select jsonb_agg(jsonb_build_object('at', at, 'heat', heat_num, 'minutes', minutes, 'kart', kart, 'pos', pos, 'of', of_n, 'best', best_ms, 'laps', laps) order by at desc)
                       from (select * from rides where id_hash = m.id_hash order by at desc limit 100) r), '[]'::jsonb)
  );
end $$;

-- Public: scan a ticket with my phone -> into the open heat under my name. Errors: 'no member', 'bad ticket', 'used', 'busy'.
create or replace function public.member_ticket(p_key text, p_ticket text)
returns bigint language plpgsql volatile security definer set search_path = public as $$
declare m members := member_of_key(p_key); t text := left(btrim(coalesce(p_ticket, '')), 120); nid bigint;
begin
  if m.id is null then raise exception 'no member'; end if;
  if t !~ '^[0-9]{3,10}-[0-9]{1,4}-[0-9]{1,4}$' then raise exception 'bad ticket'; end if;
  if (select count(*) from ticket_joins where at > now() - interval '1 minute') >= 40 then raise exception 'busy'; end if;
  begin
    insert into ticket_joins (ticket, name, id_hash) values (t, left(m.first_name || ' ' || m.last_name, 30), m.id_hash) returning id into nid;
  exception when unique_violation then raise exception 'used';
  end;
  update member_devices set last_used = now() where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  return nid;
end $$;

-- Only the cashier's voucher code counts ("218331-10-1"): the name-only ticket check-in gets the same rule.
create or replace function public.ticket_join(p_ticket text, p_name text)
returns bigint language plpgsql volatile security definer set search_path = public as $$
declare t text := left(btrim(coalesce(p_ticket, '')), 120); n text := left(btrim(coalesce(p_name, '')), 30); nid bigint;
begin
  if t !~ '^[0-9]{3,10}-[0-9]{1,4}-[0-9]{1,4}$' then raise exception 'bad ticket'; end if;
  if length(n) < 1 then raise exception 'bad name'; end if;
  if (select count(*) from ticket_joins where at > now() - interval '1 minute') >= 40 then raise exception 'busy'; end if;
  begin
    insert into ticket_joins (ticket, name) values (t, n) returning id into nid;
  exception when unique_violation then raise exception 'used';
  end;
  return nid;
end $$;

revoke all on function public.member_register(text, text, text) from public;
revoke all on function public.member_me(text) from public;
revoke all on function public.member_ticket(text, text) from public;
grant execute on function public.member_register(text, text, text) to anon, authenticated;
grant execute on function public.member_me(text) to anon, authenticated;
grant execute on function public.member_ticket(text, text) to anon, authenticated;

grant select on public.members to authenticated;

select 'members ready' as result;
