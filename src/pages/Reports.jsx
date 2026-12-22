import { useEffect, useRef, useState } from "react";
import { Icon, PageHead } from "../components/ui";
import { sb } from "../lib/supabase";
import { REPORT_PERIODS, REPORT_TYPES, buildReport, reportPeriod } from "../lib/reports";
import { buildPrintDocument, printInNewWindow } from "../print/print";
import { REPORT_STYLES, buildReportHTML, printedAtOf } from "../print/reportHTML";

const pad = n => String(n).padStart(2, "0");
const isoOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const stepAnchor = (period, anchor, dir) => {
  const d = parse(anchor);
  if (period === "daily") return isoOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + dir));
  if (period === "weekly") return isoOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * dir));
  return isoOf(new Date(d.getFullYear(), d.getMonth() + dir, 1));
};

const INVOICES_MISSING = "Invoices aren't set up yet. An administrator needs to run supabase/invoices.sql.";
const isMissingTable = msg => /invoices/i.test(msg || "") && /Could not find the table|does not exist|PGRST205|42P01/i.test(msg || "");
const A4_W = 794, A4_H = 1123;


/* ══════════════════════════════════════════════
   REPORTS
   Pick a report and period, preview it as the printed page, print it.
══════════════════════════════════════════════ */
export function Reports({ cargo, tickets, bookings, transfers = [], transfersMissing, flights = [], flightsMissing, flightsError, userName }) {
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
    : type === "flights" && flightsMissing ? { status: "error", message: "Flights aren't set up yet." }
    : type === "flights" && flightsError ? { status: "error", message: `Couldn't load flights: ${flightsError}` }
    : null;

  const report = blocked ? null : buildReport(type, period, anchor, { cargo, tickets, bookings, transfers, flights, invoices: inv.rows }, today);
  const render = printedAt => (report ? buildReportHTML(report, { printedBy: userName || "—", printedAt }) : null);
  const preview = render(printedAtOf(new Date()));
  const doc = preview ? buildPrintDocument(preview, REPORT_STYLES) : null;

  // The printed time is the moment of the click, not of the last render.
  const print = () => { const body = render(printedAtOf(new Date())); if (body) printInNewWindow(body, REPORT_STYLES); };

  // The input keeps its own draft so half-typed text isn't fought; only a complete valid value moves the anchor.
  const shown = period === "monthly" ? anchor.slice(0, 7) : anchor;
  const [draft, setDraft] = useState(shown);
  useEffect(() => { setDraft(shown); }, [shown]);
  const onDate = e => {
    const v = e.target.value;
    setDraft(v);
    let next;
    if (!v) next = today;
    else if (period === "monthly") {
      const m = /^(\d{4})-(\d{2})$/.exec(v);
      if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return;
      next = `${v}-01`;
    } else {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
      if (!m) return;
      const d = parse(v);
      if (isoOf(d) !== v) return;
      next = v;
    }
    const clamped = reportPeriod(period, next, today).start > today ? today : next;
    setAnchor(clamped);
    if (clamped !== next) setDraft(period === "monthly" ? clamped.slice(0, 7) : clamped);
  };

  // The sheet is always laid out at A4 width, then scaled to fit the space.
  const sheetRef = useRef(null);
  const [scale, setScale] = useState(1);
  const [frameH, setFrameH] = useState(A4_H);
  const showSheet = !blocked;
  useEffect(() => {
    const el = sheetRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setScale(Math.min(1, el.clientWidth / A4_W) || 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, [showSheet]);
  const onLoad = e => {
    const h = e.target.contentDocument?.body?.scrollHeight || 0;
    setFrameH(Math.max(h, A4_H));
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
          value={draft} onChange={onDate}/>
        <button type="button" className="btn btn-secondary" onClick={() => setAnchor(stepAnchor(period, anchor, -1))}>‹ Previous</button>
        <button type="button" className="btn btn-secondary" disabled={nextDisabled} onClick={() => setAnchor(stepAnchor(period, anchor, 1))}>Next ›</button>
      </div>

      {blocked
        ? <p className="report-state" role={blocked.status === "loading" ? "status" : undefined}>{blocked.status === "loading" ? "Loading invoices…" : blocked.message}</p>
        : <div className="report-sheet" ref={sheetRef} style={{ height: frameH * scale }}>
            <iframe className="report-frame" title="Report preview" sandbox="allow-same-origin" srcDoc={doc} onLoad={onLoad}
              style={{ width: A4_W, height: frameH, transform: `scale(${scale})` }}/>
          </div>}
    </div>
  );
}
