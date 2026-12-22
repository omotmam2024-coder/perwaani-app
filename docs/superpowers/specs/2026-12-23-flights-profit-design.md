# Flights & profit (design)

Approved by the user on 2026-12-23.
## Context
Perwaani hires planes to fly the cargo it has weighed and charged for to Pochalla. Its passengers fly Juba ⇄ Pochalla on the same planes. The plane hire is paid in **US dollars**, out of the money collected for cargo (in SSP) and for tickets and bookings (in $).

Today the app only records money coming in, so the owner can't see what is left after paying for planes. **Goal:** record each hired flight, with its cost and what was on board, and show the profit per flight and per day, week and month.

From the live data:
- All 67 cargo records go to Pochalla.
- All bookings are Juba → Pochalla.
- Tickets run in both directions.
- Nothing in the app records a cost yet.

## Decisions made with the user
- **Plane hire is paid in $.**
- **SSP → $ uses a rate typed in for each flight.** The rate is SSP per $1. It is stored with the flight, so a later rate never changes an old flight's result.
- **Load is picked per flight.** When recording a flight, you tick the cargo, tickets and bookings that flew on it, from a list of items not yet flown.

## My calls (correct any of these)
- **Profit is worked out on the amount billed.**
  - Profit for a flight, in $ = (cargo billed in SSP ÷ the flight's rate) + tickets and bookings billed in $ − plane hire in $ − other costs in $.
  - Next to it, the flight sheet shows how much of that has actually been collected and how much is still owed. A flight can then show a profit that isn't all in hand yet.
- **Other costs:** each flight also has an optional "Other costs ($)" amount with a note, for things like fuel, landing fees or loading. Hire and other costs are shown separately.
- **Single flight per item:** each cargo record, ticket and booking can be on one flight only. Unticking an item puts it back in "waiting to fly".
- **Who can do what:**
  - Admins and managers can add, edit and delete flights and their loads.
  - Staff and viewers can see them.
  - Profit figures follow the same rules as the rest of the app; viewers already see revenue.
- **Not shown on the Dashboard.** Profit lives on the new Flights page and in a new "Flights" report on the Reports page.
- **Deleting:** deleting a flight returns its items to "waiting to fly". It never deletes the cargo, tickets or bookings themselves.

## Non-goals
- No general expense book (salaries, rent and so on).
- No exchange-rate service.
- No change to how cargo, tickets or bookings are priced.

## Anti-goals
- **Never add SSP and $ together without the flight's typed rate.** A flight with no rate shows no $ profit; it shows "Rate needed" instead.
- Never lose or duplicate an item between flights.

## What the user will see
**Flights page** (new menu item between Bookings and Transfers):
```
Flights                                   [+ Record flight]
Waiting to fly: 12 cargo · 3 bookings · 1 ticket
┌──────────┬──────────────┬────────┬──────────┬──────────┬──────────┐
│ Date     │ Plane/operator│ Load   │ Income $ │ Costs $  │ Profit $ │
│ 20 Dec   │ 5Y-ABC Juba Air│ 18c 6p │ 13,240   │ 9,000    │ 4,240 ▲  │
└──────────┴──────────────┴────────┴──────────┴──────────┴──────────┘
```
**Flight form** (side panel, like the other registers):
- date, route (defaults to Juba → Pochalla), plane or operator, plane hire ($), other costs ($) with a note, and rate (SSP per $1);
- a "Load" list of unflown cargo, tickets and bookings with tick boxes, filtered to dates up to the flight date. Items already on this flight start ticked;
- a live summary:
  - cargo SSP billed and its $ equivalent;
  - tickets and bookings billed in $;
  - costs;
  - **profit in $**;
  - collected so far and still owed.

**Flight sheet print:** the same letterhead as the reports, listing the load, the income, the costs and the profit.

**Reports page:** a new "Flights" report type (Daily, Weekly, Monthly).
- It lists flights in the period with their profit, and totals.
- Cargo is shown in SSP and converted to $ at each flight's own rate.
- Totals are added up only in $, after conversion.

## Approaches
1. **Chosen:** a Flights register. Each cargo record, ticket and booking gets a `flight_id`; each flight stores its own $ costs and SSP rate. This gives per-flight profit and a "waiting to fly" list, which is what the user picked.
2. **A general expenses list with flight notes.** Quicker, but it can't show per-flight profit or what is waiting to fly.
3. **Profit by period only** (that period's income minus that period's plane costs). Simplest, but the user chose to pick each flight's load.

## Left to the builder
- Saving a flight's load goes through one database function (`set_flight_load`), so linking and unlinking happen together and an item already on another flight can't be taken.
- Rate input: whole or decimal SSP per $1, and it must be greater than 0 to count.
