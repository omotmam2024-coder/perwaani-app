# Dashboard redesign after perwaani.png — design (short)

Approved by the user on 2026-12-23 ("yes" to the proposal in chat).

## Intent
The owner showed a picture (perwaani.png, a Dribbble shot of a finance dashboard called "Atlas") and asked for the Dashboard to look like it. The value for Perwaani: open the app and see **profit after plane hire** first, then what needs doing. We borrow the layout and feel only; no Atlas name, logo, colours or copy.

## Goals
- Layout like the picture: greeting row with action buttons; a strip of small figure cards with trend lines; one big headline panel with a large line chart and range buttons; a ring chart beside it; a table bottom-left; an attention column bottom-right.
- Headline figure: **profit after plane hire, in $**, from flights with a rate.
- Same light theme and Perwaani colours as today; phones get the same parts stacked.

## Non-goals / anti-goals
- Never add SSP and $ together. Cargo becomes $ only through a flight's own rate (`flightProfit`). Flights without a rate are counted as "Rate needed", never as $0 profit.
- No new data, tables or database changes. No copying of the picture's brand or text.

## Approaches
1. **Rebuild the Dashboard page in place (chosen).** New layout in `src/pages/Dashboard.jsx`, new pure helpers for the profit series and attention list in `src/lib/` with tests, reuse `Sparkline`, `flightProfit`, `toEntries`, `monthlySeries`, `topDebtors`.
2. Restyle CSS only around today's parts — can't produce the headline profit panel, ring or attention cards; rejected.
3. Separate "Overview" page beside the old Dashboard — two near-duplicate pages to maintain; rejected.

## The page (top to bottom)
1. **Greeting row:** "Good evening, Thape" + full date; right side buttons "Record flight" (goes to Flights) and "New cargo" (goes to Cargo).
2. **Strip of 5 small cards**, each with a 6-month trend line where it has one: Cargo billed this month (SSP) · Travel billed this month ($) · Owed to you (per currency, never summed) · Transfers waiting (per currency, or "Not set up") · Cargo waiting to fly (count, from `unflown`).
3. **Headline panel** "Profit after plane hire": big $ figure for the selected range, a green/red change chip versus the previous range of equal length, a row of four small figures (Income $, Costs $, Flights, Rate needed count), then a large line chart. Range buttons **1M · 3M · 6M · 1Y** (default 1M).
4. **Ring chart** "Where flight income comes from": shares of $ income from Cargo (converted at each flight's rate), Tickets, Bookings, over rated flights in the selected range, with a legend of $ amounts and %.
5. **Latest activity** (bottom-left): today's 8 newest records table, restyled.
6. **Needs attention** (bottom-right): up to 4 cards, each a short headline, one line of detail and a link that navigates there: flights needing a rate · biggest debtor per currency (top one) · cargo waiting to fly · transfers waiting for payout. If nothing needs doing: one "All clear" card.

## Calls I made (correctable)
- 1M = this calendar month so far; its chart is cumulative profit by flight day. 3M/6M/1Y = one point per month (profit of rated flights that month). Previous range = the same length immediately before.
- Today's "Revenue by month" tabs, "Who owes most" and "Cargo mix" panels are replaced by the strip, the headline chart and the attention cards.
- When there are no rated flights in the range: headline shows "Rate needed" (if flights exist) or "No flights yet", the chart and ring show a short empty message.
- Dashboard gets `flights` from App; buttons only navigate (each page enforces its own roles).
- Charts are hand-drawn SVG like the existing `Sparkline`; no chart library.

## Left to the builder
Exact spacing, sizes, SVG drawing details, class names, and phone breakpoints, matching the existing design tokens in `src/styles.css`.
