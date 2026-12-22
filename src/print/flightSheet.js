// The flight sheet: one flight's summary, load and costs on letterhead.
import { calcBal, calcPaid } from "../lib/format";
import { flightLoad, flightProfit } from "../lib/flights";
import { rateText, round2, usdAmt, usdCell } from "../lib/reports";
import { printInNewWindow } from "./print";
import { REPORT_STYLES, buildReportHTML, printedAtOf } from "./reportHTML";

const num = v => (v === "" || v == null || isNaN(Number(v)) ? 0 : Number(v));
const text = v => (v == null ? "" : String(v));
const cell = (cur, n) => ({ [cur]: n });
const L = (key, label) => ({ key, label });
const R = (key, label) => ({ key, label, align: "right" });
const isoDate = d => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : "");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const niceDate = d => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d); return m ? `${Number(m[3])} ${MON[Number(m[2]) - 1]} ${m[1]}` : ""; };
const arrow = (a, b) => `${text(a)} → ${text(b)}`;
const rnd = (cur, n) => (cur === "$" ? round2(n) : n);
const money = (cur, amount, amountPaid) => ({
  billed: cell(cur, rnd(cur, num(amount))), paid: cell(cur, rnd(cur, num(calcPaid(amount, amountPaid)))), owed: cell(cur, rnd(cur, Math.max(0, num(calcBal(amount, amountPaid))))),
});
function totalOf(rows, cur) {
  const sum = k => rows.reduce((t, r) => t + r[k][cur], 0);
  return { label: "Total", cells: { billed: cell(cur, rnd(cur, sum("billed"))), paid: cell(cur, rnd(cur, sum("paid"))), owed: cell(cur, rnd(cur, sum("owed"))) } };
}

export function buildFlightReport(flight, data = {}) {
  const load = flightLoad(flight, data), p = flightProfit(flight, load);
  const date = isoDate(flight.flightDate);
  const periodLabel = [niceDate(date), text(flight.route)].filter(Boolean).join(" · ");

  const cargoRows = load.cargo.map(x => ({
    date: isoDate(x.receivingDate), parties: arrow(x.senderName, x.receiverName), item: text(x.description), ...money("SSP", x.amount, x.amountPaid),
  }));
  const paxRows = [
    ...load.tickets.map(x => ({ date: isoDate(x.date), type: "Ticket", ref: x.ticketNo != null && x.ticketNo !== "" ? `#${x.ticketNo}` : "", passenger: text(x.passengerName), route: arrow(x.from, x.to), ...money("$", x.fees, x.amountPaid) })),
    ...load.bookings.map(x => ({ date: isoDate(x.bookingDate), type: "Booking", ref: text(x.bookingId), passenger: text(x.passengerName), route: arrow(x.from, x.to), ...money("$", x.total, x.amountPaid) })),
  ];
  const noteText = text(flight.otherCostsNote).trim();

  return {
    type: "flight", period: "flight", title: "Flight sheet", periodLabel, notes: [],
    sections: [
      { kind: "figures", title: "Summary", items: [
        { label: "Plane / operator", value: text(flight.operator) || "—", change: null },
        { label: "Income $", value: usdCell(p.incomeUsd), change: null },
        { label: "Costs $", value: usdAmt(p.costsUsd), change: null },
        { label: "Profit $", value: usdCell(p.profitUsd), change: null },
        { label: "Rate", value: rateText(p.rate), change: null },
      ] },
      { kind: "records", title: "Cargo", columns: [L("date", "Date"), L("parties", "Sender → Receiver"), L("item", "Item"), R("billed", "Billed SSP"), R("paid", "Paid"), R("owed", "Owed")], rows: cargoRows, empty: "No cargo on this flight.", totals: totalOf(cargoRows, "SSP") },
      { kind: "records", title: "Passengers", columns: [L("date", "Date"), L("type", "Type"), L("ref", "Ref"), L("passenger", "Passenger"), L("route", "Route"), R("billed", "Billed $"), R("paid", "Paid"), R("owed", "Owed")], rows: paxRows, empty: "No passengers on this flight.", totals: totalOf(paxRows, "$") },
      { kind: "figures", title: "Costs", items: [
        { label: "Plane hire $", value: usdAmt(num(flight.hireUsd)), change: null },
        { label: `Other costs $${noteText ? ` (${noteText})` : ""}`, value: usdAmt(num(flight.otherCostsUsd)), change: null },
      ] },
      { kind: "signatures", labels: ["Prepared by", "Checked by"] },
    ],
  };
}

export function printFlightSheet(flight, data, userName) {
  const html = buildReportHTML(buildFlightReport(flight, data), { printedBy: userName || "—", printedAt: printedAtOf(new Date()) });
  printInNewWindow(html, REPORT_STYLES);
}
