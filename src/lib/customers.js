import { calcBal } from "./format";
import { counted, ownMoney } from "./records";
import { CLOSED, owedOf, totalDue } from "./transfers";

// Customers, built from the records already loaded. The database decides which
// customer each record belongs to (customer_id, supabase/relations.sql).
// known: { id: name } as saved, so a joined customer goes by the name that was kept.
// Money stays in its own currency. Only the payer is a customer: the cargo
// sender, the passenger and the sender of a transfer.
export function customersOf({ cargo = [], tickets = [], bookings = [], transfers = [] }, known = {}) {
  const live = new Set([...counted(bookings), ...counted(tickets)]);
  const entries = [
    ...cargo.map(r => ({ r, kind:"Cargo", date:r.receivingDate, name:r.senderName, phone:r.senderContact, text:`${r.description || "Cargo"} to ${r.receiverName || "—"}`, cur:"SSP", billed:Number(r.amount) || 0, owed:calcBal(r.amount, r.amountPaid) })),
    ...bookings.map(r => ({ r, kind:"Booking", date:r.bookingDate, name:r.passengerName, phone:r.phone, text:`${r.bookingId}, ${r.from || "—"} to ${r.to || "—"}`, cur:"$", billed:Number(r.total) || 0, owed:calcBal(r.total, r.amountPaid), off:!live.has(r) })),
    ...ownMoney(tickets).map(r => ({ r, kind:"Ticket", date:r.date, name:r.passengerName, phone:r.phone, text:`#${r.ticketNo}, ${r.from || "—"} to ${r.to || "—"}`, cur:"$", billed:Number(r.fees) || 0, owed:calcBal(r.fees, r.amountPaid), off:!live.has(r) })),
    ...transfers.map(r => ({ r, kind:"Transfer", date:r.date, name:r.senderName, phone:r.senderPhone, text:`${r.ref} to ${r.receiverName || "—"}`, cur:r.sentCurrency === "USD" ? "$" : r.sentCurrency, billed:totalDue(r), owed:owedOf(r), off:CLOSED.has(r.status) })),
  ].filter(e => e.r.customerId != null);

  const byId = new Map();
  for (const e of entries.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))) {   // newest first
    let c = byId.get(e.r.customerId);
    if (!c) byId.set(e.r.customerId, c = { id:e.r.customerId, name:known[e.r.customerId] || e.name, phone:"", names:[], entries:[], billed:{}, owed:{}, last:e.date });
    c.phone ||= String(e.phone || "").trim();
    const same = n => n.trim().replace(/\s+/g, " ").toLowerCase();
    if (e.name && ![c.name, ...c.names].some(n => same(n) === same(e.name))) c.names.push(e.name);
    c.entries.push(e);
    if (e.off) continue;   // cancelled: listed, not counted
    c.billed[e.cur] = (c.billed[e.cur] || 0) + e.billed;
    if (e.owed > 0.005) c.owed[e.cur] = (c.owed[e.cur] || 0) + e.owed;
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}
