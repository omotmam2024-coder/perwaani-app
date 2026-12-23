-- ════════════════════════════════════════════════════════════════════
-- Perwaani: stronger links between tables (23 December 2026)
--
-- Run this ONCE in Supabase: Dashboard, then SQL Editor, then New query.
-- Paste the whole file and press Run. It's safe to run again later.
-- Run it after every other script in this folder: it replaces some functions
-- from audit-fixes.sql.
--
--   1. Invoices are linked to their record, so a record with an invoice can't
--      be deleted.
--   2. Booking and ticket statuses must be one of the app's choices.
--   3. The staff member behind a transfer, flight or invoice is linked to
--      their account as well as named.
--   4. customers: cargo senders, passengers and money senders are linked to
--      one customer each, matched by name. The phone number tells two people
--      with the same name apart. Two spellings of one person can be merged.
--
-- Runs in one transaction. If any step fails, nothing changes.
-- ════════════════════════════════════════════════════════════════════

begin;

-- ── 1. Invoice to record ──
-- record_type and record_id stay as they are; these follow them automatically.
alter table public.invoices
  add column if not exists cargo_id   text generated always as (case when record_type = 'cargo'    then record_id end) stored,
  add column if not exists booking_id text generated always as (case when record_type = 'bookings' then record_id end) stored,
  add column if not exists ticket_id  text generated always as (case when record_type = 'tickets'  then record_id end) stored;
alter table public.invoices drop constraint if exists invoices_cargo_fkey;
alter table public.invoices drop constraint if exists invoices_booking_fkey;
alter table public.invoices drop constraint if exists invoices_ticket_fkey;
alter table public.invoices
  add constraint invoices_cargo_fkey   foreign key (cargo_id)   references public.cargo(id),
  add constraint invoices_booking_fkey foreign key (booking_id) references public.bookings(id),
  add constraint invoices_ticket_fkey  foreign key (ticket_id)  references public.tickets(id);
create index if not exists invoices_cargo_idx   on public.invoices (cargo_id);
create index if not exists invoices_booking_idx on public.invoices (booking_id);
create index if not exists invoices_ticket_idx  on public.invoices (ticket_id);

-- ── 2. Statuses ──
alter table public.bookings drop constraint if exists bookings_status_check;
alter table public.bookings add constraint bookings_status_check
  check (status is not null and status in ('Booked', 'Confirmed', 'Pending', 'Cancelled'));
alter table public.tickets drop constraint if exists tickets_payment_status_check;
alter table public.tickets add constraint tickets_payment_status_check
  check (payment_status is not null and payment_status in ('Paid', 'Partial', 'Pending', 'Cancelled'));

-- ── The triggers from audit-fixes.sql, now ignoring the new link columns:
--    a link isn't part of what people type, so it is no edit, needs no history
--    and may be updated on a paid-out transfer. ──
create or replace function public.link_columns() returns text[]
  language sql immutable set search_path = public
as $$ select array['customer_id', 'received_by_id', 'paid_out_by_id', 'created_by_id'] $$;
revoke all on function public.link_columns() from public, anon;
grant execute on function public.link_columns() to authenticated;

create or replace function public.touch_updated_at() returns trigger
  language plpgsql security invoker set search_path = public
as $$
declare skip text[] := array['flight_id', 'updated_at'] || public.link_columns();
begin
  if tg_op = 'INSERT' then
    new.updated_at := clock_timestamp();
  elsif to_jsonb(new) - skip is distinct from to_jsonb(old) - skip then
    new.updated_at := clock_timestamp();
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end $$;
revoke all on function public.touch_updated_at() from public, anon, authenticated;

create or replace function public.transfers_guard_payout() returns trigger
  language plpgsql set search_path = public
as $$
declare skip text[] := array['remarks', 'updated_at'] || public.link_columns();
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
  if old.status in ('Paid out', 'Refunded') and to_jsonb(new) - skip is distinct from to_jsonb(old) - skip then
    raise exception 'Only the remarks of a % transfer can be changed (payout check).', lower(old.status);
  end if;
  return new;
end $$;
revoke all on function public.transfers_guard_payout() from public, anon, authenticated;

create or replace function public.log_change() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare
  hidden text[] := array['pickup_code', 'updated_at', 'created_at'] || public.link_columns();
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

-- ── 3. Staff ──
-- The name stays on the record if the account is later removed.
alter table public.transfers add column if not exists received_by_id uuid references public.app_users(auth_id) on delete set null;
alter table public.transfers add column if not exists paid_out_by_id uuid references public.app_users(auth_id) on delete set null;
alter table public.flights   add column if not exists created_by_id  uuid references public.app_users(auth_id) on delete set null;
alter table public.invoices  add column if not exists issued_by_id   uuid references public.app_users(auth_id) on delete set null;

-- Earlier records: linked when exactly one account has that name
do $$
declare x record;
begin
  for x in select * from (values ('transfers', 'received_by'), ('transfers', 'paid_out_by'), ('flights', 'created_by'), ('invoices', 'issued_by')) v(t, c) loop
    execute format('update public.%1$I r set %2$I = u.auth_id from (select full_name, min(auth_id::text)::uuid auth_id from public.app_users group by full_name having count(*) = 1) u
      where r.%2$I is null and r.%3$I = u.full_name', x.t, x.c || '_id', x.c);
  end loop;
end $$;

create or replace function public.stamp_staff() returns trigger
  language plpgsql security invoker set search_path = public
as $$
declare by_app boolean := current_user in ('authenticated', 'anon');
begin
  if tg_table_name = 'transfers' then
    if tg_op = 'INSERT' then
      new.received_by_id := auth.uid();
      new.paid_out_by_id := null;
    else
      if by_app then
        new.received_by_id := old.received_by_id;
        new.paid_out_by_id := old.paid_out_by_id;
      elsif old.status <> 'Paid out' and new.status = 'Paid out' then
        new.paid_out_by_id := auth.uid();
      end if;
    end if;
  elsif tg_table_name = 'flights' then
    if tg_op = 'INSERT' then new.created_by_id := auth.uid();
    elsif by_app then new.created_by_id := old.created_by_id; end if;
  elsif tg_op = 'INSERT' then
    new.issued_by_id := auth.uid();
  end if;
  return new;
end $$;
revoke all on function public.stamp_staff() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['transfers', 'flights', 'invoices'] loop
    execute format('drop trigger if exists stamp_staff on public.%I', t);
    execute format('create trigger stamp_staff before insert or update on public.%I for each row execute function public.stamp_staff()', t);
  end loop;
end $$;

-- ── 4. Customers ──
create table if not exists public.customers (
  id          bigint generated always as identity primary key,
  name        text not null,
  phone       text,
  name_key    text not null,   -- lower case, single spaces
  phone_key   text,            -- the last 9 digits
  merged_into bigint references public.customers(id),   -- another spelling of this customer
  created_at  timestamptz not null default now()
);
create unique index if not exists customers_key on public.customers (name_key, coalesce(phone_key, ''));
create index if not exists customers_merged_idx on public.customers (merged_into);
alter table public.customers enable row level security;
revoke all on public.customers from public, anon, authenticated;
grant select on public.customers to authenticated;
drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated
  using ((select public.app_role()) is not null);

-- The customer for a name and phone, added if new. With no phone, a name
-- already known for one person means that person.
create or replace function public.customer_for(p_name text, p_phone text) returns bigint
  language plpgsql security definer set search_path = public
as $$
declare
  nk  text := lower(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'));
  dig text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  pk  text := case when length(dig) >= 7 then right(dig, 9) end;
  c   bigint;
  ids bigint[];
begin
  if nk = '' then return null; end if;
  -- two people saving the same new customer at once: the second waits
  perform pg_advisory_xact_lock(hashtext('customer:' || nk));
  if pk is not null then
    select coalesce(merged_into, id) into c from public.customers where name_key = nk and phone_key = pk;
    if found then return c; end if;
    update public.customers set phone = trim(p_phone), phone_key = pk where name_key = nk and phone_key is null
      returning coalesce(merged_into, id) into c;
    if found then return c; end if;
  else
    select array_agg(distinct coalesce(merged_into, id)) into ids from public.customers where name_key = nk;
    if array_length(ids, 1) = 1 then return ids[1]; end if;
    select coalesce(merged_into, id) into c from public.customers where name_key = nk and phone_key is null;
    if found then return c; end if;
  end if;
  insert into public.customers (name, phone, name_key, phone_key)
    values (regexp_replace(trim(p_name), '\s+', ' ', 'g'), case when pk is not null then trim(p_phone) end, nk, pk)
    returning id into c;
  return c;
end $$;
revoke all on function public.customer_for(text, text) from public, anon, authenticated;

alter table public.cargo     add column if not exists customer_id bigint references public.customers(id);
alter table public.bookings  add column if not exists customer_id bigint references public.customers(id);
alter table public.tickets   add column if not exists customer_id bigint references public.customers(id);
alter table public.transfers add column if not exists customer_id bigint references public.customers(id);
create index if not exists cargo_customer_idx     on public.cargo (customer_id);
create index if not exists bookings_customer_idx  on public.bookings (customer_id);
create index if not exists tickets_customer_idx   on public.tickets (customer_id);
create index if not exists transfers_customer_idx on public.transfers (customer_id);
grant select (customer_id) on public.transfers to authenticated;   -- read column by column

-- Arguments: the table's name column and phone column
create or replace function public.link_customer() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare
  n jsonb := to_jsonb(new);
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
begin
  if coalesce(current_setting('perwaani.merging', true), '') = 'on' then return new; end if;
  -- a booking's ticket belongs to the booking, which has the customer
  if tg_table_name = 'tickets' and n->>'from_booking' is not null then
    new.customer_id := null;
  elsif tg_op = 'UPDATE' and old.customer_id is not null
        and (n->>tg_argv[0], n->>tg_argv[1]) is not distinct from (o->>tg_argv[0], o->>tg_argv[1]) then
    new.customer_id := old.customer_id;
  else
    new.customer_id := public.customer_for(n->>tg_argv[0], n->>tg_argv[1]);
  end if;
  return new;
end $$;
revoke all on function public.link_customer() from public, anon, authenticated;

-- Earlier records: those with a phone first, so the ones without can find them
do $$
declare x record; pass text;
begin
  perform set_config('perwaani.merging', 'on', true);
  foreach pass in array array['<>', '='] loop
    for x in select * from (values ('cargo', 'sender_name', 'sender_contact', 'true'), ('bookings', 'passenger_name', 'phone', 'true'),
        ('tickets', 'passenger_name', 'phone', 'from_booking is null'), ('transfers', 'sender_name', 'sender_phone', 'true')) v(t, n, p, w) loop
      execute format('update public.%1$I set customer_id = public.customer_for(%2$I, %3$I) where customer_id is null and %4$s and trim(coalesce(%3$I, '''')) %5$s ''''',
        x.t, x.n, x.p, x.w, pass);
    end loop;
  end loop;
  perform set_config('perwaani.merging', '', true);
end $$;

do $$
declare x record;
begin
  for x in select * from (values ('cargo', 'sender_name', 'sender_contact'), ('bookings', 'passenger_name', 'phone'),
      ('tickets', 'passenger_name', 'phone'), ('transfers', 'sender_name', 'sender_phone')) v(t, n, p) loop
    execute format('drop trigger if exists link_customer on public.%I', x.t);
    execute format('create trigger link_customer before insert or update on public.%I for each row execute function public.link_customer(%L, %L)', x.t, x.n, x.p);
  end loop;
end $$;

-- Two spellings of one person. The records keep the name written on them, and
-- new ones under either spelling go to the customer that was kept.
create or replace function public.merge_customers(p_keep bigint, p_merge bigint) returns void
  language plpgsql security definer set search_path = public
as $$
declare k public.customers; m public.customers; who text; t text;
begin
  if coalesce(public.app_role(), '') not in ('admin', 'manager') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform 1 from public.customers where id in (p_keep, p_merge) order by id for update;
  select * into k from public.customers where id = p_keep and merged_into is null;
  select * into m from public.customers where id = p_merge and merged_into is null;
  if k.id is null or m.id is null or k.id = m.id then
    raise exception 'These customers have changed. Reload the page and try again.';
  end if;
  perform set_config('perwaani.merging', 'on', true);
  foreach t in array array['cargo', 'bookings', 'tickets', 'transfers'] loop
    execute format('update public.%I set customer_id = $1 where customer_id = $2', t) using k.id, m.id;
  end loop;
  perform set_config('perwaani.merging', '', true);
  update public.customers set merged_into = k.id where id = m.id or merged_into = m.id;
  select full_name into who from public.app_users where auth_id = auth.uid() limit 1;
  insert into public.change_log (user_id, user_name, action, table_name, record_id, label, old_values, new_values)
  values (auth.uid(), who, 'changed', 'customers', m.id::text, m.name || ' is the same person as ' || k.name,
          jsonb_build_object('customer', m.name), jsonb_build_object('customer', k.name));
end $$;
revoke all on function public.merge_customers(bigint, bigint) from public, anon;
grant execute on function public.merge_customers(bigint, bigint) to authenticated;

commit;

-- Let the app's API see the new columns straight away.
notify pgrst, 'reload schema';
