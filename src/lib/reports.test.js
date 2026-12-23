import { describe, it, expect } from "vitest";
import { reportPeriod, buildReport, REPORT_TYPES, REPORT_PERIODS } from "./reports";

const TODAY = "2026-12-22";
const empty = { cargo: [], tickets: [], bookings: [], transfers: [], invoices: [] };
const cargo = (o) => ({ id: o.id, receivingDate: o.date, description: "Rice", senderName: "Ann", receiverName: "Bob", paymentMethod: "Cash", amount: o.amount, amountPaid: o.paid ?? "" });
const tr = (o) => ({ id: o.id, ref: o.ref, date: "2026-12-22", senderName: "S", receiverName: "R", senderOffice: "Juba", receiverOffice: "Gambella", amountSent: o.sent, sentCurrency: o.cur, fee: o.fee, payoutAmount: o.payout, payoutCurrency: o.pcur, amountPaid: "", status: o.status || "Waiting" });
const sec = (r, kind) => r.sections.filter(s => s.kind === kind);

describe("reportPeriod", () => {
  it("weekly runs Monday to Monday with 7 day buckets", () => {
    const p = reportPeriod("weekly", "2026-12-22", TODAY);
    expect(p.start).toBe("2026-12-21");
    expect(p.end).toBe("2026-12-28");
    expect(p.buckets).toHaveLength(7);
    expect(p.buckets[0].label).toBe("Mon 21 Dec");
    expect(p.label).toBe("Week of 21–27 December 2026");
  });
  it("current month compares the same number of days", () => {
    const p = reportPeriod("monthly", "2026-12-10", TODAY);
    expect(p.start).toBe("2026-12-01");
    expect(p.end).toBe("2027-01-01");
    expect(p.buckets[0]).toMatchObject({ start: "2026-12-01", end: "2026-12-07", label: "1–6 Dec" });
    expect(p.prevStart).toBe("2026-11-01");
    expect(p.prevEnd).toBe("2026-11-23");
    expect(p.label).toBe("December 2026");
  });
  it("past month compares the full previous month", () => {
    const p = reportPeriod("monthly", "2026-08-10", TODAY);
    expect(p.prevStart).toBe("2026-07-01");
    expect(p.prevEnd).toBe("2026-08-01");
  });
  it("daily label", () => {
    const p = reportPeriod("daily", "2026-12-22", TODAY);
    expect(p.label).toBe("Tuesday 22 December 2026");
    expect(p.end).toBe("2026-12-23");
    expect(p.buckets).toEqual([]);
  });
  it("exports the lists", () => {
    expect(REPORT_TYPES).toHaveLength(5);
    expect(REPORT_TYPES.map(t => t.label)).toContain("Flights");
    expect(REPORT_PERIODS.map(p => p.id)).toEqual(["daily", "weekly", "monthly"]);
  });
});

describe("daily reports", () => {
  it("cargo: only that day, owed from partial payment", () => {
    const data = { ...empty, cargo: [
      cargo({ id: 1, date: "2026-12-22", amount: 1000, paid: 400 }),
      cargo({ id: 2, date: "2026-12-22", amount: 500 }),
      cargo({ id: 3, date: "2026-12-21", amount: 900 }),
    ] };
    const r = buildReport("cargo", "daily", "2026-12-22", data, TODAY);
    expect(r.title).toBe("Cargo report — Daily");
    const rec = sec(r, "records")[0];
    expect(rec.rows).toHaveLength(2);
    expect(rec.totals.cells.billed).toEqual({ SSP: 1500 });
    expect(rec.totals.cells.paid).toEqual({ SSP: 900 });
    expect(rec.totals.cells.owed).toEqual({ SSP: 600 });
    expect(sec(r, "signatures")).toHaveLength(1);
  });
  it("transfers: keeps currencies apart and skips cancelled fees", () => {
    const data = { ...empty, transfers: [
      tr({ id: 1, ref: "TRF-0001", sent: 3500, cur: "SSP", fee: 100, payout: 100, pcur: "ETB" }),
      tr({ id: 2, ref: "TRF-0002", sent: 200, cur: "ETB", fee: 20, payout: 200, pcur: "ETB" }),
      tr({ id: 3, ref: "TRF-0003", sent: 1000, cur: "SSP", fee: 50, payout: 30, pcur: "ETB", status: "Cancelled" }),
    ] };
    const rec = sec(buildReport("transfers", "daily", "2026-12-22", data, TODAY), "records")[0];
    expect(rec.rows).toHaveLength(3);
    expect(rec.totals.cells.fee).toEqual({ SSP: 100, ETB: 20 });
    expect(rec.totals.cells.sent).toEqual({ SSP: 3500, ETB: 200 });
  });
  it("ticketing mixes tickets and bookings in $", () => {
    const data = { ...empty,
      tickets: [{ id: 1, ticketNo: 7, date: "2026-12-22", passengerName: "P", from: "Juba", to: "Nairobi", fees: 100, amountPaid: "" }],
      bookings: [{ id: 2, bookingId: "BK-1", bookingDate: "2026-12-22", passengerName: "Q", from: "Juba", to: "Addis", total: 200, amountPaid: 50 }] };
    const rec = sec(buildReport("ticketing", "daily", "2026-12-22", data, TODAY), "records")[0];
    expect(rec.rows.map(x => x.type).sort()).toEqual(["Booking", "Ticket"]);
    expect(rec.totals.cells.billed).toEqual({ $: 300 });
    expect(rec.totals.cells.owed).toEqual({ $: 150 });
    expect(rec.rows.find(x => x.type === "Ticket").ref).toBe("#7");
    expect(rec.rows[0].route).toMatch(/→/);
  });
  it("empty period gives empty rows and key-less totals", () => {
    for (const t of ["cargo", "ticketing", "invoices", "transfers"]) {
      const rec = sec(buildReport(t, "daily", "2026-12-22", empty, TODAY), "records")[0];
      expect(rec.rows).toEqual([]);
      for (const c of Object.values(rec.totals.cells)) if (typeof c === "object") expect(Object.keys(c)).toEqual([]);
    }
  });
});

describe("weekly and monthly", () => {
  it("weekly cargo has 7 breakdown rows plus debts list", () => {
    const data = { ...empty, cargo: [cargo({ id: 1, date: "2026-12-22", amount: 1000, paid: 400 })] };
    const r = buildReport("cargo", "weekly", "2026-12-22", data, TODAY);
    const b = sec(r, "breakdown")[0];
    expect(b.rows).toHaveLength(7);
    const row = b.rows[1];
    expect(row.count).toBe("1");
    expect(row.billed).toEqual({ SSP: 1000 });
    expect(sec(r, "list")[0].title).toBe("Largest amounts owed");
    expect(sec(r, "list")[0].rows).toHaveLength(1);
  });
  it("weekly invoices have no debts list", () => {
    const r = buildReport("invoices", "weekly", "2026-12-22", empty, TODAY);
    expect(sec(r, "list")).toHaveLength(0);
    expect(sec(r, "breakdown")).toHaveLength(1);
  });
  it("monthly invoices total by currency from raw rows", () => {
    const inv = [
      { invoice_no: "A1", invoice_date: "2026-12-03", record_type: "cargo", currency: "SSP", subtotal: 90, tax: 10, total: 100 },
      { invoice_no: "A2", invoice_date: "2026-12-04", record_type: "tickets", currency: "$", subtotal: 40, tax: 0, total: 40 },
      { invoice_no: "A3", invoice_date: "2026-12-05", record_type: "cargo", currency: "SSP", subtotal: 50, tax: 0, total: 50 },
      { invoice_no: "A0", invoice_date: "2026-11-05", record_type: "cargo", currency: "SSP", subtotal: 50, tax: 0, total: 50 },
    ];
    const r = buildReport("invoices", "monthly", "2026-12-10", { ...empty, invoices: inv }, TODAY);
    const f = sec(r, "figures")[0];
    expect(f.items[0].value).toEqual({ SSP: 150, $: 40 });
    expect(sec(r, "list")).toHaveLength(0);
  });
  it("monthly cargo: figures change, top customers, still owed", () => {
    const data = { ...empty, cargo: [
      cargo({ id: 1, date: "2026-12-03", amount: 1000, paid: 400 }),
      cargo({ id: 2, date: "2026-11-03", amount: 500 }),
    ] };
    const r = buildReport("cargo", "monthly", "2026-12-10", data, TODAY);
    const f = sec(r, "figures")[0];
    expect(f.items[0].value).toEqual({ SSP: 1000 });
    expect(f.items[0].change).toBe(100);
    const lists = sec(r, "list");
    expect(lists.map(l => l.title)).toEqual(["Top customers", "Still owed"]);
    expect(lists[1].rows).toHaveLength(1);
  });
  it("never prints NaN/undefined", () => {
    const r = buildReport("transfers", "monthly", "2026-12-10", { ...empty, transfers: [tr({ id: 1, ref: "T", sent: "x", cur: "SSP", fee: null, payout: "", pcur: "ETB" })] }, TODAY);
    expect(JSON.stringify(r)).not.toMatch(/NaN|undefined|Infinity/);
  });
});

describe("review fixes", () => {
  it("non-numeric amounts never produce NaN", () => {
    const data = { ...empty, cargo: [cargo({ id: 1, date: "2026-12-22", amount: "abc" })] };
    for (const per of ["daily", "weekly", "monthly"]) {
      const r = buildReport("cargo", per, "2026-12-22", data, TODAY);
      expect(JSON.stringify(r)).not.toMatch(/NaN|undefined|Infinity|:null,"(?!change)/);
      expect(JSON.stringify(r)).not.toMatch(/"(SSP|\$)":null/);
    }
    const rec = sec(buildReport("cargo", "daily", "2026-12-22", data, TODAY), "records")[0];
    expect(rec.totals.cells.owed).toEqual({ SSP: 0 });
  });
  it("monthly has no signatures; daily and weekly do", () => {
    expect(sec(buildReport("cargo", "monthly", "2026-12-10", empty, TODAY), "signatures")).toHaveLength(0);
    expect(sec(buildReport("cargo", "weekly", "2026-12-10", empty, TODAY), "signatures")).toHaveLength(1);
  });
  it("a lone cancelled transfer adds no currency keys", () => {
    const data = { ...empty, transfers: [tr({ id: 1, ref: "T1", sent: 100, cur: "ETB", fee: 5, payout: 100, pcur: "ETB", status: "Cancelled" })] };
    const t = sec(buildReport("transfers", "daily", "2026-12-22", data, TODAY), "records")[0].totals.cells;
    expect(Object.keys(t.sent)).toEqual([]);
    expect(Object.keys(t.fee)).toEqual([]);
    const f = sec(buildReport("transfers", "daily", "2026-12-22", data, TODAY), "figures")[0];
    expect(f.items.map(i => Object.keys(i.value))).toEqual([[], []]);
  });
  it("top customers group by currency, then amount", () => {
    const data = { ...empty,
      tickets: [{ id: 1, ticketNo: 1, date: "2026-12-03", passengerName: "Dollar", fees: 5, amountPaid: "" }],
      bookings: [{ id: 2, bookingId: "B", bookingDate: "2026-12-03", passengerName: "Big", total: 900, amountPaid: "" }] };
    const top = sec(buildReport("ticketing", "monthly", "2026-12-10", data, TODAY), "list")[0];
    expect(top.rows.map(r => r.name)).toEqual(["Big", "Dollar"]);
    const mixed = { ...empty, transfers: [
      tr({ id: 1, ref: "A", sent: 100, cur: "ETB", fee: 0, payout: 1, pcur: "SSP" }),
      tr({ id: 2, ref: "B", sent: 5, cur: "SSP", fee: 0, payout: 1, pcur: "ETB" })] };
    const t = sec(buildReport("transfers", "monthly", "2026-12-10", mixed, TODAY), "list")[0];
    expect(t.rows.map(r => Object.keys(r.billed)[0])).toEqual(["SSP", "ETB"]);
  });
  it("refs sort numerically", () => {
    const mk = (id, no) => ({ id, ticketNo: no, date: "2026-12-22", passengerName: "P", fees: 1, amountPaid: "" });
    const data = { ...empty, tickets: [mk(1, 10), mk(2, 7)] };
    const rec = sec(buildReport("ticketing", "daily", "2026-12-22", data, TODAY), "records")[0];
    expect(rec.rows.map(r => r.ref)).toEqual(["#7", "#10"]);
  });
  it("USD maps to $ and cargo lists show the item as ref", () => {
    const data = { ...empty, transfers: [tr({ id: 1, ref: "T", sent: 10, cur: "USD", fee: 1, payout: 10, pcur: "USD" })],
      cargo: [cargo({ id: 1, date: "2026-12-22", amount: 100, paid: 0 })] };
    const t = sec(buildReport("transfers", "daily", "2026-12-22", data, TODAY), "records")[0];
    expect(t.totals.cells.sent).toEqual({ $: 10 });
    expect(sec(buildReport("transfers", "daily", "2026-12-22", data, TODAY), "figures")[0].items[0].value).toEqual({ $: 10 });
    const l = sec(buildReport("cargo", "weekly", "2026-12-22", data, TODAY), "list")[0];
    expect(l.rows[0].ref).toBe("Rice");
  });
  it("period edge cases", () => {
    expect(reportPeriod("weekly", "2026-12-27", TODAY).start).toBe("2026-12-21");
    const dec = reportPeriod("monthly", "2026-12-10", TODAY);
    expect(dec.buckets.at(-1)).toMatchObject({ start: "2026-12-28", end: "2027-01-01", label: "28–31 Dec" });
    const jan = reportPeriod("monthly", "2027-01-15", "2027-03-01");
    expect(jan.prevStart).toBe("2026-12-01");
    expect(jan.prevEnd).toBe("2027-01-01");
    expect(reportPeriod("weekly", "2026-12-30", TODAY).label).toBe("Week of 28 Dec 2026 – 3 Jan 2027");
  });
  it("monthly transfers breakdown shows paid out per payout currency", () => {
    const data = { ...empty, transfers: [
      { ...tr({ id: 1, ref: "A", sent: 3500, cur: "SSP", fee: 10, payout: 100, pcur: "ETB", status: "Paid out" }), date: "2026-12-03" },
      { ...tr({ id: 2, ref: "B", sent: 10, cur: "USD", fee: 1, payout: 10, pcur: "USD", status: "Paid out" }), date: "2026-12-04" },
      { ...tr({ id: 3, ref: "C", sent: 50, cur: "SSP", fee: 1, payout: 5, pcur: "ETB" }), date: "2026-12-04" }] };
    const b = sec(buildReport("transfers", "monthly", "2026-12-10", data, TODAY), "breakdown")[0];
    expect(b.columns.map(c => c.label)).toEqual(["Period", "Count", "Sent", "Fees", "Waiting", "Paid out"]);
    expect(b.rows[0].paidOut).toEqual({ ETB: 100, $: 10 });
    expect(b.rows[0].waiting).toEqual({ ETB: 5 });
    expect(b.rows[0].count).toBe("3");
  });
});

describe("final review fixes", () => {
  const T = (o) => ({ ...tr(o), date: o.date || "2026-12-22" });
  it("daily transfers split payouts into waiting and paid out; closed excluded", () => {
    const data = { ...empty, transfers: [
      T({ id: 1, ref: "A", sent: 10, cur: "SSP", fee: 1, payout: 100, pcur: "ETB", status: "Paid out" }),
      T({ id: 2, ref: "B", sent: 10, cur: "SSP", fee: 1, payout: 40, pcur: "ETB" }),
      T({ id: 3, ref: "C", sent: 10, cur: "SSP", fee: 1, payout: 7, pcur: "ETB", status: "Cancelled" })] };
    const r = buildReport("transfers", "daily", "2026-12-22", data, TODAY);
    const rec = sec(r, "records")[0], f = sec(r, "figures")[0];
    expect(r.sections.indexOf(f)).toBe(r.sections.indexOf(rec) + 1);
    expect(f.title).toBe("Payouts");
    expect(f.items.map(i => [i.label, i.value])).toEqual([["Waiting to be paid out", { ETB: 40 }], ["Paid out", { ETB: 100 }]]);
    expect(rec.totals.cells.payout).toBeUndefined();
    expect(rec.rows[0].payout).toEqual({ ETB: 100 });
  });
  it("closed rows show dashes and a note only when present", () => {
    const open = { ...empty, transfers: [T({ id: 1, ref: "A", sent: 10, cur: "SSP", fee: 1, payout: 5, pcur: "ETB" })] };
    expect(sec(buildReport("transfers", "daily", "2026-12-22", open, TODAY), "records")[0].note).toBeUndefined();
    const data = { ...empty, transfers: [T({ id: 1, ref: "A", sent: 10, cur: "SSP", fee: 1, payout: 5, pcur: "ETB", status: "Refunded" })] };
    const rec = sec(buildReport("transfers", "daily", "2026-12-22", data, TODAY), "records")[0];
    expect([rec.rows[0].sent, rec.rows[0].fee, rec.rows[0].payout]).toEqual(["—", "—", "—"]);
    expect(rec.note).toBe("Cancelled and refunded transfers are listed but not counted in totals.");
  });
  it("monthly figures title names the months and the day range", () => {
    const cur = buildReport("cargo", "monthly", "2026-12-10", empty, TODAY);
    expect(sec(cur, "figures")[0].title).toBe("December 2026 vs November 2026 (days 1–22)");
    const past = buildReport("cargo", "monthly", "2026-08-10", empty, TODAY);
    expect(sec(past, "figures")[0].title).toBe("August 2026 vs July 2026");
  });
  it("monthly transfers figures include waiting payouts", () => {
    const data = { ...empty, transfers: [T({ id: 1, ref: "A", sent: 10, cur: "SSP", fee: 1, payout: 5, pcur: "ETB" })] };
    const f = sec(buildReport("transfers", "monthly", "2026-12-10", data, TODAY), "figures")[0];
    expect(f.items.map(i => i.label)).toEqual(["Sent", "Fees", "Waiting to be paid out"]);
    expect(f.items[2].value).toEqual({ ETB: 5 });
  });
  it("rankings keep up to 5 per currency in SSP, $, then alphabetical order", () => {
    const list = [];
    for (let i = 0; i < 7; i++) list.push(T({ id: i, ref: `S${i}`, sent: 1000 + i, cur: "SSP", fee: 0, payout: 1, pcur: "ETB" }));
    list.push(T({ id: 20, ref: "E", sent: 5, cur: "ETB", fee: 0, payout: 1, pcur: "ETB" }), T({ id: 21, ref: "D", sent: 6, cur: "USD", fee: 0, payout: 1, pcur: "ETB" }));
    const data = { ...empty, transfers: list.map((x, i) => ({ ...x, senderName: `N${i}`, amountPaid: 0 })) };
    const top = sec(buildReport("transfers", "monthly", "2026-12-10", data, TODAY), "list")[0];
    expect(top.rows.map(r => Object.keys(r.billed)[0])).toEqual(["SSP", "SSP", "SSP", "SSP", "SSP", "$", "ETB"]);
    const wk = sec(buildReport("transfers", "weekly", "2026-12-22", data, TODAY), "list")[0];
    expect(wk.rows.map(r => Object.keys(r.owed)[0])).toEqual(["SSP", "SSP", "SSP", "SSP", "SSP", "$", "ETB"]);
    const all = sec(buildReport("transfers", "monthly", "2026-12-10", data, TODAY), "list")[1];
    expect(all.rows).toHaveLength(9);
    expect(all.rows.map(r => Object.keys(r.owed)[0]).slice(-2)).toEqual(["$", "ETB"]);
    expect(all.rows[0].owed.SSP).toBeGreaterThan(all.rows[1].owed.SSP);
  });
  it("invoices without a currency default to $", () => {
    const data = { ...empty, invoices: [{ invoice_no: "I", invoice_date: "2026-12-22", record_type: "cargo", subtotal: 5, tax: 0, total: 5 }] };
    const rec = sec(buildReport("invoices", "daily", "2026-12-22", data, TODAY), "records")[0];
    expect(rec.totals.cells.total).toEqual({ $: 5 });
  });
  it("undated records add a note; none adds none", () => {
    const data = { ...empty, cargo: [cargo({ id: 1, date: "", amount: 5 }), cargo({ id: 2, date: "bad", amount: 5 }), cargo({ id: 3, date: "2026-12-22", amount: 5 })] };
    expect(buildReport("cargo", "daily", "2026-12-22", data, TODAY).notes).toEqual(["2 records without a date are not included."]);
    expect(buildReport("cargo", "daily", "2026-12-22", { ...empty, cargo: [data.cargo[2]] }, TODAY).notes).toEqual([]);
    expect(buildReport("cargo", "daily", "2026-12-22", { ...data, cargo: [data.cargo[0]] }, TODAY).notes).toEqual(["1 record without a date is not included."]);
  });
});

describe("flights report", () => {
  const fl = (o) => ({ id: o.id, flightDate: "date" in o ? o.date : "2026-12-22", route: "Juba → Pochalla", operator: o.op || "Air One", hireUsd: o.hire ?? 100, otherCostsUsd: 0, otherCostsNote: "", rateSspPerUsd: o.rate === undefined ? 1000 : o.rate });
  const cg = (id, flightId, amount) => ({ id, flightId, receivingDate: "2026-12-20", description: "Box", senderName: "A", receiverName: "B", amount, amountPaid: "" });
  const data = {
    ...empty,
    flights: [fl({ id: "F1" }), fl({ id: "F2", op: "Air Two", rate: null })],
    cargo: [cg("c1", "F1", 300000), cg("c2", "F2", 500000)],
  };
  it("daily: totals only count rated flights, unrated rows say Rate needed, note present", () => {
    const r = buildReport("flights", "daily", "2026-12-22", data, TODAY);
    expect(r.title).toBe("Flights report — Daily");
    const rec = sec(r, "records")[0];
    expect(rec.rows).toHaveLength(2);
    expect(rec.totals.cells.profit).toEqual({ $: 200 });
    expect(rec.totals.cells.income).toEqual({ $: 300 });
    expect(rec.totals.cells.costs).toEqual({ $: 200 });
    const bad = rec.rows.find(x => x.plane.includes("Air Two"));
    expect(bad.income).toBe("Rate needed");
    expect(bad.profit).toBe("Rate needed");
    expect(bad.costs).toEqual({ $: 100 });
    expect(r.notes).toContain("1 flight has no rate: its costs are counted, but its income and profit are not.");
  });
  it("weekly: breakdown row for the day and a flights list", () => {
    const r = buildReport("flights", "weekly", "2026-12-22", data, TODAY);
    const b = sec(r, "breakdown")[0];
    const row = b.rows.find(x => x.period.startsWith("Tue"));
    expect(row.count).toBe("2");
    expect(row.profit).toEqual({ $: 200 });
    expect(sec(r, "list")[0].title).toBe("Flights");
    expect(sec(r, "list")[0].rows).toHaveLength(2);
  });
  it("monthly: compares with the previous window", () => {
    const d = { ...data, flights: [...data.flights, fl({ id: "F0", date: "2026-11-10", hire: 100 })], cargo: [...data.cargo, cg("c0", "F0", 200000)] };
    const r = buildReport("flights", "monthly", "2026-12-01", d, TODAY);
    const fig = sec(r, "figures")[0];
    const profit = fig.items.find(i => i.label === "Profit $");
    expect(profit.value).toEqual({ $: 200 });
    expect(profit.change).toBe(100);
  });
  it("monthly: change is null when a side has no rated flights", () => {
    const r = buildReport("flights", "monthly", "2026-12-01", data, TODAY);
    expect(sec(r, "figures")[0].items.every(i => i.change === null)).toBe(true);
  });
  it("flights outside the period are left out, none missing note when all rated", () => {
    const r = buildReport("flights", "daily", "2026-12-21", data, TODAY);
    expect(sec(r, "records")[0].rows).toHaveLength(0);
    expect(r.notes).toEqual([]);
  });
  it("an all-unrated group shows Rate needed with real costs, never $0", () => {
    const d = { ...data, flights: [data.flights[1]] };
    const day = buildReport("flights", "daily", "2026-12-22", d, TODAY);
    const t = sec(day, "records")[0].totals.cells;
    expect(t.income).toBe("Rate needed");
    expect(t.profit).toBe("Rate needed");
    expect(t.costs).toEqual({ $: 100 });
    const wk = buildReport("flights", "weekly", "2026-12-22", d, TODAY);
    const b = sec(wk, "breakdown")[0];
    const row = b.rows.find(x => x.period.startsWith("Tue"));
    expect([row.income, row.profit, row.costs, row.count]).toEqual(["Rate needed", "Rate needed", { $: 100 }, "1"]);
    expect(b.totals.cells.profit).toBe("Rate needed");
    expect(b.rows.find(x => x.period.startsWith("Mon")).income).toEqual({ $: 0 });
    const mo = buildReport("flights", "monthly", "2026-12-01", d, TODAY);
    const items = sec(mo, "figures")[0].items;
    expect(items.find(i => i.label === "Income $").value).toBe("Rate needed");
    expect(items.find(i => i.label === "Costs $").value).toEqual({ $: 100 });
    expect(day.notes[0]).toBe("1 flight has no rate: its costs are counted, but its income and profit are not.");
    expect(buildReport("flights", "daily", "2026-12-22", { ...d, flights: [d.flights[0], { ...d.flights[0], id: "F3" }] }, TODAY).notes[0]).toMatch(/^2 flights have no rate: their costs/);
  });
  it("a flight with a blank date is left out and noted", () => {
    const d = { ...data, flights: [...data.flights, fl({ id: "F9", date: "" })] };
    const r = buildReport("flights", "daily", "2026-12-22", d, TODAY);
    expect(sec(r, "records")[0].rows).toHaveLength(2);
    expect(r.notes).toContain("1 flight without a date is not included.");
  });
  it("report HTML for an all-unrated day has Rate needed and no $0 income/profit", async () => {
    const { buildReportHTML } = await import("../print/reportHTML");
    const r = buildReport("flights", "daily", "2026-12-22", { ...data, flights: [data.flights[1]] }, TODAY);
    const html = buildReportHTML(r);
    expect(html).toContain("Rate needed");
    expect(html).not.toContain("$ 0");
    expect(html).not.toContain("$0");
  });
  it("rounds $ to cents", async () => {
    const { buildReportHTML } = await import("../print/reportHTML");
    const d = { ...empty, flights: [fl({ id: "F1", rate: 3000 })], cargo: [cg("c1", "F1", 8885000)] };
    const html = buildReportHTML(buildReport("flights", "daily", "2026-12-22", d, TODAY));
    expect(html).toContain("$ 2,961.67");
    expect(html).not.toContain("2,961.667");
  });
});

describe("cancelled bookings", () => {
  const bk = (o) => ({ id: o.id, bookingId: o.id, bookingDate: TODAY, passengerName: "P" + o.id, from: "Juba", to: "Pochalla", total: 300, amountPaid: 100, status: o.status, flightId: "F1" });
  const data = { ...empty, bookings: [bk({ id: "1", status: "Booked" }), bk({ id: "2", status: "Cancelled" })], flights: [{ id: "F1", flightDate: TODAY, hireUsd: 50, rateSspPerUsd: 1000 }] };
  it("are listed without money", () => {
    const s = sec(buildReport("ticketing", "daily", TODAY, data, TODAY), "records")[0];
    expect(s.rows).toHaveLength(2);
    expect(s.rows[1]).toMatchObject({ passenger: "P2 (cancelled)", billed: "—", owed: "—" });
    expect(s.totals.cells).toEqual({ billed: { $: 300 }, paid: { $: 100 }, owed: { $: 200 } });
    expect(s.note).toMatch(/Cancelled bookings/);
  });
  it("don't count towards a flight", () => {
    const s = sec(buildReport("flights", "daily", TODAY, data, TODAY), "records")[0];
    expect(s.rows[0].load).toContain("1 passenger");
    expect(s.rows[0].profit).toEqual({ $: 250 });
  });
});
