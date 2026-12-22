# Printed Reports Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Reports page into a builder for printable Cargo, Ticketing, Invoices and Transfers reports. Each report comes as a Daily, Weekly or Monthly version on Perwaani letterhead.

**Architecture:** `src/lib/reports.js` builds a plain report model from the records; it is pure and tested. `src/print/reportHTML.js` renders that model to a self-contained HTML page with the letterhead and print CSS. `src/pages/Reports.jsx` holds the controls, previews the HTML in an `<iframe srcdoc>`, and prints it with `printInNewWindow`.

**Tech Stack:** React 19, Vite, Vitest with jsdom. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-22-printed-reports-design.md`

## Global Constraints
- No new dependencies. Reuse `printInNewWindow`, `printLogoUrl`, `esc`, `COMPANY_ADDRESS` and `SENDING_FORM_PHONES` from `src/print/print.js`.
- Never add different currencies together. Every money total is a `{[cur]: number}` map, rendered one line per currency. Cargo is always `"SSP"`, tickets and bookings are always `"$"`, invoices use their `currency` field, and transfers use `sentCurrency` (fees and amount sent) or `payoutCurrency` (payouts).
- Record dates: cargo `receivingDate`, tickets `date`, bookings `bookingDate`, transfers `date`, invoices `invoice_date` (raw DB rows). Dates are ISO `YYYY-MM-DD`, compared as strings, with an exclusive end. Build local dates with `getFullYear`, `getMonth` and `getDate`, never `toISOString`.
- Blank `amountPaid` means paid in full. Use `calcPaid` and `calcBal` from `src/lib/format.js`. For transfers, owed is `owedOf` and fees skip `CLOSED`, both from `src/lib/transfers.js`.
- Weeks run Monday to Sunday.
- Every value from a record that goes into HTML passes through `esc()`.
- The printout never shows "NaN", "undefined" or "Infinity".

## Review Focus
- **A period with no records:** each section shows "No records in this period." and totals read 0, with no empty tables. Test in Tasks 1 and 2.
- **Transfers in several currencies:** totals keep SSP, ETB and $ apart, and Cancelled or Refunded fees are left out. Test in Task 1.
- **The current month in progress:** the comparison uses the same number of days of the previous month. Test in Task 1.
- **Hostile text in a record**, such as `<script>` in a name: it is escaped in the HTML. Test in Task 2.
- **The invoices table failing to load:** the Invoices report shows the load error and the other reports still work. Test in Task 3.

---

### Task 1: Report model

**Files:**
- Create: `src/lib/reports.js`
- Create: `src/lib/reports.test.js`

**Interfaces:**
- Produces:
  - `REPORT_TYPES = [{id:"cargo",label:"Cargo"},{id:"ticketing",label:"Ticketing"},{id:"invoices",label:"Invoices"},{id:"transfers",label:"Transfers"}]`
  - `REPORT_PERIODS = [{id:"daily",label:"Daily"},{id:"weekly",label:"Weekly"},{id:"monthly",label:"Monthly"}]`
  - `reportPeriod(period, anchorISO, todayISO) -> {start, end, label, buckets:[{start,end,label}], prevStart, prevEnd}`
    - daily: `[anchor, anchor+1)`. The label looks like "Tuesday 22 December 2026". Buckets is `[]`.
    - weekly: Monday to the following Monday around the anchor. The label looks like "Week of 21–27 December 2026". There are 7 day buckets, labelled like "Mon 21 Dec".
    - monthly: the first of the anchor's month to the first of the next month. The label looks like "December 2026". Buckets are Monday–Sunday weeks clipped to the month, labelled like "1–6 Dec". The previous window is the previous month. When the month contains `todayISO`, it covers the same number of days, clamped as in `src/lib/dashboard.js` periodRange "month".
  - `buildReport(type, period, anchorISO, data, todayISO) -> Report`
    - `data = {cargo, tickets, bookings, transfers, invoices}`. Invoices are raw DB rows.
    - `Report = {type, period, title, periodLabel, sections: Section[]}`. `title` is, for example, "Cargo report — Daily".
    - `Section` is one of these, rendered by Task 2:
      - `{kind:"records", title, columns:[{key,label,align?}], rows:[{...cells}], totals:{label, cells}}`. Money cells hold `{[cur]:number}` maps; other cells are strings.
      - `{kind:"breakdown", title, columns, rows, totals}`. The rows are the buckets. Columns: Period, Count, Billed, Collected, Owed. For invoices: Period, Count, Total. For transfers: Period, Count, Sent, Fees, Paid out.
      - `{kind:"figures", title, items:[{label, value:{[cur]:n}|string, change?:number|null}]}`. Change uses `pctChange` from `src/lib/dashboard.js`.
      - `{kind:"list", title, columns, rows}`. Used for the largest debts and the top customers.
      - `{kind:"signatures", labels:["Prepared by","Checked by"]}`
    - **Daily** = records + signatures.
    - **Weekly** = breakdown + list ("Largest amounts owed", top 5) + signatures. Invoices have no debts list.
    - **Monthly** = figures ("This month vs last month": billed, collected, owed for cargo/ticketing; total for invoices; sent, fees for transfers) + breakdown + list ("Top customers", top 5 by billed) + list ("Still owed", every owed record in the month). Invoices have no "Still owed".
    - Records rows per type:
      - cargo: Date, Sender → Receiver, Item, Payment, Billed, Paid, Owed.
      - ticketing: Date, Type (Ticket/Booking), Ref (#ticketNo or bookingId), Passenger, Route ("Juba → Nairobi"), Billed, Paid, Owed.
      - invoices: Invoice no, Date, For (Cargo/Ticket/Booking), Subtotal, Tax, Total, Issued by.
      - transfers: Ref, Date, Sender → Receiver, Route (offices), Sent, Fee, Payout, Status (statusLabel), Received by.
      - Rows are sorted by date, then reference.

- [ ] **Step 1: Write failing tests** in `src/lib/reports.test.js`:
  - `reportPeriod("weekly","2026-12-22","2026-12-22")`: start "2026-12-21", end "2026-12-28", 7 buckets, first bucket label "Mon 21 Dec".
  - `reportPeriod("monthly","2026-12-10","2026-12-22")`: start "2026-12-01", end "2027-01-01", first bucket `{start:"2026-12-01", end:"2026-12-07"}`, prevStart "2026-11-01", prevEnd "2026-11-23".
  - `reportPeriod("monthly","2026-08-10","2026-12-22")`: prevStart "2026-07-01", prevEnd "2026-08-01".
  - `reportPeriod("daily","2026-12-22",…).label === "Tuesday 22 December 2026"`.
  - Daily cargo with 2 records that day and 1 the day before gives 2 rows. Totals: billed `{SSP:…}`, and owed is correct when one has `amountPaid` 400 of 1000.
  - Daily transfers with SSP and ETB, one Cancelled: the fee total leaves out the Cancelled fee, and sent totals keep SSP and ETB apart.
  - Daily ticketing mixes a ticket and a booking; both rows are "$", with Type "Ticket" and "Booking".
  - Weekly cargo has 7 breakdown rows, and the row for the day with records holds the count and billed.
  - Monthly invoices: the figures section totals by currency from raw rows (`invoice_date`, `currency`, `total`).
  - An empty period gives records sections with `rows: []`, and the totals are maps with no keys.
- [ ] **Step 2:** Run `npx vitest run src/lib/reports.test.js`. Expected: FAIL.
- [ ] **Step 3:** Implement `src/lib/reports.js`.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all pass.
- [ ] **Step 5:** Commit the two files.

### Task 2: Report HTML renderer

**Files:**
- Create: `src/print/reportHTML.js`
- Create: `src/print/reportHTML.test.js`

**Interfaces:**
- Consumes: `Report` from Task 1, plus `esc`, `printLogoUrl`, `COMPANY_ADDRESS`, `SENDING_FORM_PHONES` and `FONT_HREF` from `src/print/print.js`, and `fmt` from `src/lib/format.js`.
- Produces: `buildReportHTML(report, {printedBy, printedAt}) -> string`. This is the body content: the letterhead and the sections. `REPORT_STYLES`, a CSS string, is appended after `PRINT_STYLES` when printing.
  - **Letterhead:** the logo `<img class="rp-logo" src=printLogoUrl()>`, "PER WAANI GENERAL TRADING & INVESTMENT CO. LTD", `COMPANY_ADDRESS` and the phones joined with " · ". On the right: the report title, the period label, and "Printed by {name} · {printedAt}". The letterhead ends with a navy 3px rule.
  - **Sections:** each has an `<h2>`. Tables get zebra rows, a right-aligned money column with one currency per line (`SSP 1,000<br>ETB 50`), and a bold totals row. Change values show "▲ 12%" or "▼ 5%", or "—" when null.
  - **Empty records or breakdown with no counts:** show "No records in this period."
  - **Signatures:** two boxes, each with a label, a line, and "Name / Date".
  - **`REPORT_STYLES`:**
    - `@page { size: A4; margin: 14mm 12mm 16mm; @bottom-left { content: "Perwaani · {report title}" } @bottom-right { content: "Page " counter(page) " of " counter(pages) } }`. The bottom-left text is set through a CSS custom string; it's acceptable to inline the title with esc in a `<style>` block emitted inside the HTML.
    - `body{padding:0}`
    - `thead { display: table-header-group }` and `tr { break-inside: avoid }`
    - All colours as hex. Print has no theme, and the palette matches the invoice print: navy #2b3990, ink #16204a, muted #6b7493, rule #d8dde8, owed #c1352b.

- [ ] **Step 1: Write failing tests:**
  - The HTML contains `class="rp-logo"`, the company name, the report title and the period label.
  - A record whose sender is `<script>x</script>` is escaped (`&lt;script&gt;`).
  - A money map `{SSP:1000, ETB:50}` renders "SSP 1,000" and "ETB 50" in the same cell, and no "1,050" appears.
  - An empty report renders "No records in this period." and contains no "NaN", "undefined" or "Infinity".
  - The signatures section renders "Prepared by" and "Checked by".
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 3: Reports page

**Files:**
- Modify: `src/pages/Reports.jsx`. Rewrite it: remove the old tables and Targets, and keep the export name `Reports`.
- Modify: `src/App.jsx`, the Reports render line, to pass `userName={session.fullName}`.
- Modify: `src/print/print.js`, only if `writeAndPrint` needs an optional extra-styles parameter: `writeAndPrint(win, html, extraStyles = "")` and `printInNewWindow(content, extraStyles = "")`. Existing callers stay unchanged.
- Modify: `src/styles.css`, adding a `/* ── Reports ── */` section and removing unused `.report-grid` and `.kpi-meter` rules if nothing else uses them (grep first).
- Test: `src/pages/Reports.test.jsx`

**Interfaces:**
- Consumes: Tasks 1 and 2, and `sb.select("invoices")` from `src/lib/supabase.js` (it returns raw rows and pages past 1000).
- Props: `{cargo, tickets, bookings, transfers, transfersMissing, userName}`.

**UI, top to bottom:**
1. `PageHead` "Reports" with a primary **Print** button (print icon). It calls `printInNewWindow(buildReportHTML(report,{printedBy:userName||"—", printedAt}), REPORT_STYLES)`.
2. **A toolbar:**
   - type tabs, using `.segmented` with `aria-pressed`
   - period tabs, using `.segmented`
   - a date control: `<input type="date">` for daily and weekly, `<input type="month">` for monthly. It defaults to today's date or month.
   - "‹ Previous" and "Next ›" buttons that step one day, week or month
3. **A preview panel:** an `<iframe title="Report preview" srcdoc=…>` at the A4 width ratio (`width:100%`, `aspect-ratio: 210/297`, `max-width: 900px`, white background, shadow). Its srcdoc is the full document, with the same `<head>` that `writeAndPrint` builds plus `REPORT_STYLES`.
4. **Invoices:** fetched once on mount, with a loading state. On error, the Invoices tab shows the message (for example the existing `INVOICES_NOT_SET_UP` when the table is missing). The other tabs keep working.
5. When `transfersMissing` is set, the Transfers tab shows "Transfers aren't set up yet."

- [ ] **Step 1: Write failing tests**, with `sb.select` mocked through `vi.mock("../lib/supabase", …)` and time frozen with `vi.useFakeTimers({toFake:["Date"]})` at 2026-12-22:
  - The default view is Cargo · Daily for 2026-12-22, and the iframe srcdoc contains "Cargo report — Daily" and "Tuesday 22 December 2026".
  - Clicking "Weekly" changes the srcdoc to contain "Week of 21–27 December 2026".
  - "‹ Previous" on Daily moves to 21 December.
  - When the invoices fetch rejects, the Invoices tab shows the error text, and clicking Cargo still renders a preview.
  - Clicking Print calls the mocked `printInNewWindow` once.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run && npx eslint src && npm run build`. Expected: clean.
- [ ] **Step 5: Visual check (controller).** Print each report type × period to PDF with headless Chromium, using browser headers on, and look at the pages: the letterhead, the tables, no browser URL, and the page footer. Also screenshot the page at 1440px and at 390px.
- [ ] **Step 6:** Commit.
