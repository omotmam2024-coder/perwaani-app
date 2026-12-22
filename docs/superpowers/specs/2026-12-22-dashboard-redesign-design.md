# Dashboard redesign (short design)

Approved by the user on 2026-12-22.

## Intent
Make the Dashboard look like a professional business tool. In a few seconds an owner or manager should see how the business is doing and who owes money. Today the page shows only all-time totals and plain lists, with no sense of time.

## Goals
- A period switch: Today, This month, Last 3 months, All time. It opens on the most recent period that has records, so the page is never blank. The data currently ends in August 2026.
- Four figure cards: Cargo billed (SSP), Travel billed ($), Owed to Perwaani (one line per currency), and Transfers waiting (count and amount per currency). Each card shows the change against the previous period of the same length, where there is one, plus a small 6-month trend line.
- Monthly revenue chart: bars for the last 6 months, with one currency at a time chosen by tabs (Cargo SSP or Travel $). Transfers add only their fees, in their own currencies.
- "Who owes most": the top debtors across all registers, each with name, register, amount in its own currency and days outstanding. Clicking one opens that register.
- Latest activity: kept, with type icons and status pills (Paid, Part paid, Owes).
- A side panel with the cargo mix and payment methods, kept but restyled.
- A greeting line with the user's name and today's date.

## Non-goals and anti-goals
- **Non-goal:** new libraries. Charts are drawn by hand in SVG, inside the existing React and CSS.
- **Non-goal:** changing other pages or the database.
- **Anti-goal:** adding SSP, $ and Birr together anywhere. This would be a failure even if everything else worked.
- **Anti-goal:** empty-looking cards when the chosen period has no records.

## Constraints
- Uses the existing tokens in `src/styles.css`: logo palette, Archivo font with expanded width for figures, and light and dark themes.
- Charts are accessible: each has a text label or summary, and colour is never the only signal.
- Works on mobile: cards stack 2×2 and then 1 column.

## Approaches
1. **Hand-made SVG charts in the current components (chosen).** No dependencies and full control of the look. It's a little more code.
2. **A chart library such as Recharts.** Faster to write, but it adds about 100 KB and has its own look to fight.
3. **Restyle only, with no time periods.** The least work, but it doesn't fix the real gap, which is the missing sense of time.

## The builder's calls
- **Calculations:** period maths and per-currency totals go in a pure module, `src/lib/dashboard.js`, with tests.
- **Dates:** cargo uses `receivingDate`, tickets `date`, bookings `bookingDate` and transfers `date`.
- **"Opens the record":** goes to that register's page. There is no deep link to a single record yet.
