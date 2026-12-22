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
    expect(REPORT_TYPES).toHaveLength(4);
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
