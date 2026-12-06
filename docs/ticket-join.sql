-- Dan Karting: ticket self check-in (owner 2026-12-06). Run ONCE in Supabase > SQL Editor (after new-project-setup.sql).
-- The customer scans the venue QR, types a name and scans the QR on the ticket from the cashier.
-- Each ticket number can be used once per day. Staff computers take new rows and put the person in the open heat.

create table if not exists public.ticket_joins (
  id bigserial primary key,
  at timestamptz not null default now(),
  day date not null default ((now() at time zone 'Asia/Jerusalem')::date),
  ticket text not null,
  name text not null,
  claimed boolean not null default false
);
create unique index if not exists ticket_joins_once on public.ticket_joins (ticket, day);
create index if not exists ticket_joins_open on public.ticket_joins (claimed, at);
alter table public.ticket_joins enable row level security;
drop policy if exists "staff read ticket_joins" on public.ticket_joins;
create policy "staff read ticket_joins" on public.ticket_joins for select to authenticated using (public.is_staff());
drop policy if exists "staff update ticket_joins" on public.ticket_joins;
create policy "staff update ticket_joins" on public.ticket_joins for update to authenticated using (public.is_staff()) with check (public.is_staff());
grant select, update on public.ticket_joins to authenticated;
do $$ begin
  alter publication supabase_realtime add table public.ticket_joins;
exception when duplicate_object then null; end $$;

-- Customer (no login): register one ticket. Errors: 'bad ticket', 'bad name', 'used', 'busy'.
create or replace function public.ticket_join(p_ticket text, p_name text)
returns bigint language plpgsql volatile security definer set search_path = public as $$
declare t text := left(btrim(coalesce(p_ticket, '')), 120); n text := left(btrim(coalesce(p_name, '')), 30); nid bigint;
begin
  if length(t) < 3 then raise exception 'bad ticket'; end if;
  if length(n) < 1 then raise exception 'bad name'; end if;
  if (select count(*) from ticket_joins where at > now() - interval '1 minute') >= 40 then raise exception 'busy'; end if;
  begin
    insert into ticket_joins (ticket, name) values (t, n) returning id into nid;
  exception when unique_violation then raise exception 'used';
  end;
  return nid;
end $$;

-- Staff: take every new ticket check-in exactly once.
create or replace function public.ticket_claim()
returns setof public.ticket_joins language plpgsql volatile security invoker set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'staff only'; end if;
  return query update ticket_joins set claimed = true where id in (
    select id from ticket_joins where not claimed order by at for update skip locked
  ) returning *;
end $$;

revoke all on function public.ticket_join(text, text) from public;
revoke all on function public.ticket_claim() from public;
grant execute on function public.ticket_join(text, text) to anon, authenticated;
grant execute on function public.ticket_claim() to authenticated;
