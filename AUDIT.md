# Perwaani app audit

Audit date: 21 December 2026, with a final pass the same day after the money transfers service was added. Scope: the app's code in `src/`, the `admin-users` Edge Function, the SQL scripts in `supabase/`, and the Supabase REST calls the app makes. The database itself was not inspected: the Supabase project the app uses (`gyxyivbxrheyoisermei`) isn't in the Supabase account connected during the audit.

## Second audit, 23 December 2026

The database is running again, and this time the live database, the `admin-users` function and the live site were checked as well as the code. Every item marked "to do" or "pending" in the first audit below has since been done, and public sign-up is off.

What was found and fixed:

| Problem | Fix |
|---|---|
| Cancelled bookings counted as income, debt and passengers | Listed, but left out of every total, flight load and invoice |
| Paid-out transfers could be altered, and refunded ones reopened and paid again | Locked in the database; only the remarks can change |
| Pay out gave no warning when the sender still owed money | Shows the amount and needs a tick |
| Two people editing one record overwrote each other | Each record has `updated_at`; a save from an old copy is refused |
| A save whose reply was lost was entered twice on retry | The ID is made when the form opens, so a retry finds the first save |
| The database accepted negative amounts, or more paid than billed | `CHECK` limits on every register |
| Booking tickets took "Pending" from the booking although paid | Ticket status follows the money |
| Invoices trusted the browser's totals and couldn't be found again | The database works them out and keeps a copy; the Invoices page lists and reprints them, with paid and balance |
| A brief network failure signed people out | They stay signed in unless Supabase refuses the session |
| Records loaded once and never updated | Refreshed on returning to the page and every 5 minutes |
| No record of who changed or deleted what | `change_log`, shown to admins on the History page |
| Passwords couldn't be changed or reset | Change password for everyone, Reset password for admins, 8 characters or more |
| No browser security headers | Set in `vercel.json` |

## Database scripts

All of these have been run on the live project. For a new database, run them in this order: `secure-writes.sql`, `ticket-booking-numbers.sql`, `transfers.sql`, `transfers-received-by.sql`, `invoices.sql`, `flights.sql`, `booking-tickets.sql`, `cargo-amount-paid.sql`, `audit-fixes.sql`, `relations.sql`, `security-hardening.sql`. Then deploy `admin-users` (see its README). Later scripts replace functions from earlier ones. If you re-run one, re-run every script after it too.

`relations.sql` ties the tables together: a record with an invoice can't be deleted, statuses are limited to the app's choices, staff are linked to their accounts, and every payer is linked to a row in `customers`.

`security-hardening.sql` limits what the app may do to user accounts, records role changes, pickup code look-ups and wrong pickup codes in the history, pauses a payout for 15 minutes after 5 wrong codes, makes every new transfer start as Waiting, and closes new tables to visitors by default.

The app signs people out after 30 minutes without use (`src/lib/idle.js`).

Still worth doing: test the live site once with an account of each role.

# First audit, 21 December 2026

The rest of this file is kept as a record. Its "to do" steps are done.

## Needs action, in order of risk

### 1. Saves, edits and deletes go to the database as "anonymous" (critical: app fixed, database step pending)

The app used to send the public anon key as the login token on every insert, update and delete, so the database had to let **anyone** write. The anon key ships inside the JavaScript bundle. Anyone who opened the site could add, change or delete records without signing in.

**App (done):** every request now carries the signed-in user's token. If the database blocks a change, the app says so instead of reporting success.

**Database (to do):** run [`supabase/secure-writes.sql`](supabase/secure-writes.sql) in the Supabase SQL editor **after** the app update is live. The script:
- Blocks everything for people who aren't signed in.
- Enforces the app's roles in the database (admin, manager, staff, viewer).
- Hides records from accounts with no `app_users` profile.
- Stops admins demoting or removing themselves.
- Refuses to run if there is no admin, so nobody gets locked out.

Until the script runs, the hole is still open: the anon key can still write directly to the database.

The script was tested against a local Postgres set up like Supabase, with 32 checks covering every role. It runs in one transaction, so nothing changes if any step fails.

Note: if any other tool (a spreadsheet sync, an automation) writes to these tables with the anon key, it will stop working after the script. Give it its own login or use the service-role key on a server.

### 2. Anyone could create an account (high: app fixed, Supabase steps pending)

Adding a user called Supabase's public `/auth/v1/signup` endpoint with the public key, so sign-up had to stay open, and anyone could create an account the same way. Until `supabase/secure-writes.sql` has run, such an account can read every record. Removing a user also only deleted the profile: the login stayed and could still sign in.

**App (done):** the Users page adds and removes users through the `admin-users` Edge Function ([`supabase/functions/admin-users`](supabase/functions/admin-users)). It checks the caller is an admin and uses the service-role key on the server. Adding creates the login and profile together (and undoes the login if the profile fails); removing deletes both. The app no longer calls the public sign-up endpoint. The function's rules have 10 tests.

**Supabase (to do):** deploy the function, then turn off **Allow new users to sign up** in Authentication. Both steps are in the function's README. Until the function is deployed, adding or removing users shows a message saying so. Until sign-up is switched off, the hole stays open.

### 3. `app_users` changes rely only on the UI (high: fixed by the same script)

Changing roles and deleting users was protected only by hiding the Users page. `supabase/secure-writes.sql` limits these to admins, and no admin can change their own role or remove themselves.

### 4. Invoice numbers were counted per device (medium: app fixed, database step pending)

The counter lived in each browser's localStorage, so two clerks on two computers both issued `INV-2026-0001`, clearing the browser restarted the count, and the number box could be typed over.

**App (done):** "Create invoice" asks the database for the number. The number box is display-only, and viewers can't create invoices.

**Database (to do):** run [`supabase/invoices.sql`](supabase/invoices.sql). It adds a counter per year, an `invoices` table where each number is unique, and `issue_invoice()`, which takes the next number and records the invoice in one locked step. Issued invoices can't be edited or deleted. Until the script runs, "Create invoice" says it isn't set up yet. Tested against a local Postgres set up like Supabase, with 20 checks.

**Numbers already printed:** the old counters are on each computer and the database can't see them. Before issuing new invoices, find the highest `INV-2026-` number printed on any computer and set the counter to it, for example `update public.invoice_counters set last_no = 57 where year = 2026;`.

### 5. Ticket and booking numbers could collide (medium: app fixed, database step pending)

The next ticket number and `BKG-` ID were worked out in the browser from the records already loaded, so two clerks saving at the same moment got the same number.

**Database (to do):** run [`supabase/ticket-booking-numbers.sql`](supabase/ticket-booking-numbers.sql). A trigger gives every new ticket and booking its number from a counter that never repeats, starting after the highest number already saved. It ignores any number the app sends, so an old copy of the app still open somewhere can't create a duplicate, and a number can't be changed after it's issued. It also makes the numbers unique; if duplicates were already saved, it lists them (as a NOTICE) and adds that rule on the next run, once they're fixed. Tested with 18 checks.

**App (done):** after saving, the register and the message show the number the database assigned. Before the script runs, the app numbers tickets and bookings as it did before.

### 5a. Money transfers need their own database step (setup)

The Transfers page needs the `transfers` table. Until an administrator runs [`supabase/transfers.sql`](supabase/transfers.sql) once in the Supabase SQL editor, the page explains this and the rest of the app works as before. The script:

- creates the table, with a unique `TRF-` reference and an allowed list of statuses;
- applies the same roles as the other registers: everyone signed in can read, staff can record, managers can cancel or refund, and only admins can delete. Visitors who aren't signed in get nothing;
- adds `pay_out_transfer()`, the only way to mark a transfer paid out. It checks the 6-digit pickup code inside the database and records who paid it out. Staff can't change a transfer any other way;
- guards the payout record with a trigger: nobody, admins included, can mark a transfer paid out without the code, reopen a paid transfer (so it can't be paid twice), or change who collected it. Remarks can still be edited.

The script was tested against a local Postgres set up like Supabase, with 44 checks.

Three things to know:

- References used to come from the transfers already loaded, so two clerks saving at the same moment picked the same one. The script now gives each new transfer its `TRF-` reference from a database counter, ignores the one the app sends, and keeps it fixed after that, the same as tickets and bookings (item 5). A save the database refuses still uses up its number, so references can occasionally skip a number; they never repeat.
- Paid-out and refunded transfers can't be deleted, admins included: they are the record of money handed over. Waiting and cancelled transfers can still be deleted by an admin, for example one entered by mistake.
- Pickup codes can't be read from the register. Staff and above fetch one transfer's code to reprint its receipt (`transfer_pickup_code()`); viewers can't see codes or reprint receipts. Staff still check an ID at payout.

### 6. The session token is stored in localStorage (low)

Any script running on the page can read it. That is why the print-window XSS below mattered. Supabase's own client does the same, so this is an accepted trade-off for a single-page app. Keep third-party scripts off the site.

## Fixed after the final audit

| Problem | Fix |
|---|---|
| `npm audit` reported vulnerabilities in `react-scripts`, which is no longer maintained | The app builds with Vite and tests with Vitest; `npm audit` reports 0 vulnerabilities. Testing libraries moved to `devDependencies`. Build output still goes to `build/`, and `vercel.json` tells Vercel to build with Vite. |
| The whole app was one 2,265-line file, `src/App.jsx` | Split, unchanged, into `lib/` (Supabase access, formatting, records, validation, hooks, transfers), `print/` (invoice, ticket and receipt), `components/` (shared UI and global search) and `pages/` (one file per screen). `App.jsx` is now the shell and navigation. |
| Viewers could read every transfer's pickup code, and admins could delete paid-out transfers | Covered by `supabase/transfers.sql` (item 5a): codes are hidden from the register and viewers, and paid-out and refunded transfers can't be deleted. |

## Fixed in the final audit

| Problem | Fix |
|---|---|
| Registers stopped at 1,000 records. Supabase answers at most 1,000 rows per request; the paging fix was on the `audit-fixes` branch and never reached `main`, so larger registers, and the dashboard and report totals built from them, were silently cut short | Registers are read in pages of 1,000 until everything has loaded, ordered by date and then id so no record is skipped or repeated. Checked with 2,500 records. |
| A manager or admin could mark a transfer "Paid out" by editing it, without the pickup code, or reopen a paid transfer so it could be paid again | A database trigger in `supabase/transfers.sql` only lets `pay_out_transfer()` change the payout. |
| Pickup codes used `Math.random()`, which can be predicted from earlier values | Codes come from the browser's secure random generator (`crypto.getRandomValues`). |
| A comma, bracket or quote in a search broke the query, so nothing was found | Those characters are removed from the search before it is sent. |
| When the database refused something, the app showed its raw technical reply | The app shows the database's message, for example "Use Pay out with the pickup code…". |

## Fixed in the first audit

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
