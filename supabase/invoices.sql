-- ════════════════════════════════════════════════════════════════════
-- Perwaani: invoice numbers from the database
--
-- Run this ONCE in Supabase: Dashboard, then SQL Editor, then New query.
-- Paste the whole file and press Run. It's safe to run again later;
-- counters and invoices already issued are kept.
--
-- Before, each computer counted invoice numbers on its own, so two clerks
-- could both print INV-2026-0001. Now the database hands out the numbers:
--
--   * invoice_counters  the last number used, one row per year.
--   * invoices          every invoice issued: its number (unique), the record
--                       it is for, the amounts and who issued it.
--   * issue_invoice()   takes the next number and records the invoice in one
--                       locked step, so two clerks at the same moment still
--                       get different numbers.
--
-- Who can issue: admin, manager and staff. Everyone signed in can read the
-- list of invoices. Nobody can edit or delete an issued invoice, so the
-- numbers stay a complete sequence.
--
-- IF INVOICES WERE ALREADY PRINTED THIS YEAR with the old per-computer
-- numbers, set the counter to the highest number used on any computer, so
-- new numbers carry on after it. For example, if the highest was
-- INV-2026-0057, run this once after the script:
--
--     update public.invoice_counters set last_no = 57 where year = 2026;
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

create table if not exists public.invoice_counters (
  year     integer primary key,
  last_no  integer not null default 0 check (last_no >= 0)
);

create table if not exists public.invoices (
  id            bigint generated always as identity primary key,
  invoice_no    text not null unique,              -- INV-2026-0001
  year          integer not null,
  seq           integer not null,
  record_type   text not null check (record_type in ('cargo', 'tickets', 'bookings')),
  record_id     text not null,
  invoice_date  date not null,
  due_date      date,
  tax_pct       numeric not null default 0,
  currency      text,
  subtotal      numeric not null default 0,
  tax           numeric not null default 0,
  total         numeric not null default 0,
  issued_by     text,
  created_at    timestamptz not null default now(),
  unique (year, seq)
);

-- Counters are only touched by issue_invoice(); the invoice list is read-only.
revoke all on public.invoice_counters from anon, authenticated;
revoke all on public.invoices from anon, authenticated;
grant select on public.invoices to authenticated;
alter table public.invoice_counters enable row level security;
alter table public.invoices enable row level security;

drop policy if exists invoices_read on public.invoices;
create policy invoices_read on public.invoices for select to authenticated
  using (public.app_role() is not null);

create or replace function public.issue_invoice(
  p_record_type  text,
  p_record_id    text,
  p_invoice_date date,
  p_due_date     date,
  p_tax_pct      numeric,
  p_currency     text,
  p_subtotal     numeric,
  p_tax          numeric,
  p_total        numeric
) returns public.invoices
  language plpgsql security definer set search_path = public
as $$
declare
  y   integer := extract(year from coalesce(p_invoice_date, current_date))::integer;
  n   integer;
  who text;
  inv public.invoices;
begin
  if coalesce(public.app_role(), '') not in ('admin', 'manager', 'staff') then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- Taking the next number locks this year's counter row until the
  -- transaction ends, so concurrent calls queue up instead of colliding.
  insert into public.invoice_counters as c (year, last_no) values (y, 1)
  on conflict (year) do update set last_no = c.last_no + 1
  returning last_no into n;

  select full_name into who from public.app_users where auth_id = auth.uid() limit 1;

  insert into public.invoices (invoice_no, year, seq, record_type, record_id, invoice_date, due_date,
                               tax_pct, currency, subtotal, tax, total, issued_by)
  values (format('INV-%s-%s', y, lpad(n::text, 4, '0')), y, n, p_record_type, p_record_id,
          coalesce(p_invoice_date, current_date), p_due_date, coalesce(p_tax_pct, 0), p_currency,
          coalesce(p_subtotal, 0), coalesce(p_tax, 0), coalesce(p_total, 0), who)
  returning * into inv;

  return inv;
end $$;

revoke all on function public.issue_invoice(text, text, date, date, numeric, text, numeric, numeric, numeric) from public, anon;
grant execute on function public.issue_invoice(text, text, date, date, numeric, text, numeric, numeric, numeric) to authenticated;

commit;
