# Money transfers — design

## Why
Perwaani runs a money transfer service between Juba, Pochalla and Ethiopian towns (Gambella, Pinyudo, Abobo, Dimma and more). Senders pay in SSP; receivers collect Birr. Today none of this is in the app. Staff need one place to record a transfer, give the sender a receipt with a pickup code, see what is waiting for collection at each office, pay it out safely, and see the fees earned.

## Goals
- Record a transfer: sender, receiver, offices, amount sent, fee, rate, payout.
- Print a receipt for the sender with the reference and pickup code.
- Pay out only when the receiver gives the right pickup code, recording who collected it and their ID.
- See money waiting for pickup and fees earned, per currency.

## Non-goals
- No SMS or messaging to receivers.
- No live exchange-rate feed; staff type today's rate.
- No balances per office or cash-drawer reconciliation.

## Anti-goals
- Money waiting for pickup must never be counted as Perwaani revenue; only fees are revenue.
- Currencies are never added together (SSP, ETB, USD stay separate everywhere).
- A transfer must not be marked paid out without the correct pickup code.

## Approaches considered
1. **Separate Transfers register with a database-checked payout (chosen).** Same layout as Cargo/Tickets/Bookings; a `transfers` table; payout goes through a database function that checks the role, the status and the pickup code. Safe even if someone bypasses the app.
2. Payout as an ordinary edit, code checked only in the app. Simpler, but anyone who can edit could mark a transfer paid without the code, and staff (who can't edit) couldn't pay out.
3. Reuse the cargo register with a "money" item type. Least code, but cargo has no currencies, rates, codes or payout step — it would be confusing and unsafe.

## The design
- **Page:** "Transfers" under Registers in the sidebar.
- **Record ("Send money" side panel):**
  - Sender: name, phone, sending office.
  - Receiver: name, phone, collection office (Juba, Pochalla, Gambella, Pinyudo, Abobo, Dimma suggested; any other place can be typed).
  - Money: amount sent + currency (default SSP), fee (in the sent currency), rate as "[sent currency] per 1 [payout currency]" (default "SSP per 1 Birr"), payout amount + currency (default ETB). Payout = amount ÷ rate, rounded to 2 decimals, editable. Same currency → rate 1. Amount paid by sender (blank = paid in full) against amount + fee.
  - Reference `TRF-0001` (next in sequence) and a random 6-digit pickup code, both set when saved.
- **Status:** Waiting for pickup → Paid out; or Cancelled / Refunded (edit, manager/admin).
- **Pay out:** button on waiting rows opens a dialog: pickup code (must match), collected by (defaults to receiver), ID/passport number. The database function `pay_out_transfer` checks role (admin, manager or staff), status Waiting and the code, then sets Paid out, time, staff name, collector and ID.
- **Register:** reference tag, sender, receiver, route (JUBA → GAMBELLA), date, sent, fee, payout, status; filter "All / Waiting for pickup"; print receipt, pay out, edit, delete.
- **Receipt:** printed for the sender: reference, pickup code, both parties, offices, amounts, rate, fee, total paid.
- **Dashboard:** Transfers panel — payout waiting for pickup (per payout currency, with count), fees earned (per fee currency), and balance owed by senders.
- **Reports:** a Transfers line; fees counted as revenue in their own currency.
- **Search:** top search finds transfers by sender or receiver.
- **Database:** new `transfers` table, row-level security matching the other registers, and `pay_out_transfer`, in `supabase/transfers.sql` for the user to run. Until it is run, the Transfers page explains what to do and the rest of the app works normally.

## Left to the builder
Exact column names, layout details, and the wording of messages — following the existing registers.
