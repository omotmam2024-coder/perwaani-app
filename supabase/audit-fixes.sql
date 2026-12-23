-- ════════════════════════════════════════════════════════════════════
-- Perwaani: fixes from the audit of 23 December 2026
--
-- Run this ONCE in Supabase: Dashboard, then SQL Editor, then New query.
-- Paste the whole file and press Run. It's safe to run again later.
-- Run every other script in this folder first.
--
--   1. updated_at on every register, so the app can refuse a save that is
--      based on an old copy of the record.
--   2. Limits on amounts: nothing negative, nothing paid beyond the amount due.
--   3. New records can't be put on a flight as they're added.
--   4. Paid-out and refunded transfers are locked, except their remarks.
--   5. A ticket's payment status follows the money, not the booking's status.
--   6. Invoices: the database works out the figures from the saved record and
--      keeps a copy of what was printed.
--   7. change_log: who added, changed or deleted what. Only admins can read
--      it, and nobody can change it.
--   8. Corrects tickets wrongly marked Pending, and the spelling "Ciggarettes".
--
-- Runs in one transaction. If any step fails, nothing changes.
-- ════════════════════════════════════════════════════════════════════

begin;

-- ── 8. Corrections to saved records (first, so they aren't logged) ──
update public.tickets set payment_status = 'Paid'
  where from_booking is not null and payment_status = 'Pending' and amount_paid is null;
update public.cargo set description = 'Cigarettes' where description = 'Ciggarettes';

-- ── 1. When a record last changed ──
-- A change that only puts the record on a flight doesn't count: it isn't part
-- of the form people edit.
create or replace function public.touch_updated_at() returns trigger
  language plpgsql security invoker set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.updated_at := clock_timestamp();
  elsif to_jsonb(new) - 'flight_id' - 'updated_at' is distinct from to_jsonb(old) - 'flight_id' - 'updated_at' then
    new.updated_at := clock_timestamp();
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end $$;
revoke all on function public.touch_updated_at() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['cargo', 'bookings', 'tickets', 'transfers', 'flights'] loop
    execute format('alter table public.%I add column if not exists updated_at timestamptz not null default now()', t);
    -- z_: runs after the triggers that fill in numbers and references
    execute format('drop trigger if exists z_touch_updated_at on public.%I', t);
    execute format('create trigger z_touch_updated_at before insert or update on public.%I for each row execute function public.touch_updated_at()', t);
    execute format('revoke truncate, references, trigger on public.%I from authenticated', t);
  end loop;
end $$;
-- transfers are read column by column (the pickup code is hidden)
grant select (updated_at) on public.transfers to authenticated;

-- ── 2. Limits on amounts (blank paid = paid in full) ──
alter table public.cargo drop constraint if exists cargo_amounts_check;
alter table public.cargo add constraint cargo_amounts_check
  check (amount >= 0 and unit_price >= 0 and qty >= 0 and amount_paid >= 0 and amount_paid <= amount + 0.01);
alter table public.bookings drop constraint if exists bookings_amounts_check;
alter table public.bookings add constraint bookings_amounts_check
  check (total >= 0 and fare >= 0 and taxes >= 0 and amount_paid >= 0 and amount_paid <= total + 0.01);
alter table public.tickets drop constraint if exists tickets_amounts_check;
alter table public.tickets add constraint tickets_amounts_check
  check (fees >= 0 and amount_paid >= 0 and amount_paid <= fees + 0.01);
alter table public.transfers drop constraint if exists transfers_amounts_check;
alter table public.transfers add constraint transfers_amounts_check
  check (amount_sent >= 0 and fee >= 0 and rate >= 0 and payout_amount >= 0
         and amount_paid >= 0 and amount_paid <= amount_sent + fee + 0.01);

-- ── 3. Records join a flight through set_flight_load(), never as they're added ──
create or replace function public.no_flight_on_insert() returns trigger
  language plpgsql security invoker set search_path = public
as $$
begin
  if new.flight_id is not null and current_user in ('authenticated', 'anon') then
    raise exception 'Add the record first, then put it on a flight from the Flights page.';
  end if;
  return new;
end $$;
revoke all on function public.no_flight_on_insert() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['cargo', 'bookings', 'tickets'] loop
    execute format('drop trigger if exists no_flight_on_insert on public.%I', t);
    execute format('create trigger no_flight_on_insert before insert on public.%I for each row execute function public.no_flight_on_insert()', t);
  end loop;
end $$;

-- ── 4. Transfers: a paid-out or refunded transfer is the record of the money ──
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
  if old.status = 'Refunded' and new.status <> 'Refunded' then
    raise exception 'A refunded transfer cannot be reopened. Record a new transfer instead (payout check).';
  end if;
  if old.status <> 'Paid out' and new.status = 'Paid out' then
    raise exception 'Use Pay out with the pickup code to mark a transfer paid out (payout check).';
  end if;
  if (new.paid_out_at, new.paid_out_by, new.collector_name, new.collector_id)
     is distinct from (old.paid_out_at, old.paid_out_by, old.collector_name, old.collector_id) then
    raise exception 'The payout record cannot be edited (payout check).';
  end if;
  if old.status in ('Paid out', 'Refunded')
     and to_jsonb(new) - 'remarks' - 'updated_at' is distinct from to_jsonb(old) - 'remarks' - 'updated_at' then
    raise exception 'Only the remarks of a % transfer can be changed (payout check).', lower(old.status);
  end if;
  return new;
end $$;
revoke all on function public.transfers_guard_payout() from public, anon, authenticated;
revoke all on function public.transfers_keep_records() from public, anon, authenticated;

-- ── 5. A booking's ticket: same as booking-tickets.sql except the payment status ──
create or replace function public.sync_booking_ticket() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare
  pay text := case
    when new.status = 'Cancelled' then 'Cancelled'
    when new.amount_paid is null or new.amount_paid >= coalesce(new.total, 0) then 'Paid'
    when new.amount_paid > 0 then 'Partial'
    else 'Pending' end;
begin
  -- update first: "insert ... on conflict" would use up a ticket number every time
  update public.tickets set
    date = coalesce(new.departure_date, new.booking_date),
    passenger_name = new.passenger_name, phone = new.phone,
    from_location = new.from_location, to_location = new.to_location,
    flight_no = new.flight_no, weight_kg = new.luggage_kg,
    check_in_time = new.check_in_time, departure_time = new.departure_time,
    arrival_time = new.arrival_time, remarks = new.remarks,
    fees = new.total, amount_paid = new.amount_paid, payment_status = pay
  where from_booking = new.id;
  if not found then
    insert into public.tickets (id, from_booking, date, passenger_name, phone, from_location, to_location,
      flight_no, weight_kg, check_in_time, departure_time, arrival_time, remarks, fees, amount_paid, payment_status)
    values ('TKT-' || new.id, new.id, coalesce(new.departure_date, new.booking_date), new.passenger_name, new.phone,
      new.from_location, new.to_location, new.flight_no, new.luggage_kg, new.check_in_time, new.departure_time,
      new.arrival_time, new.remarks, new.total, new.amount_paid, pay);
  end if;
  return null;
end $$;
revoke all on function public.sync_booking_ticket() from public, anon, authenticated;

-- ── 6. Invoices ──
alter table public.invoices add column if not exists details jsonb;

-- What an invoice for this record says: customer, lines, amount and what was
-- paid so far. Null when the record doesn't exist.
create or replace function public.invoice_details(p_type text, p_id text) returns jsonb
  language plpgsql stable security definer set search_path = public
as $$
declare d jsonb;
begin
  if p_type = 'cargo' then
    select jsonb_build_object('currency', 'SSP', 'cancelled', false, 'method', payment_method,
      'bill', jsonb_build_object('name', sender_name, 'phone', sender_contact,
        'route', coalesce(sender_location, '') || ' to ' || coalesce(receiver_location, '')),
      'lines', jsonb_build_array(jsonb_build_object('desc', description, 'date', receiving_date, 'wt', unit_kg,
        'unitPrice', unit_price, 'qty', qty, 'amount', amount)),
      'subtotal', coalesce(amount, 0), 'paid', coalesce(amount_paid, amount, 0))
      into d from public.cargo where id = p_id;
  elsif p_type = 'bookings' then
    select jsonb_build_object('currency', '$', 'cancelled', coalesce(status = 'Cancelled', false),
      'bill', jsonb_build_object('name', passenger_name, 'phone', phone,
        'route', coalesce(from_location, '') || ' to ' || coalesce(to_location, '')),
      'lines', jsonb_build_array(
        jsonb_build_object('desc', 'Flight fare, ' || coalesce(seat_class, ''), 'date', booking_date, 'wt', luggage_kg,
          'unitPrice', fare, 'qty', 1, 'amount', fare),
        jsonb_build_object('desc', 'Taxes and fees', 'date', booking_date, 'wt', '', 'unitPrice', coalesce(taxes, 0),
          'qty', 1, 'amount', coalesce(taxes, 0))),
      'subtotal', coalesce(total, 0), 'paid', coalesce(amount_paid, total, 0))
      into d from public.bookings where id = p_id;
  elsif p_type = 'tickets' then
    select jsonb_build_object('currency', '$', 'cancelled', coalesce(payment_status = 'Cancelled', false),
      'bill', jsonb_build_object('name', passenger_name, 'phone', phone,
        'route', coalesce(from_location, '') || ' to ' || coalesce(to_location, '')),
      'lines', jsonb_build_array(jsonb_build_object(
        'desc', 'Flight ticket, ' || coalesce(from_location, '') || ' to ' || coalesce(to_location, ''),
        'date', date, 'wt', weight_kg, 'unitPrice', fees, 'qty', 1, 'amount', fees)),
      'subtotal', coalesce(fees, 0), 'paid', coalesce(amount_paid, fees, 0))
      into d from public.tickets where id = p_id;
  end if;
  return d;
end $$;
revoke all on function public.invoice_details(text, text) from public, anon, authenticated;

-- Same inputs as before, so a page opened before this change still works, but
-- the currency and money it sends are ignored.
create or replace function public.issue_invoice(
  p_record_type text, p_record_id text, p_invoice_date date, p_due_date date,
  p_tax_pct numeric, p_currency text, p_subtotal numeric, p_tax numeric, p_total numeric
) returns public.invoices
  language plpgsql security definer set search_path = public
as $$
declare
  y   integer := extract(year from coalesce(p_invoice_date, current_date))::integer;
  pct numeric := coalesce(p_tax_pct, 0);
  d   jsonb;
  sub numeric;
  tax_due numeric;
  n   integer;
  who text;
  inv public.invoices;
begin
  if coalesce(public.app_role(), '') not in ('admin', 'manager', 'staff') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if pct < 0 or pct > 100 then
    raise exception 'Tax must be from 0 to 100 percent.';
  end if;
  d := public.invoice_details(p_record_type, p_record_id);
  if d is null then
    raise exception 'That record no longer exists. Reload the page.';
  end if;
  if (d->>'cancelled')::boolean then
    raise exception 'This record is cancelled, so it can''t be invoiced.';
  end if;
  sub := (d->>'subtotal')::numeric;
  tax_due := round(sub * pct / 100, 2);

  -- Taking the next number locks this year's counter row until the
  -- transaction ends, so concurrent calls queue up instead of colliding.
  insert into public.invoice_counters as c (year, last_no) values (y, 1)
  on conflict (year) do update set last_no = c.last_no + 1
  returning last_no into n;

  select full_name into who from public.app_users where auth_id = auth.uid() limit 1;

  insert into public.invoices (invoice_no, year, seq, record_type, record_id, invoice_date, due_date,
                               tax_pct, currency, subtotal, tax, total, issued_by, details)
  values (format('INV-%s-%s', y, lpad(n::text, 4, '0')), y, n, p_record_type, p_record_id,
          coalesce(p_invoice_date, current_date), p_due_date, pct, d->>'currency',
          sub, tax_due, sub + tax_due, who, d)
  returning * into inv;
  return inv;
end $$;
revoke all on function public.issue_invoice(text, text, date, date, numeric, text, numeric, numeric, numeric) from public, anon;
grant execute on function public.issue_invoice(text, text, date, date, numeric, text, numeric, numeric, numeric) to authenticated;

-- Invoices issued before this keep a copy too, if the record still says the same amount.
update public.invoices i set details = x.d
  from (select id, public.invoice_details(record_type, record_id) d from public.invoices where details is null) x
  where x.id = i.id and x.d is not null and (x.d->>'subtotal')::numeric = i.subtotal;

-- ── 7. History ──
create table if not exists public.change_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  user_id    uuid,
  user_name  text,
  action     text not null check (action in ('added', 'changed', 'deleted')),
  table_name text not null,
  record_id  text not null,
  label      text,
  old_values jsonb,   -- changed: only the fields that changed; deleted: the whole record
  new_values jsonb
);
create index if not exists change_log_record_idx on public.change_log (table_name, record_id);
alter table public.change_log enable row level security;
revoke all on public.change_log from public, anon, authenticated;
grant select on public.change_log to authenticated;
drop policy if exists change_log_read on public.change_log;
create policy change_log_read on public.change_log for select to authenticated
  using ((select public.app_role()) = 'admin');

create or replace function public.log_change() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare
  hidden text[] := array['pickup_code', 'updated_at', 'created_at'];
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) - hidden end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) - hidden end;
  r jsonb := coalesce(n, o);
  who text;
begin
  -- a booking's ticket only repeats the booking, which is logged itself
  if tg_table_name = 'tickets' and r->>'from_booking' is not null then return null; end if;
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(key, value) into o from jsonb_each(to_jsonb(old) - hidden) where value is distinct from to_jsonb(new)->key;
    if o is null then return null; end if;   -- nothing changed
    select jsonb_object_agg(key, value) into n from jsonb_each(to_jsonb(new) - hidden) where o ? key;
  end if;
  select full_name into who from public.app_users where auth_id = auth.uid() limit 1;
  insert into public.change_log (user_id, user_name, action, table_name, record_id, label, old_values, new_values)
  values (auth.uid(), coalesce(who, 'System'),
    case tg_op when 'INSERT' then 'added' when 'UPDATE' then 'changed' else 'deleted' end,
    tg_table_name, r->>'id',
    case tg_table_name
      when 'cargo'     then concat_ws(' to ', r->>'sender_name', r->>'receiver_name')
      when 'bookings'  then concat_ws(' ', r->>'booking_id', r->>'passenger_name')
      when 'tickets'   then concat_ws(' ', '#' || (r->>'ticket_no'), r->>'passenger_name')
      when 'transfers' then concat_ws(' ', r->>'ref', r->>'sender_name', 'to', r->>'receiver_name')
      else concat_ws(' ', r->>'flight_date', r->>'route') end,
    o, n);
  return null;
end $$;
revoke all on function public.log_change() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['cargo', 'bookings', 'tickets', 'transfers', 'flights'] loop
    execute format('drop trigger if exists log_change on public.%I', t);
    execute format('create trigger log_change after insert or update or delete on public.%I for each row execute function public.log_change()', t);
  end loop;
end $$;

commit;

-- Let the app's API see the new columns straight away.
notify pgrst, 'reload schema';
