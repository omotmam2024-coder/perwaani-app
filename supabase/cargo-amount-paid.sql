-- ════════════════════════════════════════════════════════════════════
-- Perwaani: store part payments on cargo
--
-- Run this ONCE in Supabase: Dashboard, then SQL Editor, then New query.
-- Paste the whole file and press Run. It's safe to run again later.
--
-- Adds amount_paid to cargo. Existing entries stay blank there, which the
-- app reads as paid in full, as it did before.
-- ════════════════════════════════════════════════════════════════════

alter table public.cargo add column if not exists amount_paid numeric;

-- Let the app's API see the new column straight away.
notify pgrst, 'reload schema';
