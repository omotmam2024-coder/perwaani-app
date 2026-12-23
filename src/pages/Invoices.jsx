import { useCallback, useEffect, useState } from "react";
import { ConfirmModal, Field, Icon, PageHead, TagId, ctl } from "../components/ui";
import { fmt, niceDate, today } from "../lib/format";
import { sb } from "../lib/supabase";
import { blockSci } from "../lib/validate";
import { buildInvoiceHTML, printInNewWindow } from "../print/print";


// ── INVOICE NUMBERS ──────────────────────────────────────────────────────────
// Numbers (INV-YYYY-NNNN) come from the database: issue_invoice() in
// supabase/invoices.sql takes the next number and records the invoice in one
// locked step, so two clerks on different computers never get the same one.
export const INVOICES_NOT_SET_UP = "Invoice numbering isn't set up yet. An administrator needs to run supabase/invoices.sql in the Supabase SQL editor.";

export const isMissingFunction = msg => /PGRST202|42883|Could not find the function|does not exist/.test(msg || "");


/* ══════════════════════════════════════════════
   INVOICES
══════════════════════════════════════════════ */
// A stored invoice, as the printed page needs it. Null for one issued before
// the database kept a copy and whose record has since changed.
export const invoiceFromDB = r => r.details ? {
  ...r.details, invNo: r.invoice_no, invDate: r.invoice_date, dueDate: r.due_date, taxPct: Number(r.tax_pct) || 0,
  currency: r.currency, subtotal: r.subtotal, tax: r.tax, grand: r.total,
} : null;

const KIND = { cargo: "Cargo", tickets: "Ticket", bookings: "Booking" };

export function Invoice({ cargo, tickets, bookings, toast, can }) {
  const [form,setForm]=useState({type:"cargo",refId:"",invDate:today(),dueDate:"",taxPct:0});
  const [issuing,setIssuing]=useState(false);
  const [preview,setPreview]=useState(null);
  const [invErrors, setInvErrors] = useState({});
  const [issued, setIssued] = useState({ rows: [], loading: true, error: "" });
  const [ask, setAsk] = useState(null);   // earlier invoices for the same record
  const [search, setSearch] = useState("");
  const loadIssued = useCallback(() => sb.select("invoices").then(
    rows => setIssued({ rows, loading: false, error: "" }),
    e => setIssued({ rows: [], loading: false, error: isMissingFunction(e.message) ? INVOICES_NOT_SET_UP : e.message })), []);
  useEffect(() => { loadIssued(); }, [loadIssued]);
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));
  const refs={
    cargo:cargo.map(r=>({id:r.id,label:`${r.receivingDate||""}  ${r.senderName} to ${r.receiverName} (${r.description||"cargo"})`})),
    tickets:tickets.map(r=>({id:r.id,label:`#${r.ticketNo}  ${r.passengerName}, ${r.from} to ${r.to}`})),
    bookings:bookings.map(r=>({id:r.id,label:`${r.bookingId}  ${r.passengerName}, ${r.from} to ${r.to}`})),
  };
  // again: the record the user has agreed to invoice a second time
  const generate = async (ev, again) => {
    ev && ev.preventDefault();
    if (issuing) return;
    const e = {};
    if (!form.invDate) e.invDate = "Enter the invoice date";
    if (!form.refId) e.refId = "Choose a record";
    const taxNum = parseFloat(form.taxPct);
    if (form.taxPct !== "" && (isNaN(taxNum) || taxNum < 0 || taxNum > 100)) e.taxPct = "Use a number from 0 to 100";
    if (form.dueDate && form.invDate && form.dueDate < form.invDate) e.dueDate = "Due date can't be before the invoice date";
    setInvErrors(e);
    if (Object.keys(e).length > 0) return;
    const before = issued.rows.filter(r => r.record_type === form.type && r.record_id === form.refId);
    if (before.length && again !== form.refId) { setAsk(before); return; }
    setIssuing(true);
    try {
      // The database takes the customer, lines and money from the saved record
      const saved = await sb.rpc("issue_invoice", {
        p_record_type: form.type, p_record_id: form.refId, p_invoice_date: form.invDate, p_due_date: form.dueDate || null,
        p_tax_pct: taxNum || 0, p_currency: "", p_subtotal: 0, p_tax: 0, p_total: 0,
      });
      const row = Array.isArray(saved) ? saved[0] : saved;
      if (!row?.invoice_no) throw new Error("The database didn't return an invoice number. Check the list below before trying again.");
      setPreview(invoiceFromDB(row));
      setIssued(s => ({ ...s, rows: [row, ...s.rows] }));
      toast(`Invoice ${row.invoice_no} created`, "success");
    } catch (err) {
      toast(isMissingFunction(err.message) ? INVOICES_NOT_SET_UP : "Couldn't create the invoice: " + err.message, "error");
    }
    setIssuing(false);
  };

  const q = search.trim().toLowerCase();
  const found = issued.rows.filter(r => [r.invoice_no, r.details?.bill?.name, r.issued_by].some(v => String(v ?? "").toLowerCase().includes(q)));

  return (
    <div>
      {ask && <ConfirmModal title="Create another invoice?" icon="invoice" confirmLabel="Create another"
        message={`This record already has invoice ${ask.map(r => r.invoice_no).join(", ")}. You can print it again from the list below.`}
        onCancel={() => setAsk(null)} onConfirm={() => { setAsk(null); generate(null, form.refId); }}/>}
      <PageHead title="Invoices" meta="Make a printable invoice from any cargo entry, ticket or booking."/>
      <div className="invoice-layout">
        <form className="panel panel-body invoice-form" onSubmit={generate} noValidate>
          <div className="fields">
            <Field id="i-type" label="Invoice for" span>
              <select {...ctl("i-type",null,"select")} value={form.type} onChange={e=>setForm(f=>({...f,type:e.target.value,refId:""}))}>
                <option value="cargo">Cargo entry</option><option value="bookings">Booking</option>{tickets.length>0&&<option value="tickets">Older ticket without a booking</option>}
              </select>
            </Field>
            <Field id="i-ref" label="Record" required error={invErrors.refId} span>
              <select {...ctl("i-ref",invErrors.refId,"select")} value={form.refId} onChange={e=>set("refId",e.target.value)}>
                <option value="">{refs[form.type].length?"Choose a record":"No records of this type yet"}</option>
                {refs[form.type].map(r=><option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
            </Field>
            <Field id="i-no" label="Invoice number" hint="Given by the database when you create the invoice, so no two invoices share a number" span><input {...ctl("i-no")} value={preview?.invNo ? `Last created: ${preview.invNo}` : "Assigned on create"} readOnly aria-readonly="true"/></Field>
            <Field id="i-date" label="Invoice date" error={invErrors.invDate}><input {...ctl("i-date",invErrors.invDate)} type="date" value={form.invDate} onChange={e=>set("invDate",e.target.value)}/></Field>
            <Field id="i-due" label="Due date" error={invErrors.dueDate}><input {...ctl("i-due",invErrors.dueDate)} type="date" value={form.dueDate} onChange={e=>set("dueDate",e.target.value)}/></Field>
            <Field id="i-tax" label="Tax (%)" error={invErrors.taxPct}><input {...ctl("i-tax",invErrors.taxPct)} type="number" min="0" max="100" onKeyDown={blockSci} value={form.taxPct} onChange={e=>set("taxPct",e.target.value)}/></Field>
          </div>
          <button type="submit" className="btn btn-primary btn-block" style={{marginTop:20}} disabled={issuing || !can("create")} title={can("create")?undefined:"Your role can't create invoices"}>{issuing ? <span className="spinner" aria-hidden="true"/> : <Icon name="invoice" size={16}/>}{issuing ? "Creating…" : "Create invoice"}</button>
        </form>

        {preview ? (
          <div className="paper-stage">
            {/* buildInvoiceHTML escapes every record value, so this is safe to inject */}
            <div dangerouslySetInnerHTML={{__html: buildInvoiceHTML(preview)}}/>
            <div className="paper-actions"><button type="button" className="btn btn-primary" onClick={()=>printInNewWindow(buildInvoiceHTML(preview))}><Icon name="print" size={16}/>Print invoice</button></div>
          </div>
        ) : (
          <div className="panel"><div className="empty"><Icon name="invoice" size={44}/><h3>No invoice yet</h3><p>Choose a record and create the invoice. A preview appears here.</p></div></div>
        )}
      </div>

      <section className="panel inv-issued" aria-labelledby="issued-title">
        <div className="inv-issued-head">
          <h2 id="issued-title">Issued invoices</h2>
          <div className="search-field"><Icon name="search" size={16}/><input className="input" type="search" placeholder="Search number or customer" aria-label="Search issued invoices" value={search} onChange={e=>setSearch(e.target.value)}/></div>
        </div>
        {issued.loading ? <div className="loading"><span className="spinner"/></div>
          : issued.error ? <div className="empty" role="alert"><p>Couldn&rsquo;t load the invoices. {issued.error}</p><button type="button" className="btn btn-secondary" onClick={loadIssued}>Try again</button></div>
          : found.length === 0 ? <div className="empty"><p>{issued.rows.length ? "No invoice matches." : "No invoices issued yet."}</p></div>
          : <div className="table-wrap"><table className="folds">
              <thead><tr><th>Invoice</th><th>Customer</th><th className="c-ph">For</th><th className="c-ph">Issued by</th><th className="r">Total</th><th className="r"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{found.map(r => { const p = invoiceFromDB(r); return (
                <tr key={r.id}>
                  <td><TagId>{r.invoice_no}</TagId><div className="who-sub">{niceDate(r.invoice_date)}</div></td>
                  <td className="who">{p?.bill?.name || "—"}</td>
                  <td className="c-ph">{KIND[r.record_type]}</td>
                  <td className="c-ph">{r.issued_by || "—"}</td>
                  <td className="r amt">{r.currency} {fmt(r.total)}</td>
                  <td><div className="row-actions"><button type="button" className="icon-btn" disabled={!p} onClick={()=>printInNewWindow(buildInvoiceHTML(p))} aria-label={`Print invoice ${r.invoice_no}`} title={p ? "Print" : "The record has changed since, so this invoice can't be printed again"}><Icon name="print" size={16}/></button></div></td>
                </tr>); })}</tbody>
            </table></div>}
      </section>
    </div>
  );
}
