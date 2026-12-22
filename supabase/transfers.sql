-- ════════════════════════════════════════════════════════════════════
-- Perwaani: money transfers
--
-- Run this ONCE in Supabase: Dashboard, then SQL Editor, then New query.
-- Paste the whole file and press Run. It's safe to run again later;
-- existing transfers are kept.
--
-- What it adds:
--   * A "transfers" table for money sent between offices (Juba, Pochalla,
--     Gambella, Pinyudo, Abobo, Dimma and others).
--   * The same role rules as the other registers:
--       admin    read, record, edit, delete
--       manager  read, record, edit (cancel or refund)
--       staff    read, record, pay out
--       viewer   read
--     People who aren't signed in get nothing.
--   * pay_out_transfer(): the only way to mark a transfer as paid out.
--     It checks the receiver's pickup code inside the database, so the
--     check can't be skipped, and records which staff member paid it.
--
-- Runs in one transaction. If any step fails, nothing changes.
-- ════════════════════════════════════════════════════════════════════

begin;

-- The signed-in user's role (same as in secure-writes.sql).
create or replace function public.app_role() returns text
  language sql stable security definer set search_path = public
as $$ select role from public.app_users where auth_id = auth.uid() limit 1 $$;
revoke all on function public.app_role() from public, anon;
grant execute on function public.app_role() to authenticated;

create table if not exists public.transfers (
  id               text primary key,
  ref              text not null unique,          -- TRF-0001
  transfer_date    date,
  sender_name      text,
  sender_phone     text,
  sender_office    text,
  receiver_name    text,
  receiver_phone   text,
  receiver_office  text,
  amount_sent      numeric not null default 0,
  sent_currency    text not null default 'SSP',
  fee              numeric not null default 0,
  rate             numeric,                       -- sent currency per 1 payout currency
  payout_amount    numeric not null default 0,
  payout_currency  text not null default 'ETB',
  amount_paid      numeric,                       -- what the sender has paid so far
  pickup_code      text not null,
  status           text not null default 'Waiting'
                   check (status in ('Waiting', 'Paid out', 'Cancelled', 'Refunded')),
  paid_out_at      timestamptz,
  paid_out_by      text,
  collector_name   text,
  collector_id     text,
  remarks          text,
  created_at       timestamptz not null default now()
);
-- Who took the sender's money; filled in by transfers-received-by.sql's trigger.
alter table public.transfers add column if not exists received_by text;

-- Access: nothing for visitors; roles for signed-in users.
revoke all on public.transfers from anon;
-- Signed-in users can read every column except the pickup code. Staff and
-- above get a code only through transfer_pickup_code() below, to reprint a
-- receipt; viewers never see codes. The app always names the columns it reads.
revoke all on public.transfers from authenticated;
grant insert, update, delete on public.transfers to authenticated;
grant select (id, ref, transfer_date, sender_name, sender_phone, sender_office,
              receiver_name, receiver_phone, receiver_office, amount_sent, sent_currency,
              fee, rate, payout_amount, payout_currency, amount_paid, status,
              paid_out_at, paid_out_by, collector_name, collector_id, remarks, created_at, received_by)
  on public.transfers to authenticated;
alter table public.transfers enable row level security;

drop policy if exists transfers_read   on public.transfers;
drop policy if exists transfers_create on public.transfers;
drop policy if exists transfers_edit   on public.transfers;
drop policy if exists transfers_delete on public.transfers;

create policy transfers_read on public.transfers for select to authenticated
  using (public.app_role() is not null);
create policy transfers_create on public.transfers for insert to authenticated
  with check (public.app_role() in ('admin', 'manager', 'staff'));
create policy transfers_edit on public.transfers for update to authenticated
  using (public.app_role() in ('admin', 'manager'))
  with check (public.app_role() in ('admin', 'manager'));
create policy transfers_delete on public.transfers for delete to authenticated
  using (public.app_role() = 'admin');

-- References (TRF-0001, ...) come from the database. The app works out a
-- reference from the transfers it has loaded, so two clerks saving at the same
-- moment would pick the same one; this trigger replaces it with the next
-- number from a counter that never repeats, and a reference can't be changed
-- after it's issued. The counter starts after the highest reference already
-- saved and never moves backwards when the script runs again. A save the
-- database refuses still uses up its number, so references can skip a number
-- now and then; they never repeat.
create sequence if not exists public.transfer_ref_seq;
select setval('public.transfer_ref_seq', greatest(
  1,
  coalesce((select max(nullif(substring(ref from 'TRF-(\d+)'), '')::bigint) from public.transfers), 0),
  (select last_value from public.transfer_ref_seq where is_called)
), (select count(*) > 0 from public.transfers) or (select is_called from public.transfer_ref_seq));

create or replace function public.transfers_assign_ref() returns trigger
  language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.ref := 'TRF-' || lpad(nextval('public.transfer_ref_seq')::text, 4, '0');
  else
    new.ref := old.ref;   -- a transfer keeps its reference
  end if;
  return new;
end $$;
revoke all on function public.transfers_assign_ref() from public, anon, authenticated;

drop trigger if exists transfers_assign_ref on public.transfers;
create trigger transfers_assign_ref before insert or update on public.transfers
  for each row execute function public.transfers_assign_ref();

-- The payout record can only be written by pay_out_transfer() below. This stops
-- anyone, managers and admins included, from marking a transfer paid without
-- the pickup code, reopening a paid transfer (so it could be paid twice), or
-- changing who collected it. Remarks on a paid transfer can still be edited.
create or replace function public.transfers_guard_payout() returns trigger
  language plpgsql set search_path = public
as $$
begin
  if coalesce(current_setting('perwaani.paying_out', true), '') = 'on' then
    return new;  -- the change comes from pay_out_transfer()
  end if;
  if tg_op = 'INSERT' then
    if new.status = 'Paid out' or new.paid_out_at is not null or new.paid_out_by is not null
       or new.collector_name is not null or new.collector_id is not null then
      raise exception 'A new transfer cannot start as paid out. Use Pay out (payout check).';
    end if;
    return new;
  end if;
  if old.status = 'Paid out' and new.status <> 'Paid out' then
    raise exception 'A paid-out transfer cannot be reopened (payout check).';
  end if;
  if old.status <> 'Paid out' and new.status = 'Paid out' then
    raise exception 'Use Pay out with the pickup code to mark a transfer paid out (payout check).';
  end if;
  if (new.paid_out_at, new.paid_out_by, new.collector_name, new.collector_id)
     is distinct from (old.paid_out_at, old.paid_out_by, old.collector_name, old.collector_id) then
    raise exception 'The payout record cannot be edited (payout check).';
  end if;
  return new;
end $$;

drop trigger if exists transfers_guard_payout on public.transfers;
create trigger transfers_guard_payout before insert or update on public.transfers
  for each row execute function public.transfers_guard_payout();

-- Paid-out and refunded transfers are the record of money handed over, so
-- nobody can delete them, admins included. Waiting and cancelled transfers
-- can still be deleted by an admin, for example one entered by mistake.
create or replace function public.transfers_keep_records() returns trigger
  language plpgsql set search_path = public
as $$
begin
  if old.status in ('Paid out', 'Refunded') then
    raise exception 'A % transfer cannot be deleted; it is kept as the record of the money.', lower(old.status);
  end if;
  return old;
end $$;

drop trigger if exists transfers_keep_records on public.transfers;
create trigger transfers_keep_records before delete on public.transfers
  for each row execute function public.transfers_keep_records();

-- The pickup code for one transfer, for staff and above (to reprint a receipt).
create or replace function public.transfer_pickup_code(p_id text) returns text
  language plpgsql stable security definer set search_path = public
as $$
declare code text;
begin
  if coalesce(public.app_role(), '') not in ('admin', 'manager', 'staff') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select pickup_code into code from public.transfers where id = p_id;
  return code;
end $$;
revoke all on function public.transfer_pickup_code(text) from public, anon;
grant execute on function public.transfer_pickup_code(text) to authenticated;

-- Paying out. Staff can't edit transfers directly, so this function does the
-- one change they're allowed: Waiting to Paid out, with the right code.
create or replace function public.pay_out_transfer(
  p_id text, p_code text, p_collector text, p_collector_id text
) returns public.transfers
  language plpgsql security definer set search_path = public
as $$
declare
  t   public.transfers;
  who text;
begin
  if coalesce(public.app_role(), '') not in ('admin', 'manager', 'staff') then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select * into t from public.transfers where id = p_id for update;
  if not found then
    raise exception 'not found';
  end if;
  if t.status <> 'Waiting' then
    raise exception 'already closed';
  end if;
  if t.pickup_code <> trim(coalesce(p_code, '')) then
    raise exception 'wrong code';
  end if;

  select full_name into who from public.app_users where auth_id = auth.uid() limit 1;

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

  return t;
end $$;

revoke all on function public.pay_out_transfer(text, text, text, text) from public, anon;
grant execute on function public.pay_out_transfer(text, text, text, text) to authenticated;

commit;
