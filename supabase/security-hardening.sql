-- ════════════════════════════════════════════════════════════════════
-- Perwaani: security hardening (23 December 2026)
--
-- Run this ONCE in Supabase: Dashboard, then SQL Editor, then New query.
-- Paste the whole file and press Run. It's safe to run again later.
-- Run it after every other script in this folder.
--
--   1. User accounts: the app may only change a role. Adding and removing
--      goes through the admin-users function. Role changes are in the history.
--   2. Looking up a transfer's pickup code is in the history.
--      So is every wrong code, and 5 of them pause that payout for 15 minutes.
--   3. Transfers only take the app's three currencies, and start as Waiting.
--   4. Every amount must be a real number (not NaN or Infinity).
--   5. A table, function or counter added later starts closed to visitors.
--
-- Runs in one transaction. If any step fails, nothing changes.
-- ════════════════════════════════════════════════════════════════════

begin;

-- ── 1. User accounts ──
revoke all on public.app_users from anon, authenticated;
grant select on public.app_users to authenticated;          -- which rows: app_users_read
grant update (role) on public.app_users to authenticated;   -- admins only, never their own: app_users_edit
drop policy if exists app_users_create on public.app_users;
drop policy if exists app_users_delete on public.app_users;
alter table public.app_users alter column auth_id set not null, alter column role set not null;

alter table public.change_log drop constraint if exists change_log_action_check;
alter table public.change_log add constraint change_log_action_check
  check (action in ('added', 'changed', 'deleted', 'viewed', 'refused'));

create or replace function public.log_role_change() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare who text;
begin
  select full_name into who from public.app_users where auth_id = auth.uid() limit 1;
  insert into public.change_log (user_id, user_name, action, table_name, record_id, label, old_values, new_values)
  values (auth.uid(), coalesce(who, 'System'), 'changed', 'app_users', new.id::text, coalesce(new.full_name, new.email),
          jsonb_build_object('role', old.role), jsonb_build_object('role', new.role));
  return null;
end $$;
revoke all on function public.log_role_change() from public, anon, authenticated;
drop trigger if exists log_role_change on public.app_users;
create trigger log_role_change after update on public.app_users
  for each row when (old.role is distinct from new.role) execute function public.log_role_change();

-- ── 2. Pickup codes ── (no longer "stable": it writes to the history)
create or replace function public.transfer_pickup_code(p_id text) returns text
  language plpgsql volatile security definer set search_path = public
as $$
declare t public.transfers; who text;
begin
  if coalesce(public.app_role(), '') not in ('admin', 'manager', 'staff') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into t from public.transfers where id = p_id;
  if not found then return null; end if;
  select full_name into who from public.app_users where auth_id = auth.uid() limit 1;
  insert into public.change_log (user_id, user_name, action, table_name, record_id, label)
  values (auth.uid(), who, 'viewed', 'transfers', t.id, concat_ws(' ', t.ref, t.sender_name, 'to', t.receiver_name));
  return t.pickup_code;
end $$;
revoke all on function public.transfer_pickup_code(text) from public, anon;
grant execute on function public.transfer_pickup_code(text) to authenticated;

-- Paying out: as in transfers.sql, plus the limit and log for wrong codes.
-- A wrong code is answered with status 400 instead of "raise", because raising
-- would also undo the line in the history. That needs a json result.
drop function if exists public.pay_out_transfer(text, text, text, text);
create function public.pay_out_transfer(
  p_id text, p_code text, p_collector text, p_collector_id text
) returns jsonb
  language plpgsql volatile security definer set search_path = public
as $$
declare
  max_wrong constant int := 5;
  pause constant interval := interval '15 minutes';
  t     public.transfers;
  who   text;
  wrong int;
  since timestamptz;
begin
  if coalesce(public.app_role(), '') not in ('admin', 'manager', 'staff') then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- the lock makes tries on one transfer wait for each other, so none is missed
  select * into t from public.transfers where id = p_id for update;
  if not found then
    raise exception 'not found';
  end if;
  if t.status <> 'Waiting' then
    raise exception 'already closed';
  end if;

  select count(*), max(at) into wrong, since from public.change_log
   where table_name = 'transfers' and record_id = t.id and action = 'refused' and at > clock_timestamp() - pause;
  if wrong >= max_wrong then
    raise exception 'too many wrong codes, wait % min', greatest(1, ceil(extract(epoch from since + pause - clock_timestamp()) / 60));
  end if;

  select full_name into who from public.app_users where auth_id = auth.uid() limit 1;

  if t.pickup_code is distinct from trim(coalesce(p_code, '')) then
    wrong := wrong + 1;
    insert into public.change_log (at, user_id, user_name, action, table_name, record_id, label, new_values)
    values (clock_timestamp(), auth.uid(), who, 'refused', 'transfers', t.id,
            concat_ws(' ', t.ref, t.sender_name, 'to', t.receiver_name), jsonb_build_object('wrong_codes', wrong));
    perform set_config('response.status', '400', true);
    return jsonb_build_object('message', case when wrong >= max_wrong
      then format('too many wrong codes, wait %s min', extract(epoch from pause)::int / 60)
      else format('wrong code, %s left', max_wrong - wrong) end);
  end if;

  -- lets the guard trigger accept this one change (reset when the transaction ends)
  perform set_config('perwaani.paying_out', 'on', true);
  update public.transfers
     set status         = 'Paid out',
         paid_out_at    = now(),
         paid_out_by    = coalesce(who, 'unknown'),
         collector_name = nullif(trim(coalesce(p_collector, '')), ''),
         collector_id   = nullif(trim(coalesce(p_collector_id, '')), '')
   where id = p_id
  returning * into t;

  return to_jsonb(t);
end $$;
revoke all on function public.pay_out_transfer(text, text, text, text) from public, anon;
grant execute on function public.pay_out_transfer(text, text, text, text) to authenticated;

-- ── 3. Currencies ──
alter table public.transfers drop constraint if exists transfers_currency_check;
alter table public.transfers add constraint transfers_currency_check
  check (sent_currency in ('SSP', 'ETB', 'USD') and payout_currency in ('SSP', 'ETB', 'USD'));

-- A new transfer is always waiting for pickup. Without this, one could be
-- recorded as already refunded or cancelled by going round the app.
create or replace function public.transfers_start_waiting() returns trigger
  language plpgsql set search_path = public
as $$
begin
  if new.status is distinct from 'Waiting' then
    raise exception 'A new transfer has to start as Waiting. Save it first, then change its status.';
  end if;
  return new;
end $$;
revoke all on function public.transfers_start_waiting() from public, anon, authenticated;
drop trigger if exists transfers_start_waiting on public.transfers;
create trigger transfers_start_waiting before insert on public.transfers
  for each row execute function public.transfers_start_waiting();

-- ── 4. Real amounts ── (NaN counts as larger than Infinity, so this refuses both)
do $$
declare t record;
begin
  for t in
    select c.table_name, string_agg(format('%I < %L', c.column_name, 'Infinity'), ' and ' order by c.column_name) as rule
      from information_schema.columns c
     where c.table_schema = 'public' and c.data_type = 'numeric'
       and c.table_name in ('cargo', 'bookings', 'tickets', 'transfers', 'flights', 'invoices')
     group by c.table_name
  loop
    execute format('alter table public.%I drop constraint if exists %I', t.table_name, t.table_name || '_real_amounts_check');
    execute format('alter table public.%I add constraint %I check (%s)', t.table_name, t.table_name || '_real_amounts_check', t.rule);
  end loop;
end $$;

-- ── 5. Closed by default ──
-- Counters are only used by the database's own functions.
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

commit;

-- Let the app's API see the changes straight away.
notify pgrst, 'reload schema';
