import { useState } from "react";
import { Field, Icon, PageHead, ctl } from "../components/ui";
import { today } from "../lib/format";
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
export function Invoice({ cargo, tickets, bookings, toast, can }) {
  const [form,setForm]=useState({type:"cargo",refId:"",invDate:today(),dueDate:"",taxPct:0});
  const [issuing,setIssuing]=useState(false);
  const [preview,setPreview]=useState(null);
  const [invErrors, setInvErrors] = useState({});
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));
  const allRecords={cargo,tickets,bookings};
  const refs={
    cargo:cargo.map(r=>({id:r.id,label:`${r.receivingDate||""}  ${r.senderName} to ${r.receiverName} (${r.description||"cargo"})`})),
    tickets:tickets.map(r=>({id:r.id,label:`#${r.ticketNo}  ${r.passengerName}, ${r.from} to ${r.to}`})),
    bookings:bookings.map(r=>({id:r.id,label:`${r.bookingId}  ${r.passengerName}, ${r.from} to ${r.to}`})),
  };
  const buildPreview=()=>{
    const rec=allRecords[form.type].find(r=>r.id===form.refId);
    if(!rec){toast("Choose a record to invoice","error");return null;}
    let lines=[],bill={},amount=0,method="";
    if(form.type==="cargo"){
      bill={name:rec.senderName,phone:rec.senderContact,route:`${rec.senderLocation||""} to ${rec.receiverLocation||""}`};
      lines=[{desc:rec.description,date:rec.receivingDate,wt:rec.unitKg,unitPrice:rec.unitPrice,qty:rec.qty,amount:rec.amount}];
      amount=Number(rec.amount||0);method=rec.paymentMethod;
    }else if(form.type==="tickets"){
      bill={name:rec.passengerName,phone:rec.phone,route:`${rec.from} to ${rec.to}`};
      lines=[{desc:`Flight ticket, ${rec.from} to ${rec.to}`,date:rec.date,wt:rec.weightKg,unitPrice:rec.fees,qty:1,amount:rec.fees}];
      amount=Number(rec.fees||0);
    }else{
      bill={name:rec.passengerName,phone:rec.phone,route:`${rec.from} to ${rec.to}`};
      lines=[{desc:`Flight fare, ${rec.seatClass}`,date:rec.bookingDate,wt:rec.luggageKg,unitPrice:rec.fare,qty:1,amount:rec.fare},{desc:"Taxes and fees",date:rec.bookingDate,wt:"—",unitPrice:rec.taxes,qty:1,amount:rec.taxes}];
      amount=Number(rec.total||0);
    }
    const tax=amount*(parseFloat(form.taxPct)/100||0);
    const currency=form.type==="cargo"?"SSP":"$";
    return{...form,bill,lines,subtotal:amount,tax,grand:amount+tax,currency,method};
  };
  const generate = async (ev) => {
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
    const p = buildPreview();
    if (!p) return;
    setIssuing(true);
    try {
      const row = await sb.rpc("issue_invoice", {
        p_record_type: form.type, p_record_id: form.refId, p_invoice_date: form.invDate, p_due_date: form.dueDate || null,
        p_tax_pct: parseFloat(form.taxPct) || 0, p_currency: p.currency, p_subtotal: p.subtotal, p_tax: p.tax, p_total: p.grand,
      });
      const invNo = (Array.isArray(row) ? row[0] : row)?.invoice_no;
      if (!invNo) throw new Error("The database didn't return an invoice number. Try again.");
      setPreview({...p, invNo});
      toast(`Invoice ${invNo} created`, "success");
    } catch (err) {
      toast(isMissingFunction(err.message) ? INVOICES_NOT_SET_UP : "Couldn't create the invoice: " + err.message, "error");
    }
    setIssuing(false);
  };

  return (
    <div>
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
    </div>
  );
}
