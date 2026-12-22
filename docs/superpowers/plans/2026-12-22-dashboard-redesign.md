# Dashboard Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the Dashboard into a professional overview with a period switch, four figure cards with trend lines, a monthly revenue chart, a "who owes most" list and a restyled activity feed.

**Architecture:** All figures are computed by pure functions in `src/lib/dashboard.js`, which is unit-tested. The two SVG charts live in `src/components/charts.jsx`. `src/pages/Dashboard.jsx` only lays things out. Styles are added to `src/styles.css` using the existing tokens.

**Tech Stack:** React 19, Vite, Vitest with jsdom, plain CSS, and hand-made SVG.

**Spec:** `docs/superpowers/specs/2026-12-22-dashboard-redesign-design.md`

## Global Constraints
- No new dependencies.
- Never add different currencies together: SSP, $ and transfer currencies such as ETB each get their own figure.
- Use only the `src/styles.css` tokens (`--navy`, `--cyan`, `--yellow`, `--paid`, `--owed`, `--partial`, `--rule`, …), and make sure both themes work.
- Charts carry an `aria-label` text summary, and colour is never the only signal.
- Cards are 4 across on desktop, 2×2 below 1100px, and 1 column below 600px.
- Record dates: cargo `receivingDate`, tickets `date`, bookings `bookingDate`, transfers `date`.
- Travel currency is `"$"` and cargo currency is `"SSP"` (as in `money()` today).

## Review Focus
- Records with a blank or invalid date: they are left out of period figures and charts, but still count in All time totals and debts. Test in Task 1.
- A previous period of zero: the change shows "New" or nothing. It never shows "Infinity%" or "NaN%". Test in Task 1 (`pctChange`).
- Transfers in several currencies: owed and waiting figures stay one line per currency. Test in Task 1 (`periodTotals`).
- Cancelled or refunded transfers: they don't count as owed or as revenue, using the existing `owedOf` and `CLOSED` rules. Test in Task 1.
- An empty database: each card shows 0 with a calm note, the chart shows an empty state, and debtors shows "Nobody owes anything." Checked in Task 3's render test.

---

### Task 1: Dashboard figures module

**Files:**
- Create: `src/lib/dashboard.js`
- Test: `src/lib/dashboard.test.js`

**Interfaces:**
- Consumes: `calcPaid`, `calcBal`, `OWED_EPS` from `src/lib/format.js`, and `owedOf` from `src/lib/transfers.js` (export its `CLOSED` set too, so fees skip Cancelled and Refunded)
- Produces:
  - `toEntries({cargo, tickets, bookings, transfers}) -> Entry[]`. An `Entry` is `{kind:"Cargo"|"Ticket"|"Booking"|"Transfer", id, date:string|null, name, sub, group:"cargo"|"travel"|"transfer", cur, revenue:number, paid:number, owed:number, page:"cargo"|"ticketing"|"bookings"|"transfers", status?:string}`. For transfers, `revenue` is the fee, `cur` is `sentCurrency`, `owed` is `owedOf(t)` and `paid` is not used.
  - `PERIODS = [{id:"today",label:"Today"},{id:"month",label:"This month"},{id:"3m",label:"Last 3 months"},{id:"all",label:"All time"}]`
  - `periodRange(id, now:Date) -> {start, end, prevStart, prevEnd}` as ISO `YYYY-MM-DD` strings, with `end` exclusive. Returns `null` for `"all"`. "month" means the calendar month and its previous month. "3m" means the last 3 calendar months including this one, and the 3 before them. The previous window is the same length as the current one (it ends on the same day-of-month, clamped to the shorter month).
  - `defaultPeriod(entries, now) -> id`: the first of today, month and 3m that has at least one dated entry, otherwise `"all"`
  - `periodTotals(entries, range|null) -> {cargo:{revenue,count}, travel:{revenue,count}, owed:{[cur]:number}, fees:{[cur]:number}}`. Owed is always all-time, because debts don't expire.
  - `pctChange(now:number, prev:number) -> number|null` (null when prev ≤ 0)
  - `monthlySeries(entries, group, now, months=6) -> [{key:"2026-08", label:"Aug", value:number}]`, oldest first
  - `topDebtors(entries, perCurrency=4, now) -> [{cur, rows:[{kind,id,name,owed,days,page}]}]`. Within each currency, rows run largest first. Currencies are ordered SSP, then $, then the rest alphabetically. `days` counts from the record's date and is null when there is no date.

- [ ] **Step 1: Write failing tests** in `src/lib/dashboard.test.js`, using `now = new Date("2026-12-22T12:00:00")`:
  - `periodRange("month", now)` → `{start:"2026-12-01", end:"2026-12-23", prevStart:"2026-11-01", prevEnd:"2026-12-01"}`, and `periodRange("all", now)` → `null`
  - `periodRange("3m", now).start === "2026-10-01"` and `.prevStart === "2026-07-01"`
  - `defaultPeriod` with one cargo dated `2026-08-10` → `"all"`, and with one dated `2026-12-22` → `"today"`
  - `periodTotals` with cargo `{amount:1000, amountPaid:400}`, ticket `{fees:50}`, transfers `{fee:10, sentCurrency:"SSP", status:"Waiting", amountSent:100, amountPaid:50}` and `{fee:5, sentCurrency:"ETB", status:"Cancelled"}` → cargo.revenue 1000, travel.revenue 50, owed `{SSP:600+60}`, with no ETB owed and no ETB fee
  - An entry with `date:""` is left out of the `month` totals but included in the `null` (all) totals
  - `pctChange(150,100) === 50`, `pctChange(5,0) === null`
  - `monthlySeries` returns 6 items ending with key `"2026-12"`, and an August cargo of 1000 appears under `"2026-08"`
  - `topDebtors` keeps SSP and $ in separate groups, with SSP first, and sorts largest first within each group

- [ ] **Step 2:** Run `npx vitest run src/lib/dashboard.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement `src/lib/dashboard.js` to the interfaces above. Compare dates as ISO strings, and build local dates with `getFullYear` and `getMonth`, not with `toISOString`, to avoid time-zone shifts.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all tests pass.
- [ ] **Step 5:** Commit: `git commit -m "Add dashboard figures module" -- src/lib/dashboard.js src/lib/dashboard.test.js`

### Task 2: SVG chart components

**Files:**
- Create: `src/components/charts.jsx`
- Test: `src/components/charts.test.jsx`

**Interfaces:**
- Produces:
  - `<Sparkline values={number[]} label="string"/>`: a 96×28 SVG polyline with a soft area fill in `currentColor`, carrying `role="img"` and `aria-label={label}`. With fewer than 2 values or all zeros, it renders a flat baseline.
  - `<MonthBars data={[{key,label,value}]} format={(n)=>string} label="string"/>`: a responsive SVG (`viewBox` 0 0 600 220, `width:100%`) with bars in `var(--navy)`, the latest bar in `var(--cyan)`, 3 gridlines with compact labels (1.2K, 3.4M), month labels underneath and a `<title>` on each bar with the formatted value. It has `role="img"` with `aria-label={label}`. When every value is 0, it shows "No revenue in these months" as the empty state instead of bars.
  - `compact(n) -> string`: 950 → "950", 1200 → "1.2K", 3400000 → "3.4M"

- [ ] **Step 1: Write failing tests:**
  - `compact` cases as above
  - Rendering `MonthBars` with 3 months puts 3 `rect.bar` elements in the DOM, and the last one has class `latest`
  - All-zero data shows the empty-state text
  - `Sparkline` with `[1,2,3]` renders one `polyline`
- [ ] **Step 2:** Run `npx vitest run src/components/charts.test.jsx`. Expected: FAIL.
- [ ] **Step 3:** Implement the components.
- [ ] **Step 4:** Run `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Commit both files.

### Task 3: Dashboard page and styles

**Files:**
- Modify: `src/pages/Dashboard.jsx` (rewrite the `Dashboard` export and keep its props: `{cargo, tickets, bookings, transfers, transfersMissing, onNavigate}`, plus a new optional `userName`)
- Modify: `src/App.jsx:200` to pass `userName={session.fullName}`
- Modify: `src/styles.css`, adding a `/* ── Dashboard ── */` section and removing the ledger and bars rules that are no longer used
- Test: `src/pages/Dashboard.test.jsx`

**Interfaces:**
- Consumes: everything from Tasks 1 and 2, `summarizeTransfers` from `src/lib/transfers.js`, and `Icon`, `TagId`, `Route` from `src/components/ui.jsx`

**Layout, top to bottom:**
1. **Header row:** "Good morning/afternoon/evening, {first name}" and today's date (`en-GB` long format) on the left. On the right, a segmented control for the periods (buttons with `aria-pressed`, starting at `defaultPeriod`) and a "+ New" menu button that navigates to cargo.
2. **Four cards** (`.kpi`), each with a label, a big figure (expanded Archivo), a change chip (▲ in `--paid`, ▼ in `--owed`, "New" when null, hidden for All time) and a Sparkline of the last 6 months:
   - "Cargo billed": SSP figure, with a note giving the shipment count.
   - "Travel billed": $ figure, with a note giving the ticket and booking count.
   - "Owed to Perwaani": one line per currency in `--owed`, or "All settled" in `--paid`.
   - "Transfers waiting": one line per payout currency with its count, or "None waiting". When `transfersMissing` is set, it says "Not set up".
3. **Two columns, 2fr and 1fr:** a "Revenue by month" panel with tabs (Cargo · SSP / Travel · $ / Transfer fees · each currency present) and `MonthBars`, next to a "Who owes most" panel built from `topDebtors`. Each row is a button that calls `onNavigate(page)` and shows the name, kind, amount and "N days".
4. **Two columns, 2fr and 1fr:** "Latest activity" (8 rows, each with a type icon, a reference, the customer, the date, the amount and a pill: Paid, Part paid or Owes), next to "Cargo mix", which shows the top 6 items and the payment methods as existing-style meter bars.

- [ ] **Step 1: Write failing render tests:**
  - Empty data renders "Nobody owes anything." and "All settled", with no "NaN" or "Infinity" in the text
  - With one owed cargo (SSP 600 owed) and one owed booking ($20), both amounts appear and the text contains no SSP+$ sum
  - Clicking a debtor row calls `onNavigate("cargo")`
  - Clicking "Last 3 months" sets `aria-pressed="true"` on that button
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the page, the CSS and the App.jsx prop.
- [ ] **Step 4:** Run `npx vitest run && npx eslint src && npm run build`. Expected: all clean.
- [ ] **Step 5: Visual check.** Render the page with real-shaped sample data in headless Chromium (`~/.cache/ms-playwright/chromium-1254`) at 1440×900 and 390×844, in light and dark. Look at the screenshots and fix anything that's misaligned, clipped or low-contrast.
- [ ] **Step 6:** Commit, then push after the user confirms.
