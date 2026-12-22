// Dashboard figures: pure functions, no screen code.
// Dates are compared as ISO "YYYY-MM-DD" strings. Local dates are built from
// getFullYear/getMonth/getDate so time zones can't shift them.
import { calcPaid, calcBal, OWED_EPS } from "./format";
import { owedOf, CLOSED } from "./transfers";

export const PERIODS = [
  { id: "today", label: "Today" },
  { id: "month", label: "This month" },
  { id: "3m", label: "Last 3 months" },
  { id: "all", label: "All time" },
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = n => String(n).padStart(2, "0");
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthStart = (now, offset) => iso(new Date(now.getFullYear(), now.getMonth() + offset, 1));
const monthKey = d => d.slice(0, 7);
const validDate = d => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null);

export function toEntries({ cargo = [], tickets = [], bookings = [], transfers = [] }) {
  const out = [];
  for (const c of cargo) {
    out.push({
      kind: "Cargo", id: c.id, date: validDate(c.receivingDate), name: c.senderName, sub: c.receiverName || "",
      group: "cargo", cur: "SSP", revenue: Number(c.amount) || 0, paid: calcPaid(c.amount, c.amountPaid),
      owed: calcBal(c.amount, c.amountPaid), page: "cargo",
    });
  }
  for (const t of tickets) {
    out.push({
      kind: "Ticket", id: t.id, date: validDate(t.date), name: t.passengerName, sub: `${t.from || ""} → ${t.to || ""}`,
      group: "travel", cur: "$", revenue: Number(t.fees) || 0, paid: calcPaid(t.fees, t.amountPaid),
      owed: calcBal(t.fees, t.amountPaid), page: "ticketing",
    });
  }
  for (const b of bookings) {
    out.push({
      kind: "Booking", id: b.id, date: validDate(b.bookingDate), name: b.passengerName, sub: `${b.from || ""} → ${b.to || ""}`,
      group: "travel", cur: "$", revenue: Number(b.total) || 0, paid: calcPaid(b.total, b.amountPaid),
      owed: calcBal(b.total, b.amountPaid), page: "bookings",
    });
  }
  for (const t of transfers) {
    out.push({
      kind: "Transfer", id: t.id, date: validDate(t.date), name: t.senderName, sub: t.receiverName || "",
      group: "transfer", cur: !t.sentCurrency ? "SSP" : t.sentCurrency === "USD" ? "$" : t.sentCurrency, revenue: Number(t.fee) || 0, paid: 0,
      owed: owedOf(t), page: "transfers", status: t.status,
    });
  }
  return out;
}

// end is exclusive: the day after today
export function periodRange(id, now) {
  if (id === "all") return null;
  const end = iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  if (id === "today") {
    return { start: iso(now), end, prevStart: iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)), prevEnd: iso(now) };
  }
  // the previous window has the same length: it ends on the same day-of-month, clamped to a shorter month
  const back = id === "3m" ? 2 : 0;
  const prevMonth = new Date(now.getFullYear(), now.getMonth() - back - 1, 1);
  const daysIn = new Date(prevMonth.getFullYear(), prevMonth.getMonth() + 1, 0).getDate();
  const prevEnd = iso(new Date(prevMonth.getFullYear(), prevMonth.getMonth(), Math.min(now.getDate(), daysIn) + 1));
  return { start: monthStart(now, -back), end, prevStart: monthStart(now, -back - (back + 1)), prevEnd };
}

const inRange = (date, start, end) => !!date && date >= start && date < end;

export function defaultPeriod(entries, now) {
  for (const id of ["today", "month", "3m"]) {
    const r = periodRange(id, now);
    if (entries.some(e => inRange(e.date, r.start, r.end))) return id;
  }
  return "all";
}

export function periodTotals(entries, range) {
  const totals = { cargo: { revenue: 0, count: 0 }, travel: { revenue: 0, count: 0 }, owed: {}, fees: {} };
  for (const e of entries) {
    if (e.owed > OWED_EPS) totals.owed[e.cur] = (totals.owed[e.cur] || 0) + e.owed;
    if (range && !inRange(e.date, range.start, range.end)) continue;
    if (e.group === "transfer") {
      if (!CLOSED.has(e.status)) totals.fees[e.cur] = (totals.fees[e.cur] || 0) + e.revenue;
    } else {
      totals[e.group].revenue += e.revenue;
      totals[e.group].count += 1;
    }
  }
  return totals;
}

export const pctChange = (now, prev) => (prev > 0 ? ((now - prev) / prev) * 100 : null);

export function monthlySeries(entries, group, now, months = 6, cur) {
  const series = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    series.push({ key: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, label: MONTHS[d.getMonth()], value: 0 });
  }
  for (const e of entries) {
    if (e.group !== group || !e.date) continue;
    if (cur && e.cur !== cur) continue;
    if (group === "transfer" && CLOSED.has(e.status)) continue;
    const m = series.find(s => s.key === monthKey(e.date));
    if (m) m.value += e.revenue;
  }
  return series;
}

const daysSince = (date, now) => {
  if (!date) return null;
  const [y, m, d] = date.split("-").map(Number);
  const ms = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(y, m - 1, d);
  return Math.max(0, Math.round(ms / 86400000));
};

const curRank = c => (c === "SSP" ? 0 : c === "$" ? 1 : 2);

export function topDebtors(entries, perCurrency = 4, now) {
  const byCur = {};
  for (const e of entries) {
    if (e.owed > OWED_EPS) (byCur[e.cur] ||= []).push(e);
  }
  return Object.keys(byCur)
    .sort((a, b) => curRank(a) - curRank(b) || a.localeCompare(b))
    .map(cur => ({
      cur,
      rows: byCur[cur]
        .sort((a, b) => b.owed - a.owed)
        .slice(0, perCurrency)
        .map(e => ({ kind: e.kind, id: e.id, name: e.name, owed: e.owed, days: daysSince(e.date, now), page: e.page })),
    }));
}
