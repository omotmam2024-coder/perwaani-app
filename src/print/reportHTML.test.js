import { describe, it, expect } from "vitest";
import { buildReportHTML, REPORT_STYLES } from "./reportHTML";

const base = { title: "Cargo report — Daily", periodLabel: "Monday 22 December 2026" };
const opts = { printedBy: "Amina", printedAt: "22 Dec 2026, 09:00" };
const cols = [{ key: "date", label: "Date" }, { key: "parties", label: "Sender" }, { key: "billed", label: "Billed", align: "right" }];

describe("buildReportHTML", () => {
  it("renders the letterhead", () => {
    const html = buildReportHTML({ ...base, sections: [] }, opts);
    expect(html).toContain('class="rp-logo"');
    expect(html).toContain("GENERAL TRADING &amp; INVESTMENT CO. LTD");
    expect(html).toContain("Cargo report — Daily");
    expect(html).toContain("Monday 22 December 2026");
    expect(html).toContain("Printed by Amina");
  });
  it("escapes hostile text", () => {
    const rep = { ...base, sections: [{ kind: "records", title: "R", columns: cols, rows: [{ date: "2026-12-22", parties: "<script>x</script>", billed: { SSP: 5 } }], totals: { label: "Total", cells: { billed: { SSP: 5 } } } }] };
    const html = buildReportHTML(rep, opts);
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>x");
  });
  it("keeps currencies apart", () => {
    const rep = { ...base, sections: [{ kind: "records", title: "R", columns: cols, rows: [{ date: "d", parties: "p", billed: { ETB: 50, SSP: 1000 } }], totals: { label: "Total", cells: { billed: { ETB: 50, SSP: 1000 } } } }] };
    const html = buildReportHTML(rep, opts);
    expect(html).toContain("SSP 1,000<br>ETB 50");
    expect(html).not.toContain("1,050");
  });
  it("shows the empty message and no bad values", () => {
    const rep = { ...base, sections: [
      { kind: "records", title: "R", columns: cols, rows: [], totals: { label: "Total", cells: { billed: {} } } },
      { kind: "breakdown", title: "B", columns: cols, rows: [{ date: "x", parties: "0", billed: {} }], totals: { label: "Total", cells: {} } },
      { kind: "figures", title: "F", items: [{ label: "Billed", value: {}, change: null }, { label: "Up", value: { SSP: 1 }, change: 12 }, { label: "Down", value: "3", change: -5 }] },
      { kind: "list", title: "L", columns: cols, rows: [] },
    ] };
    const html = buildReportHTML(rep, opts);
    expect(html).toContain("No records in this period.");
    for (const bad of ["NaN", "undefined", "Infinity"]) expect(html).not.toContain(bad);
    expect(html).toContain("▲ 12%");
    expect(html).toContain("▼ 5%");
  });
  it("renders signatures", () => {
    const html = buildReportHTML({ ...base, sections: [{ kind: "signatures", labels: ["Prepared by", "Checked by"] }] }, opts);
    expect(html).toContain("Prepared by");
    expect(html).toContain("Checked by");
    expect(html).toContain("Name / Date");
  });
  it("puts the escaped title in the page footer style", () => {
    const html = buildReportHTML({ ...base, title: 'A"B<\\', sections: [] }, opts);
    expect(html.startsWith("<style>")).toBe(true);
    expect(html).toContain('content: "Perwaani · A\\"B \\\\"');
  });
  it("exports static styles", () => {
    expect(REPORT_STYLES).toContain("@bottom-right");
    expect(REPORT_STYLES).toContain("margin:14mm 12mm 16mm");
  });
});
