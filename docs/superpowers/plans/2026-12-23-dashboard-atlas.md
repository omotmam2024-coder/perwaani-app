# Dashboard redesign (profit first) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the Dashboard in the layout of perwaani.png, led by "Profit after plane hire" in $, with a figure strip, a line chart with range buttons, an income ring, latest activity and "Needs attention" cards.

**Architecture:** All figures come from a new pure module `src/lib/overview.js` (tested on its own), built on `flightLoad`/`flightProfit` (src/lib/flights.js) and `toEntries`/`topDebtors`/`monthlySeries`/`pctChange` (src/lib/dashboard.js). The page `src/pages/Dashboard.jsx` is rewritten to render them, with two new SVG charts (`LineChart`, `Ring`) in `src/components/charts.jsx`. App passes `flights`.

**Tech Stack:** React 19, Vite, Vitest + jsdom + @testing-library/react, plain CSS in `src/styles.css`.

**Spec:** docs/superpowers/specs/2026-12-23-dashboard-atlas-design.md

## Global Constraints

- Never add SSP and $ together. Cargo becomes $ only via `flightProfit` (each flight's own rate).
- A group with flights but none rated shows the string "Rate needed" for income/profit, never $0. Costs ($) always count every flight; income and profit count rated flights only.
- Borrow the picture's layout only: no "Atlas" name, logo, colours or copy anywhere.
- Local dates only (build ISO strings from getFullYear/getMonth/getDate; never `toISOString`).
- No chart library; SVG by hand like `Sparkline`. No new dependencies. No database changes.
- $ amounts on screen show 0 or 2 decimals (`money("$", n)` from src/lib/format.js after rounding to cents).
- Keep the light theme and existing CSS variables in `src/styles.css`; phones (<600px) stack every part in one column with nothing clipped at 390px.
- Commit with: `git -c user.name=Claude -c user.email=noreply@anthropic.com commit -m "<subject>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- <paths>`; never touch `supabase/`.

## Review Focus

1. No flights at all (new install): headline "No flights yet", chart/ring empty messages, attention still lists debtors/cargo — no NaN, no crash.
2. Flights exist but none rated in the range: headline "Rate needed", costs still shown, ring empty message.
3. Flights with blank or invalid dates: ignored in ranges/series, never crash.
4. Negative profit: shown in red with a minus sign; chart line dips below a visible zero line.
5. Transfers table missing (`transfersMissing`): strip card says "Not set up", no transfer attention card.

---

### Task 1: Overview figures (`src/lib/overview.js`)

**Files:**
- Create: `src/lib/overview.js`
- Test: `src/lib/overview.test.js`

**Interfaces:**
- Consumes: `flightLoad(flight, data)`, `flightProfit(flight, load)`, `unflown(data)` from `src/lib/flights.js`; `topDebtors(entries, perCurrency, now)` from `src/lib/dashboard.js`; `money` from `src/lib/format.js`.
- Produces:
  - `RANGES = [{id:"1m",label:"1M"},{id:"3m",label:"3M"},{id:"6m",label:"6M"},{id:"1y",label:"1Y"}]`
  - `overviewRange(id, now) -> {start, end, prevStart, prevEnd}` (ISO strings, end exclusive). "1m": start = 1st of this month, end = tomorrow; prev = 1st of last month up to the same day-of-month (clamped), like `periodRange("month")` in dashboard.js. "3m"/"6m"/"1y": start = 1st of the month 2/5/11 months back, end = tomorrow; prev = the same number of whole months immediately before start, ending at start.
  - `flightRows(flights, data) -> [{id, date, rated, incomeUsd, costsUsd, profitUsd, cargoUsd, ticketsUsd, bookingsUsd}]` — date = valid "YYYY-MM-DD" or null; incomeUsd/profitUsd/cargoUsd null when unrated; ticketsUsd/bookingsUsd = billed $ of the load's tickets (`fees`) and bookings (`total`); every $ rounded to cents.
  - `profitSummary(rows, range) -> {count, rated, unrated, incomeUsd, costsUsd, profitUsd, split:{cargo, tickets, bookings}}` — rows with a date in [start,end). incomeUsd/profitUsd = sums over rated rows, but **null when count>0 && rated===0**; 0 when count===0. costsUsd = sum over all rows. split = sums over rated rows.
  - `profitSeries(rows, id, now) -> [{label, value}]` — "1m": one point per day from the 1st to today, value = cumulative profit of rated flights up to that day, label "1 Dec" style; others: one point per month in the range, value = that month's rated profit, label "Dec".
  - `attentionItems({rows, data, entries, transfersSummary, transfersMissing}, now) -> [{id, title, detail, page}]` — in this order, each only when it applies, at most 4:
    - `rate`: unrated rows count n>0 → title `${n} flight${n===1?"":"s"} need${n===1?"s":""} a rate`, detail "Profit can't be worked out until the SSP rate is entered.", page "flights".
    - `debt`: biggest single debtor in SSP, else in $ (from `topDebtors(entries,1,now)`) → title `${money(cur, owed)} owed by ${name}`, detail "Largest unpaid balance", page = that row's page.
    - `fly`: `unflown(data).cargo.length` n>0 → title `${n} cargo waiting to fly`, detail "Not on any flight yet", page "flights".
    - `payout`: when not transfersMissing and waiting count c>0 (sum of `transfersSummary.waiting[cur].count`) → title `${c} transfer${c===1?"":"s"} waiting for payout`, detail "Ready to pay out", page "transfers".
    - none apply → `[{id:"clear", title:"All clear", detail:"Nothing needs your attention right now.", page:null}]`.

- [ ] **Step 1: Write the failing tests** in `src/lib/overview.test.js` (fixed `now = new Date(2026, 11, 22)`):
  - `overviewRange("1m", now)` → `{start:"2026-12-01", end:"2026-12-23", prevStart:"2026-11-01", prevEnd:"2026-11-23"}`; `"3m"` → start "2026-10-01", prevStart "2026-07-01", prevEnd "2026-10-01"; `"1y"` start "2026-01-01".
  - `flightRows`: a rated flight (rate 1000, hire 500, other 100, cargo amount 600000, one ticket fees 200, one booking total 300) → `{rated:true, cargoUsd:600, ticketsUsd:200, bookingsUsd:300, incomeUsd:1100, costsUsd:600, profitUsd:500}`; same with no rate → `rated:false, incomeUsd:null, profitUsd:null, costsUsd:600`; rate 3 with cargo 1000 → cargoUsd 333.33.
  - `profitSummary`: one rated + one unrated in range → incomeUsd/profitUsd from the rated one only, costsUsd from both, `unrated:1`; only unrated → `profitUsd:null, incomeUsd:null`; no rows in range → `profitUsd:0, count:0`; a row with date null is never counted.
  - `profitSeries("1m")` has 22 points for now=22 Dec, last value = sum of rated profit this month, cumulative (non-decreasing when all profits positive); `profitSeries("6m")` has 6 points labelled "Jul"…"Dec".
  - `attentionItems`: all four present in order rate, debt, fly, payout and capped at 4; with nothing → single "clear" item; `transfersMissing:true` → no payout item; singular wording "1 flight needs a rate", "1 transfer waiting for payout".

- [ ] **Step 2: Run** `npx vitest run src/lib/overview.test.js` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `src/lib/overview.js` with the signatures above. Reuse helpers rather than re-deriving money maths; round with `Math.round(x*100)/100`.
- [ ] **Step 4: Run** `npx vitest run src/lib/overview.test.js` — Expected: PASS. Then `npx vitest run && npx eslint src` — all pass, no warnings.
- [ ] **Step 5: Commit** `src/lib/overview.js src/lib/overview.test.js` — "Dashboard: overview figures".

### Task 2: New Dashboard page

**Files:**
- Modify: `src/pages/Dashboard.jsx` (rewrite of the render; keep `greeting`, `ChangeChip` idea, Latest activity rows)
- Modify: `src/components/charts.jsx` (add `LineChart`, `Ring`)
- Modify: `src/App.jsx` (pass `flights={flights}` to `<Dashboard>`)
- Modify: `src/styles.css` (new dashboard classes; remove rules only the old panels used)
- Test: `src/pages/Dashboard.test.jsx` (update), `src/components/charts.test.jsx` (create or extend)

**Interfaces:**
- Consumes: everything Task 1 produces; `summarizeTransfers` from src/lib/transfers.js; `Sparkline`, `compact` from charts.jsx; `Icon` from ui.jsx.
- Produces:
  - `Dashboard({ cargo, tickets, bookings, transfers = [], flights = [], transfersMissing, onNavigate, userName })`
  - `LineChart({ points: [{label, value}], format, label })` — SVG, viewBox 800×260, area fill + line, a dashed zero line when any value < 0, 4–6 x-axis labels max, y-axis 3 ticks using `compact`, `role="img"` with `aria-label={label}`; empty/flat data draws a flat line.
  - `Ring({ parts: [{label, value, tone}], center, label })` — SVG donut 160×160; parts with value ≤ 0 skipped; `role="img"`, `aria-label`; renders nothing but the track when all parts are 0.

Page layout (top to bottom; exact copy in quotes):
1. Greeting row: `greeting(now, userName)` + full date (existing format); right: buttons "Record flight" (`onNavigate("flights")`, icon "plane") and "New cargo" (`onNavigate("cargo")`, icon "cargo").
2. Strip of 5 cards (`.ov-strip`, 5 columns desktop, 2 columns tablet, 1 phone), each label + figure + optional Sparkline: "Cargo billed · this month" (SSP, 6-month cargo spark), "Travel billed · this month" ($, 6-month travel spark), "Owed to you" (one line per currency, or "All settled"), "Transfers waiting" (per currency with count, "None waiting", or "Not set up"), "Cargo waiting to fly" (count + "items").
3. Headline panel (`.ov-hero`) title "Profit after plane hire" with range buttons from `RANGES` (default "1m", `aria-pressed`): big figure = `money("$", profitUsd)` with a red class when < 0; or "Rate needed" when null; or "No flights yet" when `flights.length===0`. Change chip vs previous range via `pctChange` (hidden when either side null). Sub-row of four: "Income $", "Costs $", "Flights" (count), "Rate needed" (unrated count). Then `LineChart` of `profitSeries`, or the text "No priced flights in this period." when no rated rows in range.
4. Ring panel (`.ov-ring`) title "Where flight income comes from": `Ring` with Cargo / Tickets / Bookings from `split`, center text = income total; legend rows with $ amount and whole %; empty text "No priced flights in this period." when split sums to 0.
5. "Latest activity" panel — today's 8 newest rows table (keep current row content).
6. "Needs attention" panel — one card per `attentionItems` item: title, detail, and (when page) a button "Open" that calls `onNavigate(page)`.

- [ ] **Step 1: Write failing tests**
  - charts: `LineChart` with values [0, 50, -20] renders an svg with role img and the given aria-label and a dashed zero line element (`data-zero`); `Ring` with parts [{value:3},{value:1},{value:0}] renders 2 arcs (`data-part`), all-zero renders 0 arcs.
  - Dashboard (fixed system time 22 Dec 2026 via `vi.setSystemTime`): with one rated flight on 2026-12-16 (profit $611.67) the heading "Profit after plane hire" and "$611.67" show; with only an unrated flight "Rate needed" shows and no "$0" in the headline; with no flights "No flights yet"; clicking "3M" sets `aria-pressed="true"` on it; clicking "Record flight" calls `onNavigate("flights")`; an attention item "1 flight needs a rate" with "Open" calls `onNavigate("flights")`; `transfersMissing` shows "Not set up"; no "Atlas" text anywhere (`queryByText(/Atlas/)` null).
  - Keep or adapt existing Dashboard tests that still apply (greeting, latest activity).
- [ ] **Step 2: Run** `npx vitest run src/pages/Dashboard.test.jsx src/components` — Expected: FAIL.
- [ ] **Step 3: Implement** charts, page, App prop and CSS as specified.
- [ ] **Step 4: Run** `npx vitest run && npx eslint src && npm run build` — Expected: all pass, no warnings.
- [ ] **Step 5: Commit** the touched files — "Dashboard: profit-first layout".
