// Printed reports: builds a plain report model from records. Pure, no screen code.
// Dates are ISO "YYYY-MM-DD" strings compared as strings, end exclusive. Local
// dates use getFullYear/getMonth/getDate so time zones can't shift them.
// Money is always a {[currency]: number} map: different currencies never add up.
import { calcPaid, calcBal, OWED_EPS } from "./format";
import { owedOf, CLOSED, statusLabel } from "./transfers";
import { periodRange, pctChange } from "./dashboard";

export const REPORT_TYPES = [
  { id: "cargo", label: "Cargo" },
  { id: "ticketing", label: "Ticketing" },
  { id: "invoices", label: "Invoices" },
  { id: "transfers", label: "Transfers" },
];
export const REPORT_PERIODS = [
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = n => String(n).padStart(2, "0");
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localDate = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = localDate(s); return iso(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };
const mondayOf = s => addDays(s, -((localDate(s).getDay() + 6) % 7));
const short = m => MONTHS[m].slice(0, 3);
const validDate = d => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null);
const inRange = (d, a, b) => !!d && d >= a && d < b;

function rangeLabel(start, lastDay) {
  const a = localDate(start), b = localDate(lastDay);
  if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) {
    return `${a.getDate()}–${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
  }
  return `${a.getDate()} ${short(a.getMonth())} ${a.getFullYear()} – ${b.getDate()} ${short(b.getMonth())} ${b.getFullYear()}`;
}

export function reportPeriod(period, anchorISO, todayISO) {
  const anchor = localDate(anchorISO);
  if (period === "daily") {
    return {
      start: anchorISO, end: addDays(anchorISO, 1),
      label: `${DAYS[anchor.getDay()]} ${anchor.getDate()} ${MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`,
      buckets: [], prevStart: addDays(anchorISO, -1), prevEnd: anchorISO,
    };
  }
  if (period === "weekly") {
    const start = mondayOf(anchorISO), end = addDays(start, 7);
    const buckets = [];
    for (let i = 0; i < 7; i++) {
      const s = addDays(start, i), d = localDate(s);
      buckets.push({ start: s, end: addDays(s, 1), label: `${DAYS[d.getDay()].slice(0, 3)} ${d.getDate()} ${short(d.getMonth())}` });
    }
    return { start, end, label: `Week of ${rangeLabel(start, addDays(end, -1))}`, buckets, prevStart: addDays(start, -7), prevEnd: start };
  }
  const start = iso(new Date(anchor.getFullYear(), anchor.getMonth(), 1));
  const end = iso(new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1));
  const buckets = [];
  let s = start;
  while (s < end) {
    const next = addDays(mondayOf(s), 7);
    const e = next < end ? next : end;
    const a = localDate(s), last = localDate(addDays(e, -1));
    buckets.push({ start: s, end: e, label: a.getDate() === last.getDate() ? `${a.getDate()} ${short(a.getMonth())}` : `${a.getDate()}–${last.getDate()} ${short(a.getMonth())}` });
    s = e;
  }
  let prevStart = iso(new Date(anchor.getFullYear(), anchor.getMonth() - 1, 1)), prevEnd = start;
  if (todayISO >= start && todayISO < end) {
    const r = periodRange("month", localDate(todayISO));
    prevStart = r.prevStart; prevEnd = r.prevEnd;
  }
  return { start, end, label: `${MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`, buckets, prevStart, prevEnd };
}

// ── money helpers ──
const num = v => (v === "" || v == null || isNaN(Number(v)) ? 0 : Number(v));
const touch = (map, cur) => { if (!(cur in map)) map[cur] = 0; };
const addTo = (map, cur, n) => { touch(map, cur); map[cur] += n; };
const sumMaps = (rows, key) => { const m = {}; for (const r of rows) for (const [c, v] of Object.entries(r[key] || {})) addTo(m, c, v); return m; };
const paidOf = (amount, amountPaid) => num(calcPaid(amount, amountPaid));
const owedFrom = (amount, amountPaid) => Math.max(0, num(calcBal(amount, amountPaid)));
const curOf = c => (!c ? "SSP" : c === "USD" ? "$" : c);
const payCur = (x, e) => (x.payoutCurrency ? curOf(x.payoutCurrency) : e.cur);
const cell = (cur, n) => ({ [cur]: n });

// ── normalised entries: one shape for every record type ──
// {date, ref, name, cur, billed, paid, owed, closed}; money fields are numbers in `cur`
function cargoEntries(list) {
  return list.map(c => ({
    date: validDate(c.receivingDate), ref: c.description || "Cargo", name: c.senderName || "", cur: "SSP",
    billed: num(c.amount), paid: paidOf(c.amount, c.amountPaid), owed: owedFrom(c.amount, c.amountPaid),
    raw: c, kind: "cargo",
  }));
}
function ticketingEntries(tickets, bookings) {
  const t = tickets.map(x => ({
    date: validDate(x.date), ref: x.ticketNo != null && x.ticketNo !== "" ? `#${x.ticketNo}` : "", name: x.passengerName || "", cur: "$",
    billed: num(x.fees), paid: paidOf(x.fees, x.amountPaid), owed: owedFrom(x.fees, x.amountPaid), raw: x, kind: "Ticket",
  }));
  const b = bookings.map(x => ({
    date: validDate(x.bookingDate), ref: x.bookingId || "", name: x.passengerName || "", cur: "$",
    billed: num(x.total), paid: paidOf(x.total, x.amountPaid), owed: owedFrom(x.total, x.amountPaid), raw: x, kind: "Booking",
  }));
  return [...t, ...b];
}
function transferEntries(list) {
  return list.map(x => {
    const closed = CLOSED.has(x.status), cur = curOf(x.sentCurrency);
    return {
      date: validDate(x.date), ref: x.ref || "", name: x.senderName || "", cur, closed,
      billed: closed ? 0 : num(x.amountSent), fee: closed ? 0 : num(x.fee), owed: owedOf(x), paid: 0, raw: x, kind: "transfer",
    };
  });
}
const FOR = { cargo: "Cargo", tickets: "Ticket", bookings: "Booking" };
function invoiceEntries(list) {
  return list.map(x => ({
    date: validDate(x.invoice_date), ref: x.invoice_no || "", name: "", cur: x.currency || "SSP",
    billed: num(x.total), paid: 0, owed: 0, raw: x, kind: "invoice",
  }));
}

const entriesFor = (type, data) =>
  type === "cargo" ? cargoEntries(data.cargo || [])
    : type === "ticketing" ? ticketingEntries(data.tickets || [], data.bookings || [])
      : type === "transfers" ? transferEntries(data.transfers || [])
        : invoiceEntries(data.invoices || []);

const byDateRef = (a, b) => (a.date || "").localeCompare(b.date || "") || String(a.ref).localeCompare(String(b.ref), undefined, { numeric: true });
const within = (entries, start, end) => entries.filter(e => inRange(e.date, start, end)).sort(byDateRef);

// ── column sets ──
const L = (key, label) => ({ key, label });
const R = (key, label) => ({ key, label, align: "right" });
const COLS = {
  cargo: [L("date", "Date"), L("parties", "Sender → Receiver"), L("item", "Item"), L("payment", "Payment"), R("billed", "Billed"), R("paid", "Paid"), R("owed", "Owed")],
  ticketing: [L("date", "Date"), L("type", "Type"), L("ref", "Ref"), L("passenger", "Passenger"), L("route", "Route"), R("billed", "Billed"), R("paid", "Paid"), R("owed", "Owed")],
  invoices: [L("invoiceNo", "Invoice no"), L("date", "Date"), L("for", "For"), R("subtotal", "Subtotal"), R("tax", "Tax"), R("total", "Total"), L("issuedBy", "Issued by")],
  transfers: [L("ref", "Ref"), L("date", "Date"), L("parties", "Sender → Receiver"), L("route", "Route"), R("sent", "Sent"), R("fee", "Fee"), R("payout", "Payout"), L("status", "Status"), L("receivedBy", "Received by")],
};
const BREAK_COLS = {
  money: [L("period", "Period"), R("count", "Count"), R("billed", "Billed"), R("paid", "Collected"), R("owed", "Owed")],
  invoices: [L("period", "Period"), R("count", "Count"), R("total", "Total")],
  transfers: [L("period", "Period"), R("count", "Count"), R("sent", "Sent"), R("fee", "Fees"), R("payout", "Paid out")],
};
const TITLES = { cargo: "Cargo", ticketing: "Ticketing", invoices: "Invoices", transfers: "Transfers" };
const s = v => (v == null ? "" : String(v));
const arrow = (a, b) => `${s(a)} → ${s(b)}`;

function recordRow(type, e) {
  const x = e.raw, date = e.date || "";
  if (type === "cargo") {
    return { date, parties: arrow(x.senderName, x.receiverName), item: s(x.description), payment: s(x.paymentMethod),
      billed: cell("SSP", e.billed), paid: cell("SSP", e.paid), owed: cell("SSP", e.owed) };
  }
  if (type === "ticketing") {
    return { date, type: e.kind, ref: e.ref, passenger: e.name, route: arrow(x.from, x.to),
      billed: cell("$", e.billed), paid: cell("$", e.paid), owed: cell("$", e.owed) };
  }
  if (type === "invoices") {
    return { invoiceNo: e.ref, date, for: FOR[x.record_type] || s(x.record_type),
      subtotal: cell(e.cur, num(x.subtotal)), tax: cell(e.cur, num(x.tax)), total: cell(e.cur, e.billed), issuedBy: s(x.issued_by) };
  }
  return { ref: e.ref, date, parties: arrow(x.senderName, x.receiverName), route: arrow(x.senderOffice, x.receiverOffice),
    sent: cell(e.cur, num(x.amountSent)), fee: cell(e.cur, num(x.fee)), payout: cell(payCur(x, e), num(x.payoutAmount)),
    status: statusLabel(x.status), receivedBy: s(x.receivedBy) };
}

// Totals per column. Transfers leave out Cancelled/Refunded rows from every money total.
function totalsFor(type, entries) {
  const m = () => ({});
  const cells = {};
  if (type === "invoices") {
    cells.total = m();
    for (const e of entries) addTo(cells.total, e.cur, e.billed);
    return { label: "Total", cells };
  }
  if (type === "transfers") {
    cells.sent = m(); cells.fee = m(); cells.payout = m();
    for (const e of entries) {
      if (e.closed) continue;
      addTo(cells.sent, e.cur, e.billed); addTo(cells.fee, e.cur, e.fee);
      addTo(cells.payout, payCur(e.raw, e), num(e.raw.payoutAmount));
    }
    return { label: "Total", cells };
  }
  cells.billed = m(); cells.paid = m(); cells.owed = m();
  for (const e of entries) { addTo(cells.billed, e.cur, e.billed); addTo(cells.paid, e.cur, e.paid); addTo(cells.owed, e.cur, e.owed); }
  return { label: "Total", cells };
}

function breakdownRow(type, label, entries) {
  const t = totalsFor(type, entries).cells;
  const row = { period: label, count: String(entries.length) };
  if (type === "transfers") {
    const payout = {};
    for (const e of entries) if (e.raw.status === "Paid out") addTo(payout, payCur(e.raw, e), num(e.raw.payoutAmount));
    return { ...row, sent: t.sent, fee: t.fee, payout };
  }
  return { ...row, ...t };
}

function breakdownSection(type, p, entries, periodId) {
  const kind = type === "invoices" ? "invoices" : type === "transfers" ? "transfers" : "money";
  const rows = p.buckets.map(b => breakdownRow(type, b.label, entries.filter(e => inRange(e.date, b.start, b.end))));
  const totalRow = breakdownRow(type, "Total", entries);
  const { period: _p, count, ...cells } = totalRow;
  return { kind: "breakdown", title: `By ${periodId === "weekly" ? "day" : "week"}`, columns: BREAK_COLS[kind], rows, totals: { label: "Total", cells: { count, ...cells } } };
}

function owedListSection(type, title, entries, limit) {
  const owing = entries.filter(e => e.owed > OWED_EPS).sort((a, b) => b.owed - a.owed || byDateRef(a, b));
  const rows = (limit ? owing.slice(0, limit) : owing).map(e => ({
    date: e.date || "", ref: e.ref, name: e.name, owed: cell(e.cur, e.owed),
  }));
  return { kind: "list", title, columns: [L("date", "Date"), L("ref", "Ref"), L("name", "Customer"), R("owed", "Owed")], rows };
}

const curRank = c => (c === "SSP" ? 0 : c === "$" ? 1 : 2);
function topCustomers(type, entries, limit) {
  const map = new Map();
  for (const e of entries) {
    if (!e.name || (type === "transfers" && e.closed)) continue;
    const key = `${e.name}\u0000${e.cur}`;
    const g = map.get(key) || { name: e.name, cur: e.cur, count: 0, billed: 0 };
    g.count += 1; g.billed += e.billed; map.set(key, g);
  }
  const rows = [...map.values()].sort((a, b) => curRank(a.cur) - curRank(b.cur) || a.cur.localeCompare(b.cur) || b.billed - a.billed || a.name.localeCompare(b.name)).slice(0, limit)
    .map(g => ({ name: g.name, count: String(g.count), billed: cell(g.cur, g.billed) }));
  return { kind: "list", title: "Top customers", columns: [L("name", "Customer"), R("count", "Count"), R("billed", "Billed")], rows };
}

function figureChange(now, prev) {
  const curs = new Set([...Object.keys(now), ...Object.keys(prev)]);
  if (curs.size !== 1) return null;
  const [c] = curs;
  return pctChange(now[c] || 0, prev[c] || 0);
}

function figuresSection(type, now, prev) {
  const tn = totalsFor(type, now).cells, tp = totalsFor(type, prev).cells;
  const labels = type === "invoices" ? [["total", "Total invoiced"]]
    : type === "transfers" ? [["sent", "Sent"], ["fee", "Fees"]]
      : [["billed", "Billed"], ["paid", "Collected"], ["owed", "Owed"]];
  return { kind: "figures", title: "This month vs last month", items: labels.map(([k, label]) => ({ label, value: tn[k], change: figureChange(tn[k], tp[k]) })) };
}

const SIGN = { kind: "signatures", labels: ["Prepared by", "Checked by"] };

export function buildReport(type, period, anchorISO, data, todayISO) {
  const p = reportPeriod(period, anchorISO, todayISO);
  const all = entriesFor(type, data || {});
  const entries = within(all, p.start, p.end);
  const name = TITLES[type] || type;
  const sections = [];
  if (period === "daily") {
    sections.push({
      kind: "records", title: `${name} records`, columns: COLS[type],
      rows: entries.map(e => recordRow(type, e)), totals: totalsFor(type, entries),
    });
    sections.push(SIGN);
  } else if (period === "weekly") {
    sections.push(breakdownSection(type, p, entries, period));
    if (type !== "invoices") sections.push(owedListSection(type, "Largest amounts owed", entries, 5));
    sections.push(SIGN);
  } else {
    const prev = within(all, p.prevStart, p.prevEnd);
    sections.push(figuresSection(type, entries, prev));
    sections.push(breakdownSection(type, p, entries, period));
    if (type !== "invoices") {
      sections.push(topCustomers(type, entries, 5));
      sections.push(owedListSection(type, "Still owed", entries));
    }
  }
  const periodName = REPORT_PERIODS.find(x => x.id === period)?.label || period;
  return { type, period, title: `${name} report — ${periodName}`, periodLabel: p.label, sections };
}
