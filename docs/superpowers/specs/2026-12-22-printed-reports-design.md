# Printed reports (short design)

Approved by the user on 2026-12-22 ("one report for the whole business, go ahead with your recommendation").

## Intent
The Reports page should produce printed reports on Perwaani letterhead with the logo, for **Cargo, Ticketing, Invoices and Transfers**. Each report comes as a **Daily, Weekly or Monthly** version, and each version is laid out differently. The daily report is used to close the day and check the cash taken against the records; the monthly report is for the owner. There is one report for the whole business, not one per office.

## Goals
- Reports page controls: report type tabs (Cargo · Ticketing · Invoices · Transfers), a period switch (Daily · Weekly · Monthly), a date picker (a day for Daily, any day in the week for Weekly, a month for Monthly) and a **Print** button. The page shows a preview of exactly what will print.
- **Daily:** every record that day, with totals per currency and signature lines for "Prepared by" and "Checked by".
- **Weekly (Monday–Sunday):** one row per day (count, billed, collected, owed), week totals, the 5 largest debts, and the "Prepared by" and "Checked by" lines.
- **Monthly:** one row per week of the month, month totals, a comparison with the previous month over the same number of days, the top 5 customers by amount billed, and all debts still unpaid on that month's records.
- **Every printout:** A4 with a letterhead (logo, "PER WAANI GENERAL TRADING & INVESTMENT CO. LTD", address and phones), the report title and period, and "Printed by [name] on [date and time]". Every page carries a footer with a page number.
- **What each report covers:**
  - **Cargo (SSP):** sender → receiver, item, payment method, billed, paid, owed.
  - **Ticketing ($):** tickets and bookings together, with type, reference, passenger, route, billed, paid, owed.
  - **Invoices:** invoice number, date, record type, subtotal, tax, total, currency, issued by. Totals are per currency.
  - **Transfers:** reference, sender → receiver, route, amount sent, fee, payout, status and received by. Totals are per currency for sent, fees (left out for Cancelled and Refunded) and payouts, split into waiting and paid out.

## Non-goals and anti-goals
- **Non-goals:** reports per office or cashier, export to Excel or PDF files, and new libraries.
- **Removed:** the old "Targets" table with its invented targets (my call: the numbers were invented).
- **Anti-goal:** adding different currencies together anywhere.
- **Anti-goal:** printouts showing the browser's web address, NaN, or blank figures.

## Constraints
- Reuse the existing print system in `src/print/print.js`: `printInNewWindow`, `printLogoUrl`, `COMPANY_ADDRESS` and `SENDING_FORM_PHONES`, so reports match the invoices and receipts.
- Record dates: cargo `receivingDate`, tickets `date`, bookings `bookingDate`, transfers `date`, invoices `invoice_date`. Records have no time of day.
- Invoices are not loaded by the app today. The Reports page reads them from the `invoices` table, which every signed-in user may read.

## Approaches
1. **Chosen:** one pure "report model" module plus one HTML renderer. The page previews that same HTML in an iframe and prints it. The preview is exact, the logic can be tested, and it reuses the print system.
2. **Print the React screen with print CSS.** The preview and the printout drift apart, and a letterhead and per-page footers are hard to do this way.
3. **Generate PDFs with a library.** It adds a dependency and is heavier on old phones.

## The builder's calls
- The page footer and numbering use CSS `@page` margin boxes, which Chrome and Edge 131+ support. If the browser doesn't support them, the footer prints once at the end of the report.
- Weeks inside a month run Monday to Sunday and are clipped to the month. December 2026, for example, starts with Tue 1 – Sun 6 Dec.
