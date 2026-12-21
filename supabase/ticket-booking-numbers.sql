-- ════════════════════════════════════════════════════════════════════
-- Perwaani: ticket and booking numbers from the database
--
-- Run this ONCE in Supabase: Dashboard, then SQL Editor, then New query.
-- Paste the whole file and press Run. It's safe to run again later.
--
-- Before, the app worked out the next ticket number (1001, 1002, ...) and
-- booking ID (BKG-0001, ...) from the records already loaded in the
-- browser, so two clerks saving at the same moment got the same number.
-- Now the database gives every new ticket and booking its number:
--
--   * A counter for each, starting after the highest number already saved,
--     so existing tickets and bookings keep their numbers.
--   * A trigger that sets the number on every new ticket or booking. It
--     ignores any number the app sends, so even an old copy of the app still
--     open on someone's computer can't create a duplicate.
--   * Numbers can't be changed after they're issued.
--   * Numbers must be unique. If duplicates already exist, the script keeps
--     going without that rule and lists them in the output (look for
--     NOTICE). Fix or remove the duplicates, then run the script again to
--     add the rule.
--
-- Runs in one transaction. If any step fails, nothing changes.
-- ════════════════════════════════════════════════════════════════════

begin;

create sequence if not exists public.ticket_no_seq;
create sequence if not exists public.booking_no_seq;

-- Start each counter after the highest number already saved (tickets begin
-- at 1001 when there are none, as the app did). Re-running never moves a
-- counter backwards.
select setval('public.ticket_no_seq', greatest(
  1000,
  coalesce((select max(nullif(regexp_replace(ticket_no::text, '\D', '', 'g'), '')::bigint) from public.tickets), 0),
  (select last_value from public.ticket_no_seq where is_called)
));
select setval('public.booking_no_seq', greatest(
  1,
  coalesce((select max(nullif(substring(booking_id from 'BKG-(\d+)'), '')::bigint) from public.bookings), 0),
  (select last_value from public.booking_no_seq where is_called)
), (select count(*) > 0 from public.bookings) or (select is_called from public.booking_no_seq));

create or replace function public.assign_ticket_no() returns trigger
  language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.ticket_no := nextval('public.ticket_no_seq');
  else
    new.ticket_no := old.ticket_no;   -- a ticket keeps its number
  end if;
  return new;
end $$;

create or replace function public.assign_booking_id() returns trigger
  language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.booking_id := 'BKG-' || lpad(nextval('public.booking_no_seq')::text, 4, '0');
  else
    new.booking_id := old.booking_id; -- a booking keeps its ID
  end if;
  return new;
end $$;

revoke all on function public.assign_ticket_no() from public, anon, authenticated;
revoke all on function public.assign_booking_id() from public, anon, authenticated;

drop trigger if exists assign_ticket_no on public.tickets;
create trigger assign_ticket_no before insert or update on public.tickets
  for each row execute function public.assign_ticket_no();

drop trigger if exists assign_booking_id on public.bookings;
create trigger assign_booking_id before insert or update on public.bookings
  for each row execute function public.assign_booking_id();

-- Uniqueness: added only when the numbers already saved have no duplicates.
do $$
declare dups text;
begin
  if not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'tickets_ticket_no_unique') then
    select string_agg(ticket_no::text, ', ') into dups
      from (select ticket_no from public.tickets where ticket_no is not null group by ticket_no having count(*) > 1) d;
    if dups is null then
      create unique index tickets_ticket_no_unique on public.tickets (ticket_no);
    else
      raise notice 'Duplicate ticket numbers already saved: %. New tickets will not repeat, but the uniqueness rule was not added. Fix these, then run this script again.', dups;
    end if;
  end if;

  if not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'bookings_booking_id_unique') then
    select string_agg(booking_id, ', ') into dups
      from (select booking_id from public.bookings where booking_id is not null group by booking_id having count(*) > 1) d;
    if dups is null then
      create unique index bookings_booking_id_unique on public.bookings (booking_id);
    else
      raise notice 'Duplicate booking IDs already saved: %. New bookings will not repeat, but the uniqueness rule was not added. Fix these, then run this script again.', dups;
    end if;
  end if;
end $$;

commit;
