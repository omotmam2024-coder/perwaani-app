import { vi } from "vitest";
vi.mock("./print", async importOriginal => ({ ...(await importOriginal()), printInNewWindow: vi.fn() }));
import { printInNewWindow } from "./print";
import { buildReportHTML, REPORT_STYLES } from "./reportHTML";
import { buildFlightReport, printFlightSheet } from "./flightSheet";

const flight = { id: "F1", flightDate: "2026-12-20", route: "Juba → Pochalla", operator: "5Y-<ABC>", hireUsd: 100, otherCostsUsd: 50, otherCostsNote: "fuel", rateSspPerUsd: 1000 };
const data = {
  cargo: [{ id: "c1", flightId: "F1", receivingDate: "2026-12-19", senderName: "Ann", receiverName: "Bob", description: "Rice", amount: 300000, amountPaid: "" }],
  tickets: [{ id: "t1", flightId: "F1", date: "2026-12-19", ticketNo: 7, passengerName: "Cy", from: "Juba", to: "Pochalla", fees: 0, amountPaid: "" }],
  bookings: [{ id: "b1", flightId: "F1", bookingDate: "2026-12-19", bookingId: "BK1", passengerName: "Di", from: "Juba", to: "Pochalla", total: 0, amountPaid: "" }],
};
const sec = (r, k, t) => r.sections.find(s => s.kind === k && (!t || s.title === t));

test("sheet has the summary, load and costs", () => {
  const big = { ...data, tickets: [{ ...data.tickets[0], fees: 0 }], bookings: [{ ...data.bookings[0], total: 0 }] };
  const r = buildFlightReport(flight, big);
  expect(r.title).toBe("Flight sheet");
  expect(r.periodLabel).toBe("20 Dec 2026 · Juba → Pochalla");
  const sum = sec(r, "figures", "Summary").items;
  expect(sum[0]).toMatchObject({ label: "Plane / operator", value: "5Y-<ABC>" });
  expect(sum.find(i => i.label === "Profit $").value).toEqual({ $: 150 });
  expect(sum.find(i => i.label === "Rate").value).toBe("1 $ = 1,000 SSP");
  expect(sec(r, "records", "Cargo").rows).toHaveLength(1);
  expect(sec(r, "records", "Passengers").rows).toHaveLength(2);
  expect(sec(r, "figures", "Costs").items.some(i => i.label.includes("fuel"))).toBe(true);
  expect(r.sections.at(-1).kind).toBe("signatures");
});

test("sheet HTML escapes the operator and has no NaN", () => {
  const html = buildReportHTML(buildFlightReport(flight, data), { printedBy: "A", printedAt: "x" });
  expect(html).toContain("Flight sheet");
  expect(html).toContain("5Y-&lt;ABC&gt;");
  expect(html).not.toContain("5Y-<ABC>");
  expect(html).not.toMatch(/NaN|undefined|Infinity/);
});

test("no rate shows Rate needed and Not set", () => {
  const r = buildFlightReport({ ...flight, rateSspPerUsd: 0 }, data);
  const sum = sec(r, "figures", "Summary").items;
  expect(sum.find(i => i.label === "Income $").value).toBe("Rate needed");
  expect(sum.find(i => i.label === "Profit $").value).toBe("Rate needed");
  expect(sum.find(i => i.label === "Rate").value).toBe("Not set");
  expect(buildReportHTML(r)).not.toMatch(/NaN|undefined|Infinity/);
});

test("printFlightSheet sends the sheet to the print window", () => {
  printInNewWindow.mockReset();
  printFlightSheet(flight, data, "Amira");
  expect(printInNewWindow).toHaveBeenCalledTimes(1);
  expect(printInNewWindow.mock.calls[0][0]).toContain("Printed by Amira");
  expect(printInNewWindow.mock.calls[0][1]).toBe(REPORT_STYLES);
});

test("passenger money and refs, with non-zero amounts", () => {
  const d = { ...data,
    tickets: [{ ...data.tickets[0], fees: 250.5, amountPaid: 100 }],
    bookings: [{ ...data.bookings[0], total: 400 }] };
  const rows = sec(buildFlightReport(flight, d), "records", "Passengers");
  expect(rows.rows[0]).toMatchObject({ type: "Ticket", ref: "#7", billed: { $: 250.5 }, paid: { $: 100 }, owed: { $: 150.5 } });
  expect(rows.rows[1]).toMatchObject({ type: "Booking", ref: "BK1", billed: { $: 400 }, paid: { $: 400 }, owed: { $: 0 } });
  expect(rows.totals.cells.billed).toEqual({ $: 650.5 });
});

test("empty load shows its own text", () => {
  const html = buildReportHTML(buildFlightReport(flight, {}));
  expect(html).toContain("No cargo on this flight.");
  expect(html).toContain("No passengers on this flight.");
});
