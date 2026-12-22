-- ════════════════════════════════════════════════════════════════════
-- Perwaani: who received the money for a transfer
--
-- Run after transfers.sql. Safe to run again.
--
-- Adds transfers.received_by: the name of the signed-in user who recorded
-- the transfer and took the sender's money (the "Cashier Sign" on the paper
-- Sending Form). The database fills it in from app_users when the transfer
-- is saved; whatever the app sends is ignored, and nobody can change it
-- afterwards, admins included. Transfers saved before this script have it
-- blank.
--
-- Runs in one transaction. If any step fails, nothing changes.
-- ════════════════════════════════════════════════════════════════════

begin;

alter table public.transfers add column if not exists received_by text;
-- transfers are read column by column (so pickup codes stay hidden)
grant select (received_by) on public.transfers to authenticated;

create or replace function public.transfers_set_received_by() returns trigger
  language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    select full_name into new.received_by
      from public.app_users where auth_id = auth.uid() limit 1;
  else
    new.received_by := old.received_by;
  end if;
  return new;
end $$;
revoke all on function public.transfers_set_received_by() from public, anon, authenticated;

drop trigger if exists transfers_set_received_by on public.transfers;
create trigger transfers_set_received_by before insert or update on public.transfers
  for each row execute function public.transfers_set_received_by();

commit;
