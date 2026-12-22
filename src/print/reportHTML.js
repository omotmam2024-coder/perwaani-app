// Renders a report model (see src/lib/reports.js) to printable HTML.
// Every value goes through esc(): the print window shares this site's origin.
import { esc, printLogoUrl, COMPANY_ADDRESS, SENDING_FORM_PHONES } from "./print";
import { fmt } from "../lib/format";

const curRank = c => (c === "SSP" ? 0 : c === "$" ? 1 : 2);
const curSort = (a, b) => curRank(a) - curRank(b) || a.localeCompare(b);

function moneyHTML(map) {
  const parts = Object.keys(map || {}).sort(curSort).map(c => {
    const n = Number(map[c]);
    const v = Number.isFinite(n) ? n : 0;
    // "$" amounts: whole numbers bare, otherwise exactly 2 decimals
    const shown = c === "$" ? v.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }) : fmt(v);
    return `${esc(c)} ${shown}`;
  });
  return parts.length ? parts.join("<br>") : `<span class="rp-zero">0</span>`;
}
const isMap = v => v && typeof v === "object";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
function textHTML(v) {
  const m = typeof v === "string" && ISO.exec(v);
  if (m && MON[Number(m[2]) - 1]) return `${Number(m[3])} ${MON[Number(m[2]) - 1]} ${m[1]}`;
  return esc(v ?? "");
}
const cellHTML = (v, key) => (isMap(v) ? moneyHTML(v) : key === "date" ? textHTML(v) : esc(v ?? ""));
const NOWRAP_KEYS = new Set(["date", "period"]);

function changeHTML(c) {
  if (typeof c !== "number" || !Number.isFinite(c)) return "";
  const r = Math.round(Math.abs(c));
  if (r === 0) return `<span class="rp-muted">0%</span>`;
  return c > 0 ? `<span class="rp-up">▲ ${r}%</span>` : `<span class="rp-down">▼ ${r}%</span>`;
}

const EMPTY = `<p class="rp-empty">No records in this period.</p>`;
const alignOf = (col, v) => {
  const c = [];
  if (col.align === "right" || isMap(v)) c.push("rp-r");
  if (isMap(v)) c.push("rp-money");
  if (NOWRAP_KEYS.has(col.key)) c.push("rp-nw");
  return c.length ? ` class="${c.join(" ")}"` : "";
};

function tableHTML(columns, rows, totals) {
  const head = columns.map(c => `<th${c.align === "right" ? ` class="rp-r"` : ""}>${esc(c.label)}</th>`).join("");
  const body = rows.map(r => `<tr>${columns.map(c => `<td${alignOf(c, r[c.key])}>${cellHTML(r[c.key], c.key)}</td>`).join("")}</tr>`).join("");
  let foot = "";
  if (totals) {
    foot = `<tfoot><tr class="rp-total">${columns.map((c, i) => {
      const v = totals.cells?.[c.key];
      return `<td${alignOf(c, v)}>${i === 0 ? esc(totals.label || "Total") : v == null ? "" : cellHTML(v, c.key)}</td>`;
    }).join("")}</tr></tfoot>`;
  }
  return `<table class="rp-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot}</table>`;
}

function sectionHTML(sec) {
  if (sec.kind === "signatures") {
    return `<div class="rp-sigs">${(sec.labels || []).map(l => `<div class="rp-sig"><div class="rp-sig-label">${esc(l)}</div><div class="rp-sig-line"></div><div class="rp-sig-sub">Name / Date</div></div>`).join("")}</div>`;
  }
  const h = `<h2 class="rp-h2">${esc(sec.title)}</h2>`;
  if (sec.kind === "figures") {
    return `<section class="rp-section">${h}<div class="rp-figs">${(sec.items || []).map(i => `<div class="rp-fig"><div class="rp-fig-label">${esc(i.label)}</div><div class="rp-fig-val">${cellHTML(i.value)}</div><div class="rp-fig-chg">${changeHTML(i.change)}</div></div>`).join("")}</div></section>`;
  }
  const rows = sec.rows || [];
  if (sec.kind === "records") {
    const note = rows.length && sec.note ? `<p class="rp-note">${esc(sec.note)}</p>` : "";
    return `<section class="rp-section">${h}${rows.length ? tableHTML(sec.columns, rows, sec.totals) : sec.empty ? `<p class="rp-empty">${esc(sec.empty)}</p>` : EMPTY}${note}</section>`;
  }
  if (sec.kind === "breakdown") {
    const any = rows.some(r => Number(r.count) > 0);
    return `<section class="rp-section">${h}${any ? tableHTML(sec.columns, rows, sec.totals) : EMPTY}</section>`;
  }
  // list
  return `<section class="rp-section">${h}${rows.length ? tableHTML(sec.columns, rows) : `<p class="rp-empty">None in this period.</p>`}</section>`;
}

// Escapes text for a CSS string that sits inside a <style> element.
const cssStr = t => String(t ?? "").replace(/[\r\n\f<]/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"');

export function buildReportHTML(report, { printedBy = "", printedAt = "" } = {}) {
  const title = report.title;
  const phones = SENDING_FORM_PHONES.map(x => `<span class="rp-nw">${esc(x)}</span>`).join(" · ");
  return `<style>@page { @bottom-left { content: "Perwaani · ${cssStr(title)}" } }</style>`
    + `<div class="rp-page"><header class="rp-head"><div class="rp-brand"><img class="rp-logo" src="${esc(printLogoUrl())}" alt="Perwaani"><div><div class="rp-company">PER WAANI GENERAL TRADING &amp; INVESTMENT CO. LTD</div><div class="rp-addr">${esc(COMPANY_ADDRESS)}<br>${phones}</div></div></div>`
    + `<div class="rp-meta"><div class="rp-title">${esc(title)}</div><div class="rp-period">${esc(report.periodLabel)}</div><div class="rp-printed">Printed by ${esc(printedBy)} · ${esc(printedAt)}</div></div></header>`
    + (report.notes || []).map(n => `<p class="rp-note">${esc(n)}</p>`).join("")
    + (report.sections || []).map(sectionHTML).join("")
    + `<footer class="rp-foot">Perwaani General Trading &amp; Investment Co. Ltd · ${esc(title)} · Printed ${esc(printedAt)}</footer></div>`;
}

export const REPORT_STYLES = `@page{size:A4;margin:14mm 12mm 16mm;@bottom-right{content:"Page " counter(page) " of " counter(pages);font:9px Arial,sans-serif;color:#6b7493}@bottom-left{font:9px Arial,sans-serif;color:#6b7493}@top-left{content:""}@top-center{content:""}@top-right{content:""}}
.rp-page{max-width:820px;margin:0 auto;padding:10mm;font-size:12px;color:#16204a}
.rp-head{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;padding-bottom:16px;border-bottom:3px solid #2b3990}
.rp-brand{display:flex;align-items:center;gap:12px;flex:1;min-width:0}.rp-logo{width:54px;height:62px;object-fit:contain}
.rp-company{font-stretch:125%;font-size:15px;font-weight:800;color:#2b3990;letter-spacing:.03em;line-height:1.3}
.rp-addr{font-size:11px;line-height:1.6;color:#4a5478;margin-top:4px}
.rp-meta{text-align:right;flex:none}.rp-title{font-stretch:125%;font-size:15px;white-space:nowrap;font-weight:800;color:#16204a}
.rp-period{font-size:13px;font-weight:600;margin-top:4px;color:#2b3990}.rp-printed{font-size:10px;color:#6b7493;margin-top:6px}
.rp-section{margin-top:20px}
.rp-h2{font-size:13px;font-weight:700;color:#2b3990;text-transform:uppercase;letter-spacing:.06em;padding-bottom:4px;border-bottom:1px solid #d8dde8}
.rp-table{width:100%;border-collapse:collapse;margin-top:8px}
.rp-table th{background:#f3f5f9;color:#4a5478;padding:7px 8px;font-size:10px;font-weight:700;text-align:left;border-bottom:1px solid #d8dde8;white-space:nowrap}
.rp-table td{padding:7px 8px;font-size:11px;border-bottom:1px solid #e8ebf2;vertical-align:top;font-variant-numeric:tabular-nums}
.rp-table tbody tr:nth-child(even){background:#f8f9fc}
.rp-r{text-align:right!important;white-space:nowrap}.rp-nw,.rp-money{white-space:nowrap}
.rp-total td{font-weight:800;border-top:2px solid #16204a;border-bottom:none;color:#16204a}
.rp-zero,.rp-muted{color:#6b7493}.rp-up{color:#16204a;font-weight:700}.rp-down{color:#c1352b;font-weight:700}
.rp-note{margin-top:6px;font-size:10px;color:#6b7493}
.rp-empty{margin-top:10px;padding:14px;text-align:center;color:#6b7493;border:1px dashed #d8dde8}
.rp-figs{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:10px}
.rp-fig{border:1px solid #d8dde8;border-top:3px solid #2b3990;padding:10px 12px}
.rp-fig-label{font-size:10px;color:#6b7493;text-transform:uppercase;letter-spacing:.05em}
.rp-fig-val{white-space:nowrap;font-stretch:125%;font-size:14px;font-weight:800;margin-top:4px;font-variant-numeric:tabular-nums}
.rp-fig-chg{font-size:10px;margin-top:4px}
.rp-sigs{display:flex;gap:40px;margin-top:48px}.rp-sig{flex:1;break-inside:avoid}
.rp-sig-label{font-size:11px;font-weight:700;color:#4a5478}.rp-sig-line{border-bottom:1px solid #16204a;height:36px}
.rp-sig-sub{font-size:9px;color:#6b7493;margin-top:3px}
.rp-foot{margin-top:28px;padding-top:10px;border-top:1px solid #e8ebf2;text-align:center;font-size:9px;color:#6b7493}
thead{display:table-header-group}tfoot{display:table-row-group}tr{break-inside:avoid}.rp-section{break-inside:auto}.rp-h2{break-after:avoid}
@media print{body{padding:0}.rp-page{padding:0}}`;

const pad2 = n => String(n).padStart(2, "0");
// "22 Dec 2026, 21:40": the moment a sheet or report is printed
export const printedAtOf = d => `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
