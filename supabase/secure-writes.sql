-- ════════════════════════════════════════════════════════════════════
-- Perwaani: lock the database to signed-in users and their roles
--
-- Run this ONCE in Supabase: Dashboard, then SQL Editor, then New query.
-- Paste the whole file and press Run.
--
-- Run it only AFTER the app version that sends the user's login with
-- every save is live (commit "Send database writes as the signed-in user").
-- If you run it before, the old app can't save anything until the new
-- version is deployed.
--
-- What it does:
--   * Visitors who aren't signed in (the public "anon" key) can no
--     longer read or change anything.
--   * Signed-in users get exactly what the app's roles promise:
--       admin    read, create, edit, delete, manage users
--       manager  read, create, edit
--       staff    read, create
--       viewer   read
--   * An account with no row in app_users (for example one someone
--     created through the public sign-up) can't see any records.
--   * Admins can't change their own role or remove themselves.
--
-- The whole script runs in one transaction. If any step fails, nothing
-- changes.
-- ════════════════════════════════════════════════════════════════════

begin;

-- Safety check: never lock everyone out.
do $$
begin
  if not exists (select 1 from public.app_users where role = 'admin' and auth_id is not null) then
    raise exception 'No admin found in app_users. Add one before running this script, or nobody will be able to manage users afterwards.';
  end if;
end $$;

-- The signed-in user's role. SECURITY DEFINER lets the policies below read
-- app_users without tripping over app_users' own policies.
create or replace function public.app_role() returns text
  language sql stable security definer set search_path = public
as $$ select role from public.app_users where auth_id = auth.uid() limit 1 $$;

revoke all on function public.app_role() from public, anon;
grant execute on function public.app_role() to authenticated;

-- Remove every existing policy on these tables, whatever it was called,
-- so no old "allow everyone" rule survives next to the new ones.
do $$
declare p record;
begin
  for p in
    select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in ('cargo', 'tickets', 'bookings', 'app_users')
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

-- Not signed in: no access at all.
revoke all on public.cargo, public.tickets, public.bookings, public.app_users from anon;
grant select, insert, update, delete on public.cargo, public.tickets, public.bookings, public.app_users to authenticated;

-- Cargo, tickets and bookings follow the app's roles.
do $$
declare t text;
begin
  foreach t in array array['cargo', 'tickets', 'bookings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format($p$create policy %I on public.%I for select to authenticated
                     using (public.app_role() is not null)$p$, t || '_read', t);
    execute format($p$create policy %I on public.%I for insert to authenticated
                     with check (public.app_role() in ('admin', 'manager', 'staff'))$p$, t || '_create', t);
    execute format($p$create policy %I on public.%I for update to authenticated
                     using (public.app_role() in ('admin', 'manager'))
                     with check (public.app_role() in ('admin', 'manager'))$p$, t || '_edit', t);
    execute format($p$create policy %I on public.%I for delete to authenticated
                     using (public.app_role() = 'admin')$p$, t || '_delete', t);
  end loop;
end $$;

-- app_users: everyone can read their own row (the app needs it at sign-in);
-- only admins see and manage the rest.
alter table public.app_users enable row level security;

create policy app_users_read on public.app_users for select to authenticated
  using (auth_id = auth.uid() or public.app_role() = 'admin');

create policy app_users_create on public.app_users for insert to authenticated
  with check (public.app_role() = 'admin');

create policy app_users_edit on public.app_users for update to authenticated
  using (public.app_role() = 'admin' and auth_id <> auth.uid())
  with check (public.app_role() = 'admin');

create policy app_users_delete on public.app_users for delete to authenticated
  using (public.app_role() = 'admin' and auth_id <> auth.uid());

commit;

-- ════════════════════════════════════════════════════════════════════
-- Check it worked (run separately). You should see 4 policies on each
-- table and rowsecurity = true for all four tables:
--
--   select tablename, policyname, roles, cmd from pg_policies
--   where schemaname = 'public' and tablename in ('cargo','tickets','bookings','app_users')
--   order by tablename, cmd;
--
--   select relname, relrowsecurity from pg_class
--   where relname in ('cargo','tickets','bookings','app_users');
-- ════════════════════════════════════════════════════════════════════
