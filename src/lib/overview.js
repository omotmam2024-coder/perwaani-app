// Dashboard overview figures: pure functions, no screen code.
// Cargo becomes $ only through flightProfit (each flight's own rate); SSP and $ are never added.
// Dates are ISO "YYYY-MM-DD" strings built from local getFullYear/getMonth/getDate.
import { flightLoad, flightProfit, unflown } from "./flights";
import { topDebtors } from "./dashboard";
import { money } from "./format";

export const RANGES = [
  { id: "1m", label: "1M" },
  { id: "3m", label: "3M" },
  { id: "6m", label: "6M" },
  { id: "1y", label: "1Y" },
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = n => String(n).padStart(2, "0");
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const cents = x => Math.round(x * 100) / 100;
const validDate = d => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null);
const MONTHS_BACK = { "1m": 0, "3m": 2, "6m": 5, "1y": 11 };

export function overviewRange(id, now) {
  const back = MONTHS_BACK[id] ?? 0;
  const end = iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const start = iso(new Date(now.getFullYear(), now.getMonth() - back, 1));
  if (id === "1m" || !(id in MONTHS_BACK)) {
    // same day-of-month last month, clamped to a shorter month
    const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const daysIn = new Date(prevMonth.getFullYear(), prevMonth.getMonth() + 1, 0).getDate();
    const prevEnd = iso(new Date(prevMonth.getFullYear(), prevMonth.getMonth(), Math.min(now.getDate(), daysIn) + 1));
    return { start, end, prevStart: iso(prevMonth), prevEnd };
  }
  return { start, end, prevStart: iso(new Date(now.getFullYear(), now.getMonth() - 2 * (back + 1) + 1, 1)), prevEnd: start };
}

const billed = (items, key) => (items || []).reduce((s, x) => s + (Number(x[key]) || 0), 0);

export function flightRows(flights = [], data = {}) {
  return flights.map(f => {
    const load = flightLoad(f, data);
    const p = flightProfit(f, load);
    const rated = p.rate != null;
    return {
      id: f.id,
      date: validDate(f.flightDate),
      rated,
      incomeUsd: p.incomeUsd == null ? null : cents(p.incomeUsd),
      costsUsd: cents(p.costsUsd),
      profitUsd: p.profitUsd == null ? null : cents(p.profitUsd),
      cargoUsd: p.cargoUsd == null ? null : cents(p.cargoUsd),
      ticketsUsd: cents(billed(load.tickets, "fees")),
      bookingsUsd: cents(billed(load.bookings, "total")),
    };
  });
}

const inRange = (date, start, end) => !!date && date >= start && date < end;

export function profitSummary(rows = [], range) {
  const inside = rows.filter(r => inRange(r.date, range.start, range.end));
  const ratedRows = inside.filter(r => r.rated);
  const sum = (list, k) => cents(list.reduce((s, r) => s + (r[k] || 0), 0));
  const count = inside.length, rated = ratedRows.length;
  const none = count > 0 && rated === 0;
  return {
    count, rated, unrated: count - rated,
    incomeUsd: none ? null : sum(ratedRows, "incomeUsd"),
    costsUsd: sum(inside, "costsUsd"),
    profitUsd: none ? null : sum(ratedRows, "profitUsd"),
    split: { cargo: sum(ratedRows, "cargoUsd"), tickets: sum(ratedRows, "ticketsUsd"), bookings: sum(ratedRows, "bookingsUsd") },
  };
}

export function profitSeries(rows = [], id, now) {
  const tomorrow = iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const ratedRows = rows.filter(r => r.rated && r.date);
  if (id === "1m") {
    const out = [];
    let running = 0;
    for (let d = 1; d <= now.getDate(); d++) {
      const day = iso(new Date(now.getFullYear(), now.getMonth(), d));
      for (const r of ratedRows) if (r.date === day) running += r.profitUsd || 0;
      out.push({ label: `${d} ${MONTHS[now.getMonth()]}`, value: cents(running) });
    }
    return out;
  }
  const n = (MONTHS_BACK[id] ?? 0) + 1;
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    const value = ratedRows.filter(r => r.date < tomorrow && r.date.slice(0, 7) === key).reduce((s, r) => s + (r.profitUsd || 0), 0);
    out.push({ label: MONTHS[d.getMonth()], value: cents(value) });
  }
  return out;
}

export function attentionItems({ rows = [], data = {}, entries = [], transfersSummary, transfersMissing }, now) {
  const items = [];
  const n = rows.filter(r => !r.rated).length;
  if (n > 0) {
    items.push({
      id: "rate", title: `${n} flight${n === 1 ? "" : "s"} need${n === 1 ? "s" : ""} a rate`,
      detail: "Profit can't be worked out until the SSP rate is entered.", page: "flights",
    });
  }
  const top = topDebtors(entries, 1, now)[0];
  if (top && top.rows[0]) {
    const r = top.rows[0];
    items.push({ id: "debt", title: `${money(top.cur, r.owed)} owed by ${r.name}`, detail: "Largest unpaid balance", page: r.page });
  }
  const fly = unflown(data).cargo.length;
  if (fly > 0) items.push({ id: "fly", title: `${fly} cargo waiting to fly`, detail: "Not on any flight yet", page: "flights" });
  if (!transfersMissing) {
    const c = Object.values(transfersSummary?.waiting || {}).reduce((s, w) => s + (w.count || 0), 0);
    if (c > 0) items.push({ id: "payout", title: `${c} transfer${c === 1 ? "" : "s"} waiting for payout`, detail: "Ready to pay out", page: "transfers" });
  }
  if (!items.length) return [{ id: "clear", title: "All clear", detail: "Nothing needs your attention right now.", page: null }];
  return items.slice(0, 4);
}
