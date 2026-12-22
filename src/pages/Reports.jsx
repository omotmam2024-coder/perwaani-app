import { useEffect, useState } from "react";
import { Icon, PageHead } from "../components/ui";
import { sb } from "../lib/supabase";
import { REPORT_PERIODS, REPORT_TYPES, buildReport, reportPeriod } from "../lib/reports";
import { buildPrintDocument, printInNewWindow } from "../print/print";
import { REPORT_STYLES, buildReportHTML } from "../print/reportHTML";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = n => String(n).padStart(2, "0");
const isoOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const stepAnchor = (period, anchor, dir) => {
  const d = parse(anchor);
  if (period === "daily") return isoOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + dir));
  if (period === "weekly") return isoOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * dir));
  return isoOf(new Date(d.getFullYear(), d.getMonth() + dir, 1));
};
const printedAtOf = d => `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;

const INVOICES_MISSING = "Invoices aren't set up yet. An administrator needs to run supabase/invoices.sql.";
const isMissingTable = msg => /invoices/i.test(msg || "") && /does not exist|relation|PGRST205/i.test(msg || "");


/* ══════════════════════════════════════════════
   REPORTS
   Pick a report and period, preview it as the printed page, print it.
══════════════════════════════════════════════ */
export function Reports({ cargo, tickets, bookings, transfers = [], transfersMissing, userName }) {
  const today = isoOf(new Date());
  const [type, setType] = useState("cargo");
  const [period, setPeriod] = useState("daily");
  const [anchor, setAnchor] = useState(today);
  const [inv, setInv] = useState({ status: "loading", rows: [], message: "" });

  useEffect(() => {
    let live = true;
    sb.select("invoices").then(
      rows => { if (live) setInv({ status: "ready", rows: rows || [], message: "" }); },
      err => {
        if (!live) return;
        const m = err?.message || String(err);
        setInv({ status: "error", rows: [], message: isMissingTable(m) ? INVOICES_MISSING : `Couldn't load invoices: ${m}` });
      },
    );
    return () => { live = false; };
  }, []);

  const range = reportPeriod(period, anchor, today);
  const nextDisabled = range.end > today;
  const blocked = type === "invoices" && inv.status !== "ready" ? inv
    : type === "transfers" && transfersMissing ? { status: "error", message: "Transfers aren't set up yet." }
    : null;

  const report = blocked ? null : buildReport(type, period, anchor, { cargo, tickets, bookings, transfers, invoices: inv.rows }, today);
  const withDate = () => buildReportHTML(report, { printedBy: userName || "—", printedAt: printedAtOf(new Date()) });
  const doc = report ? buildPrintDocument(withDate(), REPORT_STYLES) : null;

  const print = () => {
    if (report) printInNewWindow(withDate(), REPORT_STYLES);
  };
  const onDate = e => {
    const v = e.target.value;
    if (!v) return setAnchor(today);
    setAnchor(period === "monthly" ? `${v}-01` : v);
  };

  return (
    <div>
      <PageHead title="Reports" meta="Preview a report, then print it on Perwaani letterhead">
        <button type="button" className="btn btn-primary" onClick={print} disabled={!report}><Icon name="print" size={16}/>Print</button>
      </PageHead>

      <div className="report-tools">
        <div className="segmented" role="group" aria-label="Report type">
          {REPORT_TYPES.map(t => <button key={t.id} type="button" aria-pressed={type === t.id} onClick={() => setType(t.id)}>{t.label}</button>)}
        </div>
        <div className="segmented" role="group" aria-label="Period">
          {REPORT_PERIODS.map(p => <button key={p.id} type="button" aria-pressed={period === p.id} onClick={() => setPeriod(p.id)}>{p.label}</button>)}
        </div>
        <input className="input" aria-label="Report date" type={period === "monthly" ? "month" : "date"}
          value={period === "monthly" ? anchor.slice(0, 7) : anchor} onChange={onDate}/>
        <button type="button" className="btn btn-secondary" onClick={() => setAnchor(stepAnchor(period, anchor, -1))}>‹ Previous</button>
        <button type="button" className="btn btn-secondary" disabled={nextDisabled} onClick={() => setAnchor(stepAnchor(period, anchor, 1))}>Next ›</button>
      </div>

      {blocked
        ? <p className="report-state" role={blocked.status === "loading" ? "status" : undefined}>{blocked.status === "loading" ? "Loading invoices…" : blocked.message}</p>
        : <iframe className="report-frame" title="Report preview" sandbox="allow-same-origin" srcDoc={doc}/>}
    </div>
  );
}
