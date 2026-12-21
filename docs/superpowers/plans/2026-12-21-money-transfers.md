# Money Transfers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Transfers register (SSP sent, Birr paid out) with receipts, code-checked payout, dashboard and report figures.

**Architecture:** Pure transfer logic lives in a new `src/transfers.js` (unit-tested). The UI follows the existing registers in `src/App.jsx` (PageHead, RegisterTools, Drawer, Field, TagId, Route, printInNewWindow). The database side is `supabase/transfers.sql`: a table, row-level security like `secure-writes.sql`, and a `pay_out_transfer` function the app calls via PostgREST RPC.

**Tech Stack:** React 19 (CRA), Jest + Testing Library, Supabase REST, Postgres (tested locally with PGlite).

**Spec:** `docs/superpowers/specs/2026-12-21-money-transfers-design.md`

## Global Constraints
- Currencies are never summed together; all totals are grouped by currency code (`SSP`, `ETB`, `USD`).
- Money waiting for pickup is not revenue; only fees are.
- Defaults: sent currency `SSP`, payout currency `ETB`; rate means "[sent] per 1 [payout]"; payout = amount ÷ rate, 2 decimals.
- Suggested offices, in order: Juba, Pochalla, Gambella, Pinyudo, Abobo, Dimma (free text allowed).
- Reference format `TRF-0001`; pickup code is 6 digits.
- Statuses exactly: `Waiting`, `Paid out`, `Cancelled`, `Refunded` (shown as "Waiting for pickup" for `Waiting`).
- Copy: sentence case, plain verbs, no "Submit".

## Review Focus
- Rate left blank or 0 → payout must not become Infinity/NaN; show blank payout and block saving with "Enter the rate".
- Same currency on both sides → rate forced to 1 and payout = amount.
- Wrong pickup code at payout → database refuses; app shows "That pickup code doesn't match" and the row stays Waiting.
- Paying out a transfer that's already paid, cancelled or refunded → refused by the database.
- `transfers` table not created yet → the rest of the app still loads; the Transfers page explains how to set it up.

---

### Task 1: Transfer logic module

**Files:**
- Create: `src/transfers.js`
- Test: `src/transfers.test.js`

**Interfaces:**
- Produces:
  - `OFFICES: string[]`, `CURRENCIES: string[]` (`["SSP","ETB","USD"]`), `CURRENCY_NAMES: {SSP:"SSP", ETB:"Birr", USD:"USD"}`, `TRANSFER_STATUSES: string[]`
  - `calcPayout(amount, rate, sentCur, payoutCur) -> number | ""` (`""` when not computable)
  - `nextTransferRef(rows: {ref:string}[]) -> string`
  - `makePickupCode(rand = Math.random) -> string` (6 digits, may start with 0)
  - `transferFromDB(row) -> Transfer`, `transferToDB(t) -> row` (camelCase ↔ snake_case; `amountPaid` blank = full, like other registers)
  - `totalDue(t) -> number` (amount + fee)
  - `summarizeTransfers(rows) -> { waiting: {[cur]: {amount, count}}, fees: {[cur]: number}, owed: {[cur]: number} }` — waiting excludes non-`Waiting`; fees exclude `Cancelled` and `Refunded`; owed = totalDue − paid, per sent currency, excluding Cancelled/Refunded

- [ ] **Step 1: Write failing tests** in `src/transfers.test.js`:
  - `calcPayout(35000, 35, "SSP", "ETB") === 1000`; `calcPayout(10000, 3, "SSP","ETB") === 3333.33`; `calcPayout(500, "", "SSP","ETB") === ""`; `calcPayout(500, 0, ...) === ""`; `calcPayout(500, 99, "SSP","SSP") === 500`.
  - `nextTransferRef([]) === "TRF-0001"`; `nextTransferRef([{ref:"TRF-0009"},{ref:"junk"}]) === "TRF-0010"`.
  - `makePickupCode(() => 0) === "000000"`; matches `/^\d{6}$/` for `Math.random`.
  - `transferToDB(transferFromDB(row))` round-trips a full sample row.
  - `summarizeTransfers` on 4 rows (Waiting ETB 1000, Waiting ETB 500, Paid out ETB 200, Cancelled ETB 50; fees SSP 100 each; one Waiting with amountPaid short by 3000) → `waiting.ETB = {amount:1500,count:2}`, `fees.SSP = 300`, `owed.SSP = 3000`.
- [ ] **Step 2:** `CI=true npx react-scripts test --watchAll=false src/transfers.test.js` → FAIL (module not found).
- [ ] **Step 3:** Implement `src/transfers.js` with the signatures above. Use `calcPaid`/`calcBal` semantics (blank paid = full) locally; don't import from App.jsx.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `src/transfers.js src/transfers.test.js` — "Add transfer calculations".

### Task 2: Database script

**Files:**
- Create: `supabase/transfers.sql`
- Test: scratch PGlite script (not committed), same harness as the secure-writes check

**Interfaces:**
- Produces: table `public.transfers` with columns `id text pk, ref text unique not null, transfer_date date, sender_name, sender_phone, sender_office, receiver_name, receiver_phone, receiver_office text, amount_sent numeric, sent_currency text, fee numeric, rate numeric, payout_amount numeric, payout_currency text, amount_paid numeric null, pickup_code text not null, status text not null default 'Waiting' check (status in ('Waiting','Paid out','Cancelled','Refunded')), paid_out_at timestamptz, paid_out_by text, collector_name text, collector_id text, remarks text, created_at timestamptz default now()`.
- Produces: `public.pay_out_transfer(p_id text, p_code text, p_collector text, p_collector_id text) returns public.transfers` — security definer; raises `not allowed` unless `app_role() in ('admin','manager','staff')`; `already closed` unless status = `Waiting`; `wrong code` unless code matches; sets status `Paid out`, `paid_out_at = now()`, `paid_out_by` = caller's `app_users.full_name`.
- Consumes: `public.app_role()` (recreated with `create or replace`, identical to secure-writes.sql, so this script runs on its own too).

- [ ] **Step 1:** Write the PGlite check: after running the script — anon denied; staff can insert and pay out with the right code; wrong code raises `wrong code` and row stays Waiting; second payout raises `already closed`; viewer payout raises `not allowed`; viewer cannot update directly; manager can set Cancelled; script re-runs cleanly.
- [ ] **Step 2:** Run it → FAIL (file missing).
- [ ] **Step 3:** Write `supabase/transfers.sql` (one transaction; 4 policies like the other registers; `revoke all from anon`; grant execute on the function to `authenticated` only).
- [ ] **Step 4:** Run the check → all PASS.
- [ ] **Step 5:** Commit `supabase/transfers.sql` — "Add transfers table and payout function".

### Task 3: Transfers page and app wiring

**Files:**
- Modify: `src/App.jsx`, `src/styles.css`
- Test: `src/App.test.js` (keep passing), browser check script (scratch)

**Interfaces:**
- Consumes: everything from Task 1; RPC `POST /rest/v1/rpc/pay_out_transfer` body `{p_id, p_code, p_collector, p_collector_id}`.
- Produces: `function Transfers({ data, setData, toast, can, session, missing })`; `buildTransferReceiptHTML(t) -> string` (all values via `esc()`); `sb.rpc(fn, args)`; nav item `{id:"transfers", label:"Transfers", icon:"transfer"}` in the Registers group; `transfers` state in `App`.

- [ ] **Step 1:** Add `sb.rpc` (user token, `sbFail` errors; map `wrong code` → "That pickup code doesn't match. Ask the receiver to check their receipt.", `already closed` → "This transfer is no longer waiting for pickup.", `not allowed` → NOT_ALLOWED).
- [ ] **Step 2:** Load transfers separately from the other tables in `App`; on a "relation/table not found" error (PGRST205, 42P01 or 404) set `transfersMissing = true` instead of failing the whole load.
- [ ] **Step 3:** Build `Transfers`: PageHead "Money transfers" with waiting/owed meta; filter "All / Waiting for pickup"; register columns Reference, Sender, Receiver, Route (offices), Date, Sent, Fee, Payout, Status, actions (print receipt, pay out [Waiting only, needs role admin/manager/staff], edit, delete). Drawer "Send money" with fieldsets Sender / Receiver / Money; offices via `<datalist>`; rate label "`[sent]` per 1 `[payout]`"; payout recalculated when amount, rate or currencies change and editable; validation per Review Focus. Pay out dialog (code, collected by, ID number). Missing-table state: panel explaining to run `supabase/transfers.sql`.
- [ ] **Step 4:** Receipt print with reference, pickup code (large), parties, offices, amounts, rate, fee, total and paid.
- [ ] **Step 5:** Global search includes transfers (sender_name, receiver_name).
- [ ] **Step 6:** `CI=true npx react-scripts test --watchAll=false` and `CI=true npm run build` → pass, no warnings. Browser check with mocked Supabase: create, receipt shows code as text, wrong code error, right code → Paid out, missing-table message.
- [ ] **Step 7:** Commit — "Add money transfers register".

### Task 4: Dashboard and reports

**Files:**
- Modify: `src/App.jsx`, `src/styles.css`

**Interfaces:**
- Consumes: `summarizeTransfers` (Task 1); `transfers` state (Task 3).

- [ ] **Step 1:** Dashboard: Transfers panel under the ledger — "Waiting for pickup" per payout currency with count, "Fees earned" per currency, "Owed by senders" per currency; link button to Transfers. Hidden when the table is missing.
- [ ] **Step 2:** Reports: "Transfers" table — count, amount sent, fees earned, still owed, per sent currency; payout waiting per payout currency.
- [ ] **Step 3:** Build + tests pass; screenshots light/dark/mobile reviewed.
- [ ] **Step 4:** Commit — "Show transfers on dashboard and reports".

### Task 5: Docs

- [ ] **Step 1:** `AUDIT.md`: note `supabase/transfers.sql` must be run (after secure-writes.sql or on its own); TRF numbering shares the collision caveat (unique constraint catches it).
- [ ] **Step 2:** Commit — "Document transfers setup".
