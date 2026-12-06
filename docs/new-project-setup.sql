-- Dan Karting: FULL setup for a NEW Supabase project, all files in one (supabase-setup, staff-sync, heat-history, checkin, checkin-id, security, rides).
-- BEFORE running: create the staff user admin@dankarting.app in Authentication -> Users (so it lands on the staff list).
-- Supabase -> SQL Editor -> New query -> paste ALL -> Run. Safe to run again. The last table should say OK on every row.

-- ===================== supabase-setup.sql =====================
-- Dan Karting: public timing board (read-only for everyone, writes only for signed-in staff)
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.

create table if not exists public.live_board (
  id         text primary key default 'main',
  data       jsonb not null default '{}'::jsonb,   -- current heat, drivers, laps, timer
  updated_at timestamptz not null default now()
);

insert into public.live_board (id) values ('main') on conflict (id) do nothing;

alter table public.live_board enable row level security;

-- Anyone (the public website) may READ the board.
drop policy if exists "public can read board" on public.live_board;
create policy "public can read board" on public.live_board
  for select to anon, authenticated using (true);

-- Only signed-in staff accounts may WRITE it (the cashier/track app).
drop policy if exists "staff can update board" on public.live_board;
create policy "staff can update board" on public.live_board
  for update to authenticated using (true) with check (true);

-- Push every change to connected phones in real time.
do $$ begin
  alter publication supabase_realtime add table public.live_board;
exception when duplicate_object then null; end $$;

-- ===================== staff-sync.sql =====================
-- Dan Karting: one shared state for all staff computers (forms, cashier, queue, heats, track, history).
-- Run once: Supabase -> SQL Editor -> New query -> paste all -> Run. Safe to run again.

-- 1) Shared staff state: only signed-in staff can read or write it (unpaid sign-ups stay private).
create table if not exists public.staff_state (
  id         text primary key,                 -- 'core' (sign-ups, queue, heats, track) and 'hist' (finished heats)
  data       jsonb,
  rev        bigint not null default 0,        -- goes up by one on every save; stops two computers overwriting each other
  updated_at timestamptz not null default now()
);
insert into public.staff_state (id) values ('core'), ('hist') on conflict (id) do nothing;
alter table public.staff_state enable row level security;
drop policy if exists "staff read state" on public.staff_state;
create policy "staff read state" on public.staff_state for select to authenticated using (true);
drop policy if exists "staff write state" on public.staff_state;
create policy "staff write state" on public.staff_state for update to authenticated using (true) with check (true);
do $$ begin
  alter publication supabase_realtime add table public.staff_state;
exception when duplicate_object then null; end $$;

-- 2) Permanent heat archive (same as heat-history.sql; skipped if it already exists).
create table if not exists public.heat_history (
  id   text primary key,
  at   timestamptz not null,
  data jsonb not null
);
create index if not exists heat_history_at on public.heat_history (at desc);
alter table public.heat_history enable row level security;
drop policy if exists "public can read history" on public.heat_history;
create policy "public can read history" on public.heat_history for select to anon, authenticated using (true);
drop policy if exists "staff can add history" on public.heat_history;
create policy "staff can add history" on public.heat_history for insert to authenticated with check (true);

-- ===================== heat-history.sql =====================
-- Dan Karting: permanent heat archive (one row per finished heat).
-- Anyone may read (the public site can show history); only signed-in staff may add. Nobody can edit or delete from the app.
create table if not exists public.heat_history (
  id   text primary key,          -- <heatId>-<finish time ms>
  at   timestamptz not null,      -- when the heat finished
  data jsonb not null             -- the full result (drivers, karts, laps, best, total)
);
create index if not exists heat_history_at on public.heat_history (at desc);
alter table public.heat_history enable row level security;
drop policy if exists "public can read history" on public.heat_history;
create policy "public can read history" on public.heat_history for select to anon, authenticated using (true);
drop policy if exists "staff can add history" on public.heat_history;
create policy "staff can add history" on public.heat_history for insert to authenticated with check (true);

-- ===================== checkin.sql =====================
-- Dan Karting: customer check-in with a phone number (QR at the counter -> ?join page).
-- Run once: Supabase -> SQL Editor -> New query -> paste all -> Run. Safe to run again.
--
-- Privacy: the public page can NOT read these tables. It only calls two functions:
--   checkin_lookup(phone)  -> the saved first names for that phone, shortened ("דני כ.")
--   checkin_submit(...)    -> adds a check-in for the cashier and remembers new names for next time
-- Signed-in staff read the check-ins and the customer list. No ID numbers are stored.

-- 1) Customers: one row per phone number, with the names that came with it.
create table if not exists public.drivers (
  phone      text primary key,                  -- digits only, e.g. 0521234567
  names      text[] not null default '{}',
  created_at timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  visits     int not null default 0
);
alter table public.drivers enable row level security;
drop policy if exists "staff read drivers" on public.drivers;
create policy "staff read drivers" on public.drivers for select to authenticated using (true);
drop policy if exists "staff edit drivers" on public.drivers;
create policy "staff edit drivers" on public.drivers for update to authenticated using (true) with check (true);
drop policy if exists "staff delete drivers" on public.drivers;
create policy "staff delete drivers" on public.drivers for delete to authenticated using (true);

-- 2) Check-ins waiting for a staff computer to pick them up into "ממתינים לתשלום".
create table if not exists public.checkins (
  id       bigserial primary key,
  at       timestamptz not null default now(),
  phone    text not null,
  names    text[] not null,
  minutes  int not null default 10,
  claimed  boolean not null default false
);
create index if not exists checkins_open on public.checkins (claimed, at);
alter table public.checkins enable row level security;
drop policy if exists "staff read checkins" on public.checkins;
create policy "staff read checkins" on public.checkins for select to authenticated using (true);
drop policy if exists "staff update checkins" on public.checkins;
create policy "staff update checkins" on public.checkins for update to authenticated using (true) with check (true);
do $$ begin
  alter publication supabase_realtime add table public.checkins;
exception when duplicate_object then null; end $$;

-- 3) Public: saved names for a phone, shortened (first name + first letter of the family name).
create or replace function public.checkin_lookup(p_phone text)
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce((
    select array_agg(split_part(n, ' ', 1) || case when position(' ' in n) > 0 then ' ' || left(split_part(n, ' ', 2), 1) || '.' else '' end order by i)
    from drivers d, unnest(d.names) with ordinality as u(n, i)
    where d.phone = regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')
  ), '{}');
$$;

-- 4) Public: check in. p_pick = positions (1-based) of saved names that are coming, p_new = new names typed now.
create or replace function public.checkin_submit(p_phone text, p_pick int[], p_new text[], p_minutes int)
returns bigint language plpgsql volatile security definer set search_path = public as $$
declare
  ph    text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  saved text[];
  fresh text[];
  going text[];
  nid   bigint;
begin
  if ph !~ '^0[0-9]{8,9}$' then raise exception 'bad phone'; end if;
  select names into saved from drivers where phone = ph;
  saved := coalesce(saved, '{}');
  select coalesce(array_agg(x), '{}') into fresh from (
    select distinct on (lower(t)) t as x
    from (select left(btrim(regexp_replace(n, '\s+', ' ', 'g')), 24) as t from unnest(coalesce(p_new, '{}')) n) a
    where t <> '' and not (lower(t) = any (select lower(s) from unnest(saved) s))
  ) b;
  select coalesce(array_agg(saved[i] order by i), '{}') into going
    from unnest(coalesce(p_pick, '{}')) i where i between 1 and coalesce(array_length(saved, 1), 0);
  going := going || fresh;
  if coalesce(array_length(going, 1), 0) = 0 then raise exception 'no names'; end if;
  if array_length(going, 1) > 20 or coalesce(array_length(saved, 1), 0) + coalesce(array_length(fresh, 1), 0) > 40 then raise exception 'too many names'; end if;
  -- the same phone twice within a minute: keep the first one
  if exists (select 1 from checkins where phone = ph and at > now() - interval '1 minute') then raise exception 'too soon'; end if;
  insert into drivers (phone, names, visits) values (ph, fresh, 1)
    on conflict (phone) do update set names = drivers.names || fresh, last_seen = now(), visits = drivers.visits + 1;
  insert into checkins (phone, names, minutes) values (ph, going, case when p_minutes >= 20 then 20 else 10 end) returning id into nid;
  return nid;
end $$;

-- 5) Staff: take every open check-in exactly once (two staff computers never both take the same one).
create or replace function public.checkin_claim()
returns setof public.checkins language sql volatile security invoker set search_path = public as $$
  update checkins set claimed = true where id in (
    select id from checkins where not claimed order by at for update skip locked
  ) returning *;
$$;

revoke all on function public.checkin_lookup(text) from public;
revoke all on function public.checkin_submit(text, int[], text[], int) from public;
revoke all on function public.checkin_claim() from public;
grant execute on function public.checkin_lookup(text) to anon, authenticated;
grant execute on function public.checkin_submit(text, int[], text[], int) to anon, authenticated;
grant execute on function public.checkin_claim() to authenticated;

-- ===================== checkin-id.sql =====================
-- Dan Karting: check-in with an ID number (ת"ז) instead of a phone. Run AFTER checkin-all.sql (already done).
-- Run once: Supabase -> SQL Editor -> New query -> paste all -> Run. Safe to run again.
--
-- The ID number is NEVER stored. The database keeps only a fingerprint (sha256 of the number + a secret salt that
-- exists only in this database), which cannot be turned back into the number. The cashier sees only the last 3 digits.

-- 1) Secret salt, made once. No policies = nobody can read it through the website.
create table if not exists public.checkin_secret (
  id   int primary key default 1 check (id = 1),
  salt text not null default gen_random_uuid()::text
);
insert into public.checkin_secret (id) values (1) on conflict (id) do nothing;
alter table public.checkin_secret enable row level security;

-- 2) Customers by ID fingerprint.
create table if not exists public.id_customers (
  id_hash    text primary key,
  names      text[] not null default '{}',
  created_at timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  visits     int not null default 0
);
alter table public.id_customers enable row level security;
drop policy if exists "staff read id customers" on public.id_customers;
create policy "staff read id customers" on public.id_customers for select to authenticated using (true);

alter table public.checkins add column if not exists tz_tail text;
alter table public.checkins add column if not exists id_hash text;
alter table public.checkins alter column phone set default '';

-- 3) Helpers: valid Israeli ID (check digit) and its fingerprint.
create or replace function public.tz_ok(t text) returns boolean language plpgsql immutable as $$
declare s int := 0; n int; i int;
begin
  if t !~ '^[0-9]{9}$' or t = '000000000' then return false; end if;
  for i in 1..9 loop
    n := substr(t, i, 1)::int * (case when i % 2 = 0 then 2 else 1 end);
    if n > 9 then n := n - 9; end if;
    s := s + n;
  end loop;
  return s % 10 = 0;
end $$;

create or replace function public.tz_hash(t text) returns text language sql stable security definer set search_path = public as $$
  select encode(sha256(convert_to((select salt from checkin_secret where id = 1) || ':' || t, 'UTF8')), 'hex');
$$;
revoke all on function public.tz_hash(text) from public, anon, authenticated;

-- 4) Public: saved names for an ID, shortened ("דני כ.").
create or replace function public.checkin_lookup_id(p_tz text)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare t text := lpad(regexp_replace(coalesce(p_tz, ''), '\D', '', 'g'), 9, '0');
begin
  if not tz_ok(t) then raise exception 'bad id'; end if;
  return coalesce((
    select array_agg(split_part(n, ' ', 1) || case when position(' ' in n) > 0 then ' ' || left(split_part(n, ' ', 2), 1) || '.' else '' end order by i)
    from id_customers c, unnest(c.names) with ordinality as u(n, i)
    where c.id_hash = tz_hash(t)
  ), '{}');
end $$;

-- 5) Public: check in with an ID. p_pick = positions (1-based) of saved names coming, p_new = names typed now.
create or replace function public.checkin_submit_id(p_tz text, p_pick int[], p_new text[], p_minutes int)
returns bigint language plpgsql volatile security definer set search_path = public as $$
declare
  t     text := lpad(regexp_replace(coalesce(p_tz, ''), '\D', '', 'g'), 9, '0');
  h     text;
  saved text[];
  fresh text[];
  going text[];
  nid   bigint;
begin
  if not tz_ok(t) then raise exception 'bad id'; end if;
  h := tz_hash(t);
  select names into saved from id_customers where id_hash = h;
  saved := coalesce(saved, '{}');
  select coalesce(array_agg(x), '{}') into fresh from (
    select distinct on (lower(s0)) s0 as x
    from (select left(btrim(regexp_replace(n, '\s+', ' ', 'g')), 24) as s0 from unnest(coalesce(p_new, '{}')) n) a
    where s0 <> '' and not (lower(s0) = any (select lower(s) from unnest(saved) s))
  ) b;
  select coalesce(array_agg(saved[i] order by i), '{}') into going
    from unnest(coalesce(p_pick, '{}')) i where i between 1 and coalesce(array_length(saved, 1), 0);
  going := going || fresh;
  if coalesce(array_length(going, 1), 0) = 0 then raise exception 'no names'; end if;
  if array_length(going, 1) > 20 or coalesce(array_length(saved, 1), 0) + coalesce(array_length(fresh, 1), 0) > 40 then raise exception 'too many names'; end if;
  if exists (select 1 from checkins where id_hash = h and at > now() - interval '1 minute') then raise exception 'too soon'; end if;
  insert into id_customers (id_hash, names, visits) values (h, fresh, 1)
    on conflict (id_hash) do update set names = id_customers.names || fresh, last_seen = now(), visits = id_customers.visits + 1;
  insert into checkins (phone, id_hash, tz_tail, names, minutes) values ('', h, right(t, 3), going, case when p_minutes >= 20 then 20 else 10 end) returning id into nid;
  return nid;
end $$;

revoke all on function public.checkin_lookup_id(text) from public;
revoke all on function public.checkin_submit_id(text, int[], text[], int) from public;
grant execute on function public.checkin_lookup_id(text) to anon, authenticated;
grant execute on function public.checkin_submit_id(text, int[], text[], int) to anon, authenticated;

-- ===================== security.sql =====================
-- Dan Karting: security hardening. Run once AFTER the earlier files. Safe to run again.
-- Supabase -> SQL Editor -> New query -> paste all -> Run. The last query prints a check table (all rows should say OK).
--
-- What this does:
--  1. Staff = an explicit list (public.staff_users), not "anyone who is signed in". Even if someone manages to create an
--     account (sign-ups switched on by mistake), they get nothing.
--  2. Every staff table: readable / writable by staff only. The public site can only read the board and finished heats.
--  3. Removes the old phone / SMS check-in functions (the page now uses the ID number).
--  4. Limits how fast strangers can use the two public check-in functions (stops floods and guessing ID numbers).

-- 1) Staff list: every account that exists right now is staff (only the owner could create accounts so far).
create table if not exists public.staff_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email   text,
  added   timestamptz not null default now()
);
alter table public.staff_users enable row level security;
drop policy if exists "staff see own row" on public.staff_users;
create policy "staff see own row" on public.staff_users for select to authenticated using (user_id = auth.uid());
insert into public.staff_users (user_id, email) select id, email from auth.users on conflict (user_id) do nothing;
-- To add a NEW staff member later: create the user in Authentication -> Users, then run (with their user name):
--   insert into public.staff_users (user_id, email) select id, email from auth.users where email = 'NAME@dankarting.app';
-- To remove one: delete from public.staff_users where email = 'NAME@dankarting.app';

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff_users where user_id = auth.uid());
$$;
revoke all on function public.is_staff() from public;
grant execute on function public.is_staff() to anon, authenticated;

-- 2) Staff tables: staff only. Drop every existing policy first so nothing older stays open.
do $$
declare r record;
begin
  for r in select tablename, policyname from pg_policies where schemaname = 'public'
           and tablename in ('live_board','staff_state','heat_history','drivers','checkins','id_customers','customers','checkin_sms','checkin_codes','checkin_secret')
  loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- the public board: everyone reads, staff update
alter table public.live_board enable row level security;
create policy "public can read board" on public.live_board for select to anon, authenticated using (true);
create policy "staff can update board" on public.live_board for update to authenticated using (public.is_staff()) with check (public.is_staff());
-- finished heats: everyone reads, staff add
alter table public.heat_history enable row level security;
create policy "public can read history" on public.heat_history for select to anon, authenticated using (true);
create policy "staff can add history" on public.heat_history for insert to authenticated with check (public.is_staff());
-- shared staff state (registrations, queue, heats): staff only
alter table public.staff_state enable row level security;
create policy "staff read state" on public.staff_state for select to authenticated using (public.is_staff());
create policy "staff write state" on public.staff_state for update to authenticated using (public.is_staff()) with check (public.is_staff());
-- check-ins waiting at the cashier: staff only (the public adds them only through checkin_submit_id)
alter table public.checkins enable row level security;
create policy "staff read checkins" on public.checkins for select to authenticated using (public.is_staff());
create policy "staff update checkins" on public.checkins for update to authenticated using (public.is_staff()) with check (public.is_staff());
-- returning customers (ID fingerprints + names): staff read only
alter table public.id_customers enable row level security;
create policy "staff read id customers" on public.id_customers for select to authenticated using (public.is_staff());
-- old phone customers table, SMS settings, codes, salt: no policies at all = closed to the website, staff included
do $$ begin
  if to_regclass('public.drivers') is not null then execute 'alter table public.drivers enable row level security'; end if;
  if to_regclass('public.checkin_sms') is not null then execute 'alter table public.checkin_sms enable row level security'; end if;
  if to_regclass('public.checkin_codes') is not null then execute 'alter table public.checkin_codes enable row level security'; end if;
end $$;
alter table public.checkin_secret enable row level security;

-- 3) Old phone / SMS functions are not used any more: remove them.
drop function if exists public.checkin_lookup(text);
drop function if exists public.checkin_lookup(text, text);
drop function if exists public.checkin_submit(text, int[], text[], int);
drop function if exists public.checkin_submit(text, int[], text[], int, text);
drop function if exists public.checkin_send_code(text);
drop function if exists public.checkin_verify(text, text);
drop function if exists public.checkin_pass_ok(text, text);

-- Staff: take open check-ins (staff only).
create or replace function public.checkin_claim()
returns setof public.checkins language plpgsql volatile security invoker set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'staff only'; end if;
  return query update checkins set claimed = true where id in (
    select id from checkins where not claimed order by at for update skip locked
  ) returning *;
end $$;
revoke all on function public.checkin_claim() from public, anon;
grant execute on function public.checkin_claim() to authenticated;

-- 4) Rate limits for the two public functions (whole site, since the database cannot see who is calling).
create table if not exists public.checkin_rate (
  id   bigserial primary key,
  at   timestamptz not null default now(),
  kind text not null
);
create index if not exists checkin_rate_at on public.checkin_rate (kind, at);
alter table public.checkin_rate enable row level security;

create or replace function public.checkin_throttle(p_kind text, p_max int, p_window interval) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  delete from checkin_rate where at < now() - interval '1 hour';
  if (select count(*) from checkin_rate where kind = p_kind and at > now() - p_window) >= p_max then
    raise exception 'busy';
  end if;
  insert into checkin_rate (kind) values (p_kind);
end $$;
revoke all on function public.checkin_throttle(text, int, interval) from public, anon, authenticated;

-- lookup: at most 120 in 5 minutes for the whole venue (a busy evening uses far less); stops guessing ID numbers
create or replace function public.checkin_lookup_id(p_tz text)
returns text[] language plpgsql volatile security definer set search_path = public as $$
declare t text := lpad(regexp_replace(coalesce(p_tz, ''), '\D', '', 'g'), 9, '0');
begin
  if not tz_ok(t) then raise exception 'bad id'; end if;
  perform checkin_throttle('lookup', 120, interval '5 minutes');
  return coalesce((
    select array_agg(split_part(n, ' ', 1) || case when position(' ' in n) > 0 then ' ' || left(split_part(n, ' ', 2), 1) || '.' else '' end order by i)
    from id_customers c, unnest(c.names) with ordinality as u(n, i)
    where c.id_hash = tz_hash(t)
  ), '{}');
end $$;

-- submit: at most 60 in 5 minutes for the whole venue, one per ID per minute (stops flooding the cashier list)
create or replace function public.checkin_submit_id(p_tz text, p_pick int[], p_new text[], p_minutes int)
returns bigint language plpgsql volatile security definer set search_path = public as $$
declare
  t     text := lpad(regexp_replace(coalesce(p_tz, ''), '\D', '', 'g'), 9, '0');
  h     text;
  saved text[];
  fresh text[];
  going text[];
  nid   bigint;
begin
  if not tz_ok(t) then raise exception 'bad id'; end if;
  h := tz_hash(t);
  if exists (select 1 from checkins where id_hash = h and at > now() - interval '1 minute') then raise exception 'too soon'; end if;
  perform checkin_throttle('submit', 60, interval '5 minutes');
  select names into saved from id_customers where id_hash = h;
  saved := coalesce(saved, '{}');
  select coalesce(array_agg(x), '{}') into fresh from (
    select distinct on (lower(s0)) s0 as x
    from (select left(btrim(regexp_replace(n, '[\s<>]+', ' ', 'g')), 24) as s0 from unnest(coalesce(p_new, '{}')) n) a
    where s0 <> '' and not (lower(s0) = any (select lower(s) from unnest(saved) s))
  ) b;
  select coalesce(array_agg(saved[i] order by i), '{}') into going
    from unnest(coalesce(p_pick, '{}')) i where i between 1 and coalesce(array_length(saved, 1), 0);
  going := going || fresh;
  if coalesce(array_length(going, 1), 0) = 0 then raise exception 'no names'; end if;
  if array_length(going, 1) > 5 or coalesce(array_length(saved, 1), 0) + coalesce(array_length(fresh, 1), 0) > 10 then raise exception 'too many names'; end if;
  insert into id_customers (id_hash, names, visits) values (h, fresh, 1)
    on conflict (id_hash) do update set names = id_customers.names || fresh, last_seen = now(), visits = id_customers.visits + 1;
  insert into checkins (phone, id_hash, tz_tail, names, minutes) values ('', h, right(t, 3), going, case when p_minutes >= 20 then 20 else 10 end) returning id into nid;
  return nid;
end $$;

revoke all on function public.checkin_lookup_id(text) from public;
revoke all on function public.checkin_submit_id(text, int[], text[], int) from public;
grant execute on function public.checkin_lookup_id(text) to anon, authenticated;
grant execute on function public.checkin_submit_id(text, int[], text[], int) to anon, authenticated;
revoke all on function public.tz_hash(text) from public, anon, authenticated;

-- 5) Check table: every row should say OK.
select item, case when ok then 'OK' else 'PROBLEM' end as result from (
  select 'staff accounts on the list: ' || (select count(*) from public.staff_users)::text as item, (select count(*) from public.staff_users) > 0 as ok
  union all
  select 'RLS on: ' || c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
  union all
  select 'policy open to anon: ' || tablename || ' / ' || policyname || ' (' || cmd || ')',
         (cmd = 'SELECT' and tablename in ('live_board', 'heat_history'))
    from pg_policies where schemaname = 'public' and 'anon' = any (roles)
  union all
  select 'policy for signed-in without staff check: ' || tablename || ' / ' || policyname, false
    from pg_policies where schemaname = 'public' and 'authenticated' = any (roles)
      and coalesce(qual, '') not like '%is_staff%' and coalesce(with_check, '') not like '%is_staff%'
      and not (cmd = 'SELECT' and tablename in ('live_board', 'heat_history'))
      and not (tablename = 'staff_users' and coalesce(qual, '') like '%auth.uid()%')
  union all
  select 'public function: ' || p.proname, p.proname in ('checkin_lookup_id', 'checkin_submit_id', 'is_staff')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
      and p.proname not in ('tz_ok', 'checkin_norm')
) x order by ok, item;

-- ===================== rides.sql =====================
-- Dan Karting: every customer's rides (best lap, history) for the customers' area. Run AFTER security.sql. Safe to run again.
-- Supabase -> SQL Editor -> New query -> paste all -> Run.
--
-- A ride is saved by the staff computer when a heat is saved, for drivers who checked in with their ID.
-- Rides are keyed by the ID fingerprint (never the ID number). Strangers cannot read the table; a customer sees
-- their own rides only by typing their ID number on the site (rate limited, like the check-in).

create table if not exists public.rides (
  id       text primary key,                 -- heat + time + driver: saving the same heat twice adds nothing
  id_hash  text not null,
  at       timestamptz not null,
  heat_num int,
  minutes  int,
  kart     int,
  pos      int,
  of_n     int,
  best_ms  int,
  laps     int,
  total_ms int
);
create index if not exists rides_by_customer on public.rides (id_hash, at desc);
alter table public.rides enable row level security;
drop policy if exists "staff add rides" on public.rides;
create policy "staff add rides" on public.rides for insert to authenticated with check (public.is_staff());
drop policy if exists "staff read rides" on public.rides;
create policy "staff read rides" on public.rides for select to authenticated using (public.is_staff());

-- The cashier's copy of a check-in carries the ID fingerprint, so the staff computer can file the ride under it.
-- (checkin_claim already returns every column of checkins, including id_hash.)

-- Public: my name, best lap and rides, by ID number.
create or replace function public.my_rides(p_tz text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  t text := lpad(regexp_replace(coalesce(p_tz, ''), '\D', '', 'g'), 9, '0');
  h text;
  nm text;
begin
  if not tz_ok(t) then raise exception 'bad id'; end if;
  perform checkin_throttle('lookup', 120, interval '5 minutes');
  h := tz_hash(t);
  select names[1] into nm from id_customers where id_hash = h;
  if nm is null then return jsonb_build_object('known', false); end if;
  return jsonb_build_object(
    'known', true,
    'name', split_part(nm, ' ', 1) || case when position(' ' in nm) > 0 then ' ' || left(split_part(nm, ' ', 2), 1) || '.' else '' end,
    'visits', (select visits from id_customers where id_hash = h),
    'best', (select min(best_ms) from rides where id_hash = h and best_ms > 0),
    'rides', coalesce((select jsonb_agg(jsonb_build_object('at', at, 'heat', heat_num, 'minutes', minutes, 'kart', kart, 'pos', pos, 'of', of_n, 'best', best_ms, 'laps', laps) order by at desc)
                       from (select * from rides where id_hash = h order by at desc limit 100) r), '[]'::jsonb)
  );
end $$;
revoke all on function public.my_rides(text) from public;
grant execute on function public.my_rides(text) to anon, authenticated;

-- ===================== table access (new Supabase projects no longer grant this by default) =====================
-- Row level security above still decides WHICH rows each role sees; these only open the doors it guards.
grant usage on schema public to anon, authenticated;
grant select on public.live_board, public.heat_history to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- New check-in numbers must not repeat numbers the staff computers still remember from an older server
-- (the cashier skips a check-in whose number it already knows).
select setval('public.checkins_id_seq', greatest(100000, (select coalesce(max(id),0) from public.checkins)), true);

-- ===================== final: staff list + check =====================
insert into public.staff_users (user_id, email) select id, email from auth.users on conflict (user_id) do nothing;
-- 5) Check table: every row should say OK.
select item, case when ok then 'OK' else 'PROBLEM' end as result from (
  select 'staff accounts on the list: ' || (select count(*) from public.staff_users)::text as item, (select count(*) from public.staff_users) > 0 as ok
  union all
  select 'RLS on: ' || c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
  union all
  select 'policy open to anon: ' || tablename || ' / ' || policyname || ' (' || cmd || ')',
         (cmd = 'SELECT' and tablename in ('live_board', 'heat_history'))
    from pg_policies where schemaname = 'public' and 'anon' = any (roles)
  union all
  select 'policy for signed-in without staff check: ' || tablename || ' / ' || policyname, false
    from pg_policies where schemaname = 'public' and 'authenticated' = any (roles)
      and coalesce(qual, '') not like '%is_staff%' and coalesce(with_check, '') not like '%is_staff%'
      and not (cmd = 'SELECT' and tablename in ('live_board', 'heat_history'))
      and not (tablename = 'staff_users' and coalesce(qual, '') like '%auth.uid()%')
  union all
  select 'public function: ' || p.proname, p.proname in ('checkin_lookup_id', 'checkin_submit_id', 'is_staff', 'my_rides')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
      and p.proname not in ('tz_ok', 'checkin_norm')
) x order by ok, item;
