-- ════════════════════════════════════════════════════════════════════
-- Perwaani: every booking issues its own ticket
--
-- Run this ONCE in Supabase: Dashboard, then SQL Editor, then New query.
-- Paste the whole file and press Run. It's safe to run again later.
-- Needs supabase/ticket-booking-numbers.sql and supabase/flights.sql first.
--
--   * Saving a booking creates its ticket. Changing the booking changes the
--     ticket; cancelling it cancels the ticket; deleting it deletes the ticket.
--   * The booking holds the passenger and the money. The ticket is the
--     travel document, so the app counts the money on the booking only.
--   * Nobody can add a ticket by hand, or change or delete a booking's
--     ticket on its own, not even from an old copy of the app.
--   * Adds amount_paid to bookings and tickets, so part payments are stored.
--     Old records stay blank there, which the app reads as paid in full.
--   * Adds check-in time, arrival time and remarks to bookings, so
--     everything on the ticket is entered once.
--   * Old records: ticket #1003 is joined to booking BKG-0024 (the same trip
--     entered twice), and every other old booking gets a ticket.
--
-- Runs in one transaction. If any step fails, nothing changes.
-- ════════════════════════════════════════════════════════════════════

begin;

alter table public.bookings add column if not exists amount_paid   numeric;
alter table public.bookings add column if not exists check_in_time text;
alter table public.bookings add column if not exists arrival_time  text;
alter table public.bookings add column if not exists remarks       text;
alter table public.tickets  add column if not exists amount_paid   numeric;
-- The booking a ticket belongs to (bookings.id). Blank only on tickets
-- issued by hand before this script.
alter table public.tickets  add column if not exists from_booking  text
  references public.bookings(id) on delete cascade;
create unique index if not exists tickets_from_booking_unique on public.tickets (from_booking);

-- 1. Refuse hand-made tickets. Runs as the person saving (security invoker),
--    so it can tell the app's users from the database's own booking trigger.
create or replace function public.guard_ticket() returns trigger
  language plpgsql security invoker set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      raise exception 'Tickets are issued from bookings. Create a booking and its ticket is made automatically.';
    elsif old.from_booking is not null then
      raise exception 'This ticket belongs to a booking. Change or delete the booking instead.';
    elsif tg_op = 'UPDATE' then
      new.from_booking := null;   -- an old ticket can't be attached to a booking by hand
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

-- Named to run before assign_ticket_no, so a refused ticket uses up no number.
drop trigger if exists a_guard_ticket on public.tickets;
create trigger a_guard_ticket before insert or update or delete on public.tickets
  for each row execute function public.guard_ticket();

-- 2. Keep the ticket equal to its booking.
create or replace function public.sync_booking_ticket() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare
  pay text := case
    when new.status = 'Cancelled' then 'Cancelled'
    when new.amount_paid is null then case when new.status = 'Pending' then 'Pending' else 'Paid' end
    when new.amount_paid >= coalesce(new.total, 0) then 'Paid'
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

revoke all on function public.guard_ticket() from public, anon, authenticated;
revoke all on function public.sync_booking_ticket() from public, anon, authenticated;

drop trigger if exists sync_booking_ticket on public.bookings;
create trigger sync_booking_ticket after insert or update on public.bookings
  for each row execute function public.sync_booking_ticket();

-- 3. Old records. First the trip that was entered twice: join the ticket to
--    its booking, and copy to the booking what only the ticket knew.
do $$
declare b public.bookings; t public.tickets;
begin
  select * into b from public.bookings where booking_id = 'BKG-0024';
  select * into t from public.tickets  where ticket_no = 1003 and from_booking is null;
  if b.id is not null and t.id is not null
     and lower(trim(b.passenger_name)) = lower(trim(t.passenger_name)) and b.total = t.fees
     and not exists (select 1 from public.tickets where from_booking = b.id) then
    update public.tickets set from_booking = b.id, flight_id = null where id = t.id;
    update public.bookings set
      check_in_time  = coalesce(nullif(check_in_time, ''),  t.check_in_time),
      arrival_time   = coalesce(nullif(arrival_time, ''),   t.arrival_time),
      departure_time = coalesce(nullif(departure_time, ''), t.departure_time),
      flight_no      = coalesce(nullif(flight_no, ''),      t.flight_no),
      luggage_kg     = coalesce(nullif(luggage_kg, ''),     t.weight_kg),
      remarks        = coalesce(nullif(remarks, ''),        t.remarks)
    where id = b.id;
  end if;
end $$;

-- Then a ticket for every booking without one, oldest first. Saving the
-- booking unchanged is enough to make the trigger issue it.
do $$
declare r record;
begin
  for r in select b.id from public.bookings b
           where not exists (select 1 from public.tickets t where t.from_booking = b.id)
           order by b.booking_date nulls last, b.created_at, b.id
  loop
    update public.bookings set id = id where id = r.id;
  end loop;
end $$;

commit;

-- Let the app's API see the new columns straight away.
notify pgrst, 'reload schema';

-- ════════════════════════════════════════════════════════════════════
-- Check it (only reads). Expect 0 bookings without a ticket:
--
--   select count(*) from public.bookings b
--   where not exists (select 1 from public.tickets t where t.from_booking = b.id);
-- ════════════════════════════════════════════════════════════════════
