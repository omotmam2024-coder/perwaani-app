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
  it("renders a breakdown with counts as a table", () => {
    const rep = { ...base, sections: [{ kind: "breakdown", title: "B", columns: cols, rows: [{ date: "Mon", count: "2", parties: "2", billed: { SSP: 5 } }], totals: { label: "Total", cells: {} } }] };
    const html = buildReportHTML(rep, opts);
    expect(html).toContain("<table");
    expect(html).not.toContain("No records in this period.");
  });
  it("orders currencies SSP, $, then alphabetically", () => {
    const rep = { ...base, sections: [{ kind: "records", title: "R", columns: cols, rows: [{ date: "d", parties: "p", billed: { KES: 1, ETB: 2, $: 3, SSP: 4 } }] }] };
    const html = buildReportHTML(rep, opts);
    expect(html).toContain("SSP 4<br>$ 3<br>ETB 2<br>KES 1");
  });
  it("escapes labels, figure labels, printedBy, period and title", () => {
    const rep = { title: "<b>T</b>", periodLabel: "<i>P</i>", sections: [
      { kind: "records", title: "R", columns: [{ key: "a", label: "<u>L</u>" }], rows: [{ a: "x" }] },
      { kind: "figures", title: "F", items: [{ label: "<s>F</s>", value: "1", change: 1 }] },
    ] };
    const html = buildReportHTML(rep, { printedBy: "<em>Me</em>", printedAt: "now" });
    for (const tag of ["<b>T", "<i>P", "<u>L", "<s>F", "<em>Me"]) expect(html).not.toContain(tag);
    expect(html).toContain("&lt;em&gt;Me");
  });
  it("renders a missing cell cleanly", () => {
    const rep = { ...base, sections: [{ kind: "records", title: "R", columns: cols, rows: [{ date: "d" }] }] };
    const html = buildReportHTML(rep, opts);
    for (const bad of ["NaN", "undefined", "null"]) expect(html).not.toContain(bad);
  });
  it("never prints NaN or Infinity from money or change", () => {
    const rep = { ...base, sections: [
      { kind: "records", title: "R", columns: cols, rows: [{ date: "d", parties: "p", billed: { SSP: NaN, $: Infinity } }] },
      { kind: "figures", title: "F", items: [{ label: "A", value: { SSP: undefined }, change: NaN }, { label: "B", value: "1", change: Infinity }] },
    ] };
    const html = buildReportHTML(rep, opts);
    for (const bad of ["NaN", "undefined", "Infinity"]) expect(html).not.toContain(bad);
  });
  it("formats dates and handles change 0 and null", () => {
    const rep = { ...base, sections: [
      { kind: "records", title: "R", columns: cols, rows: [{ date: "2026-12-22", parties: "p", billed: {} }] },
      { kind: "figures", title: "F", items: [{ label: "A", value: "1", change: 0.2 }, { label: "B", value: "1", change: null }] },
    ] };
    const html = buildReportHTML(rep, opts);
    expect(html).toContain("22 Dec 2026");
    expect(html).toContain(">0%<");
    expect(html).not.toContain("vs last month");
  });
  it("declares empty top margin boxes", () => {
    expect(REPORT_STYLES).toContain('@top-left{content:""}');
    expect(REPORT_STYLES).toContain('@top-center{content:""}');
    expect(REPORT_STYLES).toContain('@top-right{content:""}');
    expect(REPORT_STYLES).toContain("tfoot{display:table-row-group}");
  });
  it("puts the print padding override after the screen rule", () => {
    const screen = REPORT_STYLES.indexOf(".rp-page{max-width");
    const print = REPORT_STYLES.lastIndexOf(".rp-page{padding:0}");
    expect(screen).toBeGreaterThan(-1);
    expect(print).toBeGreaterThan(screen);
  });
  it("only reformats dates in date columns", () => {
    const rep = { ...base, sections: [{ kind: "records", title: "R", columns: [{ key: "date", label: "D" }, { key: "ref", label: "R" }], rows: [{ date: "2026-12-22", ref: "2026-12-23" }] }] };
    const html = buildReportHTML(rep, opts);
    expect(html).toContain("22 Dec 2026");
    expect(html).toContain("2026-12-23");
  });
  it("keeps phone numbers unbroken", () => {
    expect(buildReportHTML({ ...base, sections: [] }, opts)).toContain('<span class="rp-nw">+211');
  });
});

describe("notes", () => {
  it("renders escaped notes under the letterhead and the records note", () => {
    const rep = { ...base, notes: ["<b>1</b> record"], sections: [{ kind: "records", title: "R", columns: cols, rows: [{ date: "d", parties: "p", billed: "—" }], note: "Cancelled <i>x</i>" }] };
    const html = buildReportHTML(rep, {});
    expect(html).toContain('<p class="rp-note">&lt;b&gt;1&lt;/b&gt; record</p>');
    expect(html).toContain("Cancelled &lt;i&gt;x&lt;/i&gt;");
    expect(buildReportHTML({ ...base, sections: [] }, {})).not.toContain("rp-note");
  });
});
