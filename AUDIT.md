# Perwaani app audit

Audit date: 21 December 2026. Scope: `src/App.jsx` and the Supabase REST calls it makes. The database itself was not inspected: the Supabase project the app uses (`gyxyivbxrheyoisermei`) isn't in the Supabase account connected during the audit.

## Needs action, in order of risk

### 1. Saves, edits and deletes go to the database as "anonymous" (critical)

`sbHeaders()` in `src/App.jsx` sends the public anon key as the `Authorization` token for every insert, update and delete on `cargo`, `tickets` and `bookings`. Reads use the signed-in user's token; writes don't.

Saving works today, so the database must be letting the **anon** role write to these tables. The anon key ships inside the JavaScript bundle, so anyone who opens the site can read it. With it they can add, change or delete every record without signing in. The role checks in the app (`can()`) only hide buttons and stop nobody.

The fix has two parts, and they must go out together:

1. **App:** in `sbHeaders()`, send the user's token instead of the anon key:
   ```js
   "Authorization": `Bearer ${getSession()?.token}`,
   ```
   This change was left out of the redesign on purpose. If the database only allows anon writes, switching first would break saving for everyone.
2. **Database:** in the Supabase SQL editor, check what is allowed today:
   ```sql
   select tablename, policyname, roles, cmd, qual, with_check
   from pg_policies
   where schemaname = 'public' and tablename in ('cargo','tickets','bookings','app_users');
   ```
   Then replace any policy that grants `anon` (or `public`) INSERT, UPDATE or DELETE with role-aware policies for `authenticated`. For example:
   ```sql
   -- helper: the signed-in user's role from app_users
   create or replace function public.app_role() returns text
     language sql stable security definer set search_path = public as
   $$ select role from app_users where auth_id = auth.uid() $$;

   alter table cargo enable row level security;
   create policy cargo_read   on cargo for select to authenticated using (app_role() is not null);
   create policy cargo_create on cargo for insert to authenticated with check (app_role() in ('admin','manager','staff'));
   create policy cargo_edit   on cargo for update to authenticated using (app_role() in ('admin','manager'));
   create policy cargo_delete on cargo for delete to authenticated using (app_role() = 'admin');
   -- repeat for tickets and bookings
   ```
   Deploy the policies, then the app change, then test saving with a staff account and a viewer account.

### 2. Anyone can create an account (high)

Adding a user calls the public `/auth/v1/signup` endpoint, so sign-up has to stay open in Supabase. Anyone can create an account the same way. A new account gets no `app_users` row, so the app treats it as a viewer. Today that is harmless only if the RLS from item 1 refuses users without a role; until then a self-made account can read every record.

Fix: turn off public sign-ups in Supabase Auth and create users from an Edge Function that checks the caller is an admin and uses the service-role key (`auth.admin.createUser`).

### 3. `app_users` changes rely only on the UI (high)

Changing roles and deleting users is protected only by hiding the Users page from non-admins. Add RLS on `app_users` so only admins can update or delete rows, and so nobody can change their own role.

### 4. Invoice numbers are counted per device (medium)

`getNextInvoiceNo()` keeps its counter in the browser's localStorage. Two clerks on two computers will both issue `INV-2026-0001`. Clearing the browser data restarts the count. Use a Postgres sequence, or an `invoices` table with a unique number, and read the next number from it.

### 5. Ticket and booking numbers can collide (medium)

The next ticket number (and `BKG-` id) is the highest number among the records already loaded, plus one. Two clerks issuing at the same moment get the same number. Add a unique constraint on `tickets.ticket_no` and `bookings.booking_id`, and generate them in the database (a sequence or a default).

### 6. The session token is stored in localStorage (low)

Any script running on the page can read it. That is why the print-window XSS below mattered. Supabase's own client does the same, so this is an accepted trade-off for a single-page app. Keep third-party scripts off the site.

### 7. The whole app is one file (maintenance)

`src/App.jsx` holds the data layer, validation, printing and every screen. A split that keeps changes small:
`lib/supabase.js` (sb, auth, session), `lib/format.js` (fmt, money, calc*), `lib/validate.js` (V), `print/` (builders and styles), `components/` (Drawer, Field, Route, TagId…), and one file per page.

## Fixed in this change

| Problem | Fix |
|---|---|
| Names and other fields typed into a record ran as code when an invoice or ticket was printed, in a window that can read the session | Every value is escaped (`esc()`) before it goes into the print HTML. The on-screen invoice preview uses the same escaped builder. |
| Reports added SSP (cargo) and USD (travel) into one "Combined revenue" | Currencies are kept apart everywhere. Reports show cargo in SSP and a travel total in USD. |
| Dashboard revenue counted billed amounts only | The dashboard shows billed, collected and still owed for each currency. |
| Tickets and bookings accepted an amount paid larger than the amount due | Same rule as cargo: paid can't be more than due, and can't be negative. |
| Editing a booking whose flight had already left failed ("date cannot be in the past") | That rule applies to new bookings only. |
| Viewers could open the "new record" form | The New button is disabled for roles that can't create records. |
| Role change and user delete reported success even when the request failed | The response status is checked, and failures show an error. |
| Global search fell back to the anon key when signed out | It doesn't search without a session. |
| Every toast showed a check mark, and `info` toasts had no style | Success, error and info each have their own icon. Errors stay on screen longer. |
| Error summary listed "Required" with no field name | Each line names its field. |
| Navigation was built from `<div>`s, labels weren't tied to inputs, icon buttons had no names, dialogs ignored Esc and lost focus | Nav uses buttons with `aria-current`. Every input has a linked label. Icon buttons have `aria-label`s. Dialogs trap focus, close on Esc and return focus to the opener. Focus rings are visible. Reduced-motion settings are respected. |
| A token refresh reloaded every table | Data loads once per signed-in user. |
| `.alert` class used but never defined, unused `App.css`, and a test that looked for "learn react" | Removed or replaced. `npm test` checks the sign-in screen. |
