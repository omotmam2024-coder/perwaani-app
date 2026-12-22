-- ════════════════════════════════════════════════════════════════════
-- Perwaani: hired flights and their profit
--
-- Run in Supabase: Dashboard, then SQL Editor, then New query. Paste the
-- whole file and press Run. Safe to run again. Run after secure-writes.sql
-- (it uses app_role()).
--
-- What it does:
--   * Adds the flights table: one row per hired plane (date, route,
--     operator, hire cost in $, other costs in $, and the SSP-per-$1 rate
--     for that flight).
--   * Adds a flight_id column to cargo, tickets and bookings, so each item
--     can belong to at most one flight. Deleting a flight frees its items;
--     it never deletes them.
--   * Adds set_flight_load(): links and unlinks a flight's cargo, tickets
--     and bookings in one go. If any item is already on another flight (or
--     doesn't exist), nothing changes.
--   * Who can do what: everyone signed in can read flights; only admin and
--     manager can add, edit and delete them and change their load.
--   * created_by is filled in by the database from the signed-in user's
--     name; whatever the app sends is ignored.
--
-- Runs in one transaction. If any step fails, nothing changes.
-- How to check it worked: see "Check it" at the end of this file.
-- ════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.flights (
  id                text primary key,
  flight_date       date not null,
  route             text not null default 'Juba → Pochalla',
  operator          text not null default '',
  hire_usd          numeric not null default 0 check (hire_usd >= 0),
  other_costs_usd   numeric not null default 0 check (other_costs_usd >= 0),
  other_costs_note  text not null default '',
  rate_ssp_per_usd  numeric check (rate_ssp_per_usd is null or rate_ssp_per_usd > 0),
  created_by        text,
  created_at        timestamptz not null default now()
);

-- Fill created_by from the signed-in user's name; nobody can change it later.
create or replace function public.flights_set_created_by() returns trigger
  language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    select full_name into new.created_by
      from public.app_users where auth_id = auth.uid() limit 1;
  else
    new.created_by := old.created_by;
  end if;
  return new;
end $$;
revoke all on function public.flights_set_created_by() from public, anon, authenticated;

drop trigger if exists flights_set_created_by on public.flights;
create trigger flights_set_created_by before insert or update on public.flights
  for each row execute function public.flights_set_created_by();

-- Link cargo, tickets and bookings to a flight.
alter table public.cargo    add column if not exists flight_id text references public.flights(id) on delete set null;
alter table public.tickets  add column if not exists flight_id text references public.flights(id) on delete set null;
alter table public.bookings add column if not exists flight_id text references public.flights(id) on delete set null;

create index if not exists cargo_flight_id_idx    on public.cargo (flight_id);
create index if not exists tickets_flight_id_idx  on public.tickets (flight_id);
create index if not exists bookings_flight_id_idx on public.bookings (flight_id);

-- Access: not signed in, nothing; signed in, read; admin and manager, write.
alter table public.flights enable row level security;

revoke all on public.flights from anon;
grant select, insert, update, delete on public.flights to authenticated;

drop policy if exists flights_read   on public.flights;
drop policy if exists flights_create on public.flights;
drop policy if exists flights_edit   on public.flights;
drop policy if exists flights_delete on public.flights;

create policy flights_read on public.flights for select to authenticated
  using (public.app_role() is not null);
create policy flights_create on public.flights for insert to authenticated
  with check (public.app_role() in ('admin', 'manager'));
create policy flights_edit on public.flights for update to authenticated
  using (public.app_role() in ('admin', 'manager'))
  with check (public.app_role() in ('admin', 'manager'));
create policy flights_delete on public.flights for delete to authenticated
  using (public.app_role() in ('admin', 'manager'));

-- Set a flight's whole load at once. SECURITY INVOKER, so the row policies
-- of cargo, tickets and bookings still apply to the caller.
create or replace function public.set_flight_load(
  p_flight text, p_cargo text[], p_tickets text[], p_bookings text[]
) returns void
  language plpgsql security invoker set search_path = public
as $$
declare
  n int;
  want int;
begin
  if public.app_role() is null or public.app_role() not in ('admin', 'manager') then
    raise exception 'Not allowed';
  end if;
  if not exists (select 1 from public.flights where id = p_flight) then
    raise exception 'Flight not found';
  end if;

  p_cargo := coalesce(array_remove(p_cargo, null), '{}');
  p_tickets := coalesce(array_remove(p_tickets, null), '{}');
  p_bookings := coalesce(array_remove(p_bookings, null), '{}');

  -- Cargo
  update public.cargo set flight_id = null
    where flight_id = p_flight and not (id = any(p_cargo));
  update public.cargo set flight_id = p_flight
    where id = any(p_cargo) and (flight_id is null or flight_id = p_flight);
  get diagnostics n = row_count;
  select count(distinct x) into want from unnest(p_cargo) x;
  if n < want then
    raise exception 'Some items are already on another flight';
  end if;

  -- Tickets
  update public.tickets set flight_id = null
    where flight_id = p_flight and not (id = any(p_tickets));
  update public.tickets set flight_id = p_flight
    where id = any(p_tickets) and (flight_id is null or flight_id = p_flight);
  get diagnostics n = row_count;
  select count(distinct x) into want from unnest(p_tickets) x;
  if n < want then
    raise exception 'Some items are already on another flight';
  end if;

  -- Bookings
  update public.bookings set flight_id = null
    where flight_id = p_flight and not (id = any(p_bookings));
  update public.bookings set flight_id = p_flight
    where id = any(p_bookings) and (flight_id is null or flight_id = p_flight);
  get diagnostics n = row_count;
  select count(distinct x) into want from unnest(p_bookings) x;
  if n < want then
    raise exception 'Some items are already on another flight';
  end if;
end $$;

revoke all on function public.set_flight_load(text, text[], text[], text[]) from public, anon;
grant execute on function public.set_flight_load(text, text[], text[], text[]) to authenticated;

commit;

-- ════════════════════════════════════════════════════════════════════
-- Check it (run separately; these only read).
--
-- 4 policies on flights, and row security on:
--
--   select policyname, roles, cmd from pg_policies
--   where schemaname = 'public' and tablename = 'flights' order by cmd;
--
--   select relname, relrowsecurity from pg_class where relname = 'flights';
--
-- flight_id exists on all three tables:
--
--   select table_name, column_name from information_schema.columns
--   where table_schema = 'public' and column_name = 'flight_id';
--
-- Try the function without keeping anything (as an admin or manager login;
-- in the SQL Editor there is no login, so this raises 'Not allowed', which
-- is correct). Everything inside begin ... rollback is undone:
--
--   begin;
--   insert into public.flights (id, flight_date) values ('FLT-TEST', current_date);
--   select public.set_flight_load('FLT-TEST', '{}', '{}', '{}');
--   select public.set_flight_load('NO-SUCH', '{}', '{}', '{}');  -- Flight not found
--   rollback;
-- ════════════════════════════════════════════════════════════════════
