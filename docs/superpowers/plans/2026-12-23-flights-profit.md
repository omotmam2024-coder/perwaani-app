# Flights & Profit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record each hired plane (costs in $, SSP rate, load of cargo, tickets and bookings) and show the profit per flight and per day, week and month.

**Architecture:**
- **Database:** a new `flights` table, plus a nullable `flight_id` on cargo, tickets and bookings. A `set_flight_load` database function links and unlinks the load in one transaction.
- **Profit model:** a pure, tested module `src/lib/flights.js` computes load and profit.
- **Screens and paper:** a new Flights page, a flight sheet print, and a "Flights" report type in the existing report builder.

**Tech Stack:** React 19, Vite, Vitest with jsdom, Supabase (PostgREST, RLS). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-23-flights-profit-design.md`

## Global Constraints
- No new dependencies. Follow the existing patterns:
  - REST client: `sb` from `src/lib/supabase.js` (select, insert, update, delete, rpc).
  - IDs: `uid(prefix)` from `src/lib/format.js` makes text IDs, e.g. `uid("FLT")`.
  - Roles: `can(action)` from App.jsx.
- Cargo is always "SSP". Tickets (`fees`) and bookings (`total`) are always "$". Plane hire and other costs are "$".
- **The rate is SSP per $1** (`rateSspPerUsd`). It counts only if it is a finite number > 0. Otherwise every $ figure that needs it (cargo in $, income in $, profit in $) is `null`, and the screen and paper show "Rate needed". Never add SSP and $ together without it.
- **Billed amounts:**
  - cargo `amount`, tickets `fees`, bookings `total`.
  - Collected uses `calcPaid(amount, amountPaid)`; a blank amountPaid means paid in full.
  - Owed is `max(0, calcBal(...))` from `src/lib/format.js`.
  - Non-numeric amounts count as 0; never NaN.
- **Profit $** = cargo billed SSP ÷ rate + tickets $ + bookings $ − hire $ − other costs $.
- **Load rules:**
  - An item belongs to at most one flight (`flightId`).
  - Deleting a flight sets its items' `flight_id` to null and never deletes them.
- **Roles:**
  - Admin and manager can add, edit and delete flights and their loads; UI check `can("edit")`.
  - Everyone signed in can view.
  - RLS on `flights`: select for any `app_role()`; insert, update and delete for `('admin','manager')`.
- **Dates:**
  - Use local ISO `YYYY-MM-DD` strings, never `toISOString` in new code.
  - The flight date is `flight_date`. Load candidates are dated on or before the flight date: cargo `receivingDate`, tickets `date`, bookings `bookingDate`.
- **Edits to cargo, tickets and bookings must never overwrite `flight_id`.** `toDB` in `src/lib/records.js` must not send `flight_id`.
- **The printout** uses the existing letterhead system (`buildPrintDocument`, `printInNewWindow`, `REPORT_STYLES`, `buildReportHTML`). Every record value goes through `esc()`. There is no NaN, undefined or Infinity on paper.
- Commit with `git -c user.name=Claude -c user.email=noreply@anthropic.com commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- <paths>`. Never touch `supabase/.temp`.

## Review Focus
- **A flight with no rate, or a rate of 0:** every $ income and profit figure is "Rate needed". This applies on the page, on the sheet and in the report, and report totals leave that flight out with a note. Tests are in Tasks 2 and 4.
- **Editing a flight's load:** unticking an item frees it, and an item already on another flight never shows as a candidate and can't be taken. Tests are in Task 2 (model) and Task 1 (function behaviour, checked by the controller in the database).
- **Editing a cargo, ticket or booking after it flew keeps its `flight_id`.** Test in Task 2 (`toDB` never sends `flight_id`).
- **The flights table not created yet:** the Flights page shows the set-up message, and the rest of the app works. Test in Task 3.
- **Staff or viewer users:** no Record, Edit or Delete buttons, and the load checkboxes are not shown. Test in Task 3.

---

### Task 1: Database script

**Files:**
- Create: `supabase/flights.sql`

**Interfaces:**
- **Produces:**
  - Table `public.flights`:
    - `id text primary key`
    - `flight_date date not null`
    - `route text not null default 'Juba → Pochalla'`
    - `operator text not null default ''`
    - `hire_usd numeric not null default 0 check (hire_usd >= 0)`
    - `other_costs_usd numeric not null default 0 check (other_costs_usd >= 0)`
    - `other_costs_note text not null default ''`
    - `rate_ssp_per_usd numeric check (rate_ssp_per_usd is null or rate_ssp_per_usd > 0)`
    - `created_by text`, filled by a trigger from `app_users.full_name` for `auth.uid()`, the same way as `transfers_set_received_by` in `supabase/transfers-received-by.sql`
    - `created_at timestamptz not null default now()`
  - Columns `flight_id text references public.flights(id) on delete set null` on cargo, tickets and bookings, each with an index.
  - Function `public.set_flight_load(p_flight text, p_cargo text[], p_tickets text[], p_bookings text[]) returns void`:
    - `security invoker`, so RLS applies.
    - It raises an exception unless `app_role() in ('admin','manager')` and the flight exists.
    - For each table, it first sets `flight_id = null` where `flight_id = p_flight and not (id = any(p_x))`, then sets `flight_id = p_flight` where `id = any(p_x) and (flight_id is null or flight_id = p_flight)`.
    - If the number of rows linked is less than the array length (an item is on another flight, or missing), it raises `'Some items are already on another flight'`, which rolls the whole call back.
    - `grant execute ... to authenticated`; revoke from public and anon.
  - RLS on flights as in Global Constraints. Revoke all from anon; grant select, insert, update and delete to authenticated.

- [ ] **Step 1:** Write `supabase/flights.sql`.
  - It must be idempotent and safe to re-run: `create table if not exists`, `add column if not exists`, `create or replace`, and `drop policy if exists` before each create.
  - The header comment says how to verify: list the policies, and run a test call inside `begin … rollback`.
- [ ] **Step 2:** Commit. The controller applies the script to the live database with the user's OK, then runs a rollback test of the behaviour above.

### Task 2: Profit model

**Files:**
- Create: `src/lib/flights.js`, `src/lib/flights.test.js`
- Modify: `src/lib/records.js` (`fromDB.cargo`, `fromDB.tickets` and `fromDB.bookings` gain `flightId: r.flight_id ?? null`; `toDB` unchanged), `src/lib/records.test.js` (create it if missing)

**Interfaces:**
- Produces (from `src/lib/flights.js`):
  - `flightFromDB(row) -> Flight`: `{id, flightDate, route, operator, hireUsd, otherCostsUsd, otherCostsNote, rateSspPerUsd, createdBy}`. Numbers come from `Number`; a null rate stays null.
  - `flightToDB(f) -> row`: snake_case. It never sends `created_by` or `created_at`. An empty, zero or invalid rate is sent as `null`.
  - `validRate(r) -> number|null`
  - `flightLoad(flight, {cargo, tickets, bookings}) -> {cargo:[], tickets:[], bookings:[]}`: the items whose `flightId === flight.id`.
  - `loadCandidates(flight, data) -> {cargo, tickets, bookings}`:
    - It includes items with `flightId == null`, or `flightId === flight.id`, dated ≤ `flight.flightDate`.
    - Items with a blank or invalid date are included, so they can still be loaded.
    - Each list is sorted by date, newest first. A new flight with id `undefined` gets only unflown items.
  - `unflown(data) -> {cargo, tickets, bookings}`: the items with `flightId == null`.
  - `flightProfit(flight, load) -> P`, where `P` is:
    ```
    {
      counts: {cargo, tickets, bookings},
      cargoSsp: {billed, collected, owed},
      travelUsd: {billed, collected, owed},   // tickets + bookings
      rate,                                   // validRate or null
      cargoUsd,                               // billed SSP / rate, or null
      incomeUsd,                              // cargoUsd + travel billed, or null
      costsUsd,                               // hire + other
      profitUsd,                              // incomeUsd - costsUsd, or null
    }
    ```
    Round $ to 2 decimals only when displaying; keep raw numbers here.

- [ ] **Step 1: Write failing tests:**
  - **Profit with a rate:** cargo of 300,000 SSP (one record with `amountPaid` 100,000), a $100 ticket, a $200 booking, hire $400, other costs $50, rate 1000. Expected:
    - `cargoUsd` 300
    - `incomeUsd` 600
    - `costsUsd` 450
    - `profitUsd` 150
    - `cargoSsp.collected` 100,000 and `owed` 200,000
  - **No usable rate:** with a rate of `null`, `0`, `-5` or `"abc"`, `cargoUsd`, `incomeUsd` and `profitUsd` are null, while `costsUsd` and the SSP figures are still correct.
  - **Bad amounts:** a non-numeric amount gives no NaN anywhere (check `JSON.stringify` of `P`).
  - **Candidates:** an item on another flight is excluded, an item on this flight is included, an item dated after the flight is excluded, and an unflown item with a blank date is included.
  - **Reading the flight:** `flightFromDB` and `flightToDB` round-trip, and an empty rate goes to `null`.
  - **Records:** `fromDB.cargo({…, flight_id: "FLT-1"}).flightId === "FLT-1"`, and `toDB.cargo(...)` has no `flight_id` key. Do the same for tickets and bookings.
- [ ] **Step 2:** Run `npx vitest run src/lib/flights.test.js src/lib/records.test.js`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all pass.
- [ ] **Step 5:** Commit.

### Task 3: Flights page

**Files:**
- Create: `src/pages/Flights.jsx`, `src/pages/Flights.test.jsx`
- Modify: `src/App.jsx`:
  - load flights the same way as transfers: `sb.select("flights")`, the same missing-table regex, and `flightsMissing` state;
  - add a menu item `{ id:"flights", label:"Flights", icon:"plane" }` placed after Bookings;
  - add `TITLES.flights = "Flights"`;
  - render `<Flights flights cargo tickets bookings setFlights setCargo setTickets setBookings toast can missing userName/>`.
- Modify: `src/styles.css`, adding a small `/* ── Flights ── */` section.

**Interfaces:**
- Consumes: Task 2's functions. `sb.insert/update/delete("flights", …)` and `sb.rpc("set_flight_load", {p_flight, p_cargo, p_tickets, p_bookings})`.
- **UI** (follow the look of `src/pages/Cargo.jsx` and `src/pages/Transfers.jsx`: PageHead, table-wrap, side-panel form, Field, toast, ConfirmDialog or the confirm pattern they use):
  1. **PageHead** "Flights", meta "Plane hire, load and profit". Primary button "Record flight", shown only when `can("edit")`.
  2. **Waiting line:** "Waiting to fly: {n} cargo · {n} tickets · {n} bookings", counted with `unflown`.
  3. **Table**, newest first. Columns:
     - Date
     - Plane / operator (route underneath)
     - Load ("18 cargo · 6 passengers"; passengers = tickets + bookings)
     - Income $
     - Costs $
     - Profit $ ("Rate needed" pill when null; positive and negative coloured with the existing ok/owed classes)
     - Actions: Edit and Delete only with `can("edit")`. Task 4 adds Print sheet for everyone.
  4. **Side-panel form** with these fields:
     - Date, defaulting to today's local ISO date.
     - Route, defaulting to "Juba → Pochalla".
     - Plane / operator.
     - Plane hire ($).
     - Other costs ($) and its note.
     - Rate (SSP per $1).

     Below the fields, a "Load" section with three groups: Cargo, Tickets and Bookings.
     - Each item has a checkbox, its date, its name (cargo `senderName → receiverName · description`, tickets `#ticketNo passengerName from→to`, bookings `bookingId passengerName`) and its amount.
     - Each group has a "Select all" checkbox.
     - Candidates come from `loadCandidates(draftFlight, data)`.

     A live summary box shows the `flightProfit` output: cargo SSP billed (≈ $ when there's a rate), tickets and bookings $, costs $, Profit $ or "Rate needed", and collected / owed.
  5. **Save:**
     - Insert or update the flight row (new id `uid("FLT")`), then `sb.rpc("set_flight_load", …)` with the ticked ids.
     - On success, update local state: the flights list, and `flightId` on the affected cargo, tickets and bookings (set and cleared).
     - On an RPC error, show the error toast and keep the form open. The flight row stays saved, and the load can be retried.
  6. **Delete:** confirm "Delete this flight? Its cargo and passengers go back to waiting to fly." Then `sb.delete`, and clear `flightId` locally on its items.
  7. **Missing table:** when `missing` is set, show "Flights aren't set up yet. An administrator needs to run supabase/flights.sql." instead of the page body.
  8. **Print sheet:** leave it out in this task. Task 4 adds the button.

- [ ] **Step 1: Write failing tests** in `src/pages/Flights.test.jsx`. Mock `sb` with `vi.mock("../lib/supabase")` and use fake Date 2026-12-22.
  - **Waiting line:** given 2 unflown cargo and 1 flown, it shows "Waiting to fly: 2 cargo".
  - **Profit cell:** a flight row shows its Profit $; a flight with no rate shows "Rate needed".
  - **Viewer:** with `can` = view-only, there is no "Record flight", no Edit and no Delete.
  - **Saving:** ticking 2 cargo and saving calls `sb.insert("flights", …)`, then `sb.rpc("set_flight_load", {p_flight:<id>, p_cargo:[the 2 ids], p_tickets:[], p_bookings:[]})`. Both items then count as flown.
  - **Live summary:** typing a rate of 1000 with 300,000 SSP of cargo ticked shows "$300" in the summary.
  - **Missing table:** `missing` shows the set-up message.
  - **Delete:** confirming calls `sb.delete`, and the items return to waiting.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run && npx eslint src && npm run build`. Expected: clean, with no warnings.
- [ ] **Step 5:** Commit.

### Task 4: Flight sheet and Flights report

**Files:**
- Create: `src/print/flightSheet.js`, `src/print/flightSheet.test.js`
- Modify: `src/pages/Flights.jsx`, adding a "Print sheet" action on each row for everyone that calls `printFlightSheet(flight, {cargo, tickets, bookings}, userName)`, with a test that it calls the mocked `printInNewWindow`
- Modify: `src/lib/reports.js` and its tests (add `{id:"flights", label:"Flights"}` to `REPORT_TYPES`, and its `buildReport` branch); `src/pages/Reports.jsx` (pass `flights` into the data); `src/App.jsx` (pass `flights` to Reports)

**Interfaces:**
- Consumes: Task 2's `flightLoad` and `flightProfit`, and the existing `buildReportHTML(report,{printedBy, printedAt})`, `REPORT_STYLES`, `printInNewWindow(html, extraStyles)` and Report/Section shapes (records, breakdown, figures, list, signatures; money cells are `{[cur]: n}` maps).
- **Produces:**
  - **`buildFlightReport(flight, data) -> Report`**, with title "Flight sheet" and periodLabel like "Saturday 20 December 2026 · Juba → Pochalla · 5Y-ABC". Sections, in order:
    - figures "Summary": Income $, Costs $, Profit $ (value "Rate needed" when null), and Rate "1 $ = 1,000 SSP" or "Not set";
    - records "Cargo" (Date, Sender → Receiver, Item, Billed SSP, Paid, Owed);
    - records "Passengers" (Date, Type, Ref, Passenger, Route, Billed $, Paid, Owed);
    - figures "Costs" (Plane hire $, Other costs $ with the note in the label);
    - signatures.
  - **`printFlightSheet(flight, data, userName)`** calls `printInNewWindow(buildReportHTML(buildFlightReport(flight, data), {printedBy, printedAt}), REPORT_STYLES)`.
  - **The "flights" report type** in `buildReport`. `data` gains `flights` as Flight objects.
    - Flights are in the period by `flightDate`.
    - **Daily:** records "Flights" (Date, Plane / operator, Load, Cargo SSP, Rate, Income $, Costs $, Profit $; null $ cells are the string "Rate needed"), totals in `{"$": …}` over flights with a rate only, then signatures.
    - **Weekly and monthly:** breakdown with columns Period, Flights, Income $, Costs $, Profit $, plus the list "Flights" with the same columns as daily. Monthly also gets figures comparing with the previous window: Income $, Costs $, Profit $.
    - Flights without a rate are left out of the $ totals and get a note in `report.notes`: "N flight(s) without a rate are not counted in $ totals."

- [ ] **Step 1: Write failing tests:**
  - **Sheet:** `buildFlightReport` on the Task 2 example has Profit $ 150, its HTML contains "Flight sheet" and the escaped operator, and there is no NaN.
  - **Daily report:** two flights that day, one without a rate. The total Profit $ equals the rated flight's profit only, the no-rate row shows "Rate needed", and the note is present.
  - **Weekly report:** the breakdown row for the flight's day shows count 1 and its profit.
  - **Report tab:** `REPORT_TYPES` includes Flights, and `Reports.test.jsx` (clicking "Flights") shows "Flights report — Daily" in the preview.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run && npx eslint src && npm run build`. Expected: clean.
- [ ] **Step 5:** Commit.
