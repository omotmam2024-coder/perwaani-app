import { useState } from "react";
import { ConfirmModal, Drawer, ErrorSummary, Field, Icon, PageHead, PaySummary, RegisterEmpty, Route, SaveButton, TagId, ctl } from "../components/ui";
import { OWED_EPS, fmt, money, niceDate, today, uid } from "../lib/format";
import { useDialog } from "../lib/hooks";
import { collapseRow, useRowFlash } from "../lib/motion";
import { saveRecord } from "../lib/records";
import { sb } from "../lib/supabase";
import { CURRENCIES, OFFICES, TRANSFER_COLUMNS, calcPayout, curName, isKeptRecord, makePickupCode, nextTransferRef, owedOf, statusLabel, summarizeTransfers, totalDue, transferFromDB, transferToDB } from "../lib/transfers";
import { V, blockSci, paidRule } from "../lib/validate";
import { buildTransferReceiptHTML, printInNewWindow } from "../print/print";

export const TRANSFER_TONE = { "Waiting":"partial", "Paid out":"paid", "Cancelled":"neutral", "Refunded":"neutral" };

export const TransferStatus = ({ status }) => <span className={`pill ${TRANSFER_TONE[status] || "neutral"}`}>{statusLabel(status)}</span>;


// "SSP 1,200,000 and USD 300" — totals stay per currency
export const perCurrency = (rows, curOf, amtOf) => {
  const sums = {};
  rows.forEach(r => { const c = curOf(r); sums[c] = (sums[c] || 0) + (Number(amtOf(r)) || 0); });
  const parts = Object.entries(sums).filter(([, v]) => v).map(([c, v]) => money(c, v));
  return parts.length ? parts.join(" and ") : "0";
};


export const PAYOUT_ERRORS = [
  [/too many wrong codes, wait (\d+) min/, m => `Too many wrong codes. Payouts for this transfer are paused. Try again in ${m[1]} ${m[1] === "1" ? "minute" : "minutes"}.`],
  [/wrong code, (\d+) left/, m => `That pickup code doesn't match. Ask the receiver to check their receipt. ${m[1]} ${m[1] === "1" ? "try" : "tries"} left before payouts for this transfer are paused.`],
  [/already closed/, "This transfer is no longer waiting for pickup. Reload the page to see its status."],
  [/not found/, "This transfer no longer exists. Reload the page."],
];

export function payoutError(msg) {
  for (const [re, says] of PAYOUT_ERRORS) {
    const m = re.exec(msg);
    if (m) return typeof says === "function" ? says(m) : says;
  }
  return msg;
}


export function PayOutDialog({ transfer: t, onClose, onPaid }) {
  const [code, setCode] = useState("");
  const [collector, setCollector] = useState(t.receiverName || "");
  const [collectorId, setCollectorId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const owed = owedOf(t);
  const [owedOk, setOwedOk] = useState(false);
  const ref = useDialog(onClose, "#po-code");
  const submit = async e => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) { setError("Enter the 6-digit pickup code from the receiver."); return; }
    if (!collector.trim()) { setError("Enter the name of the person collecting."); return; }
    if (!collectorId.trim()) { setError("Enter the number on their ID or passport."); return; }
    if (owed > OWED_EPS && !owedOk) { setError("The sender still owes money. Tick the box to pay out anyway."); return; }
    setBusy(true); setError("");
    try {
      const row = await sb.rpc("pay_out_transfer", { p_id: t.id, p_code: code.trim(), p_collector: collector.trim(), p_collector_id: collectorId.trim() });
      onPaid(transferFromDB(Array.isArray(row) ? row[0] : row));
    } catch (err) { setError(payoutError(err.message)); setBusy(false); }
  };
  return (
    <div className="dialog-scrim" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="po-title" ref={ref} onSubmit={submit} noValidate>
        <h2 id="po-title">Pay out {t.ref}</h2>
        <p>Hand over <b className="num">{money(t.payoutCurrency, t.payoutAmount)}</b> to {t.receiverName || "the receiver"} at {t.receiverOffice || "this office"} only after the code matches and you've checked their ID.</p>
        {owed > OWED_EPS && <div className="notice warn" style={{marginTop:14,marginBottom:0}}>
          <strong>The sender still owes {money(t.sentCurrency, owed)}.</strong>
          <label className="check-line"><input type="checkbox" checked={owedOk} onChange={e=>setOwedOk(e.target.checked)}/>Pay out anyway</label>
        </div>}
        {error && <div className="login-error" role="alert" style={{marginTop:14}}>{error}</div>}
        <div className="fields" style={{marginTop:16}}>
          <Field id="po-code" label="Pickup code" span><input {...ctl("po-code")} inputMode="numeric" autoComplete="off" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g, ""))}/></Field>
          <Field id="po-who" label="Collected by"><input {...ctl("po-who")} value={collector} onChange={e=>setCollector(e.target.value)}/></Field>
          <Field id="po-id" label="ID or passport number"><input {...ctl("po-id")} value={collectorId} onChange={e=>setCollectorId(e.target.value)}/></Field>
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? <span className="spinner" aria-hidden="true"/> : <Icon name="check" size={16}/>}{busy ? "Checking…" : "Pay out"}</button>
        </div>
      </form>
    </div>
  );
}


export function SavedTransferDialog({ transfer: t, onClose }) {
  const ref = useDialog(onClose, "[data-print]");
  return (
    <div className="dialog-scrim" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="st-title" ref={ref}>
        <h2 id="st-title">Transfer {t.ref} saved</h2>
        <p>Give the sender their receipt. The receiver needs this code to collect <b className="num">{money(t.payoutCurrency, t.payoutAmount)}</b> at {t.receiverOffice}.</p>
        <div className="code-display" aria-label={`Pickup code ${t.pickupCode.split("").join(" ")}`}>{t.pickupCode}</div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Done</button>
          <button type="button" className="btn btn-primary" data-print onClick={()=>printInNewWindow(buildTransferReceiptHTML(t))}><Icon name="print" size={16}/>Print receipt</button>
        </div>
      </div>
    </div>
  );
}


export function Transfers({ data, setData, toast, can, missing }) {
  const [showForm,setShowForm]=useState(false),[search,setSearch]=useState(""),[editing,setEditing]=useState(null),[saving,setSaving]=useState(false);
  const [confirmDelete,setConfirmDelete]=useState(null);
  const flash=useRowFlash();
  const [waitingOnly,setWaitingOnly]=useState(false);
  const [payingOut,setPayingOut]=useState(null);
  const [justSaved,setJustSaved]=useState(null);
  const emptyForm={date:today(),senderName:"",senderPhone:"",senderOffice:"Juba",receiverName:"",receiverPhone:"",receiverOffice:"",amountSent:"",sentCurrency:"SSP",fee:"",rate:"",payoutAmount:"",payoutCurrency:"ETB",amountPaid:"",status:"Waiting",remarks:""};
  const [form,setForm]=useState(emptyForm),[errors,setErrors]=useState({});
  // amount, rate or currency changes work out the payout again; staff can still round it by hand
  const set=(k,v)=>{
    setForm(f=>{const nf={...f,[k]:v};if(["amountSent","rate","sentCurrency","payoutCurrency"].includes(k))nf.payoutAmount=calcPayout(nf.amountSent,nf.rate,nf.sentCurrency,nf.payoutCurrency);return nf;});
    // a field's error goes away as soon as it's changed; the payout follows the rate
    setErrors(e=>{if(!e[k]&&!(k==="rate"&&e.payoutAmount))return e;const n={...e};delete n[k];if(k==="rate"||k==="amountSent")delete n.payoutAmount;return n;});
  };
  const locked=!!editing&&isKeptRecord(data.find(r=>r.id===editing)||form);
  const sameCur=form.sentCurrency===form.payoutCurrency;

  const validate=()=>{
    const e=V.run([
      ["date",          ()=>V.date(form.date)],
      ["senderName",    ()=>V.required(form.senderName),()=>V.minLen(form.senderName,2)],
      ["senderPhone",   ()=>V.phone(form.senderPhone)],
      ["senderOffice",  ()=>V.required(form.senderOffice)],
      ["receiverName",  ()=>V.required(form.receiverName),()=>V.minLen(form.receiverName,2)],
      ["receiverPhone", ()=>V.phone(form.receiverPhone)],
      ["receiverOffice",()=>V.required(form.receiverOffice)],
      ["amountSent",    ()=>V.positiveNum(form.amountSent)],
      ["fee",           ()=>V.nonNegNum(form.fee)],
      ["rate",          ()=>sameCur?null:(form.rate===""||form.rate==null?"Enter the rate":V.positiveNum(form.rate))],
      ["payoutAmount",  ()=>V.positiveNum(form.payoutAmount)],
      ["amountPaid",    ()=>paidRule(form.amountPaid,totalDue(form))],
    ]);
    if(e.rate||e.amountSent)delete e.payoutAmount; // one problem, one message
    setErrors(e);
    return Object.keys(e).length===0;
  };
  const close=()=>{setShowForm(false);setEditing(null);setErrors({});};
  const submit=async(ev)=>{
    ev&&ev.preventDefault();
    if(!locked&&!validate())return;
    setSaving(true);
    try{
      if(editing){
        // A paid-out or refunded transfer is locked, apart from its remarks
        const change=locked?{id:editing,remarks:form.remarks}:transferToDB(form);
        const row=transferFromDB(await saveRecord("transfers",change,{editing:true,updatedAt:form.updatedAt,columns:TRANSFER_COLUMNS}));
        setData(d=>d.map(r=>r.id===row.id?{...row,pickupCode:r.pickupCode}:r));
        flash(row.id);
        toast(`Transfer ${row.ref} updated`,"success");
        close();
      }else{
        // The ID and pickup code were made when the form opened, so trying again
        // after a lost connection finds the same transfer. The database gives the
        // reference. The code isn't read back (it's hidden), so keep this one.
        const row={...transferFromDB(await saveRecord("transfers",transferToDB(form),{columns:TRANSFER_COLUMNS})),pickupCode:form.pickupCode};
        setData(d=>[row,...d]);
        close();
        setJustSaved(row);
      }
    }catch(e){
      toast("Couldn't save: "+e.message,"error");
    }
    setSaving(false);
  };
  const del=async()=>{
    const id=confirmDelete;
    setConfirmDelete(null);
    try{
      await sb.remove("transfers",id);
      await collapseRow(id);
      setData(d=>d.filter(r=>r.id!==id));
      toast("Transfer deleted","success");
    }catch(e){toast("Couldn't delete: "+e.message,"error");}
  };
  // Pickup codes aren't loaded with the register; fetch this one to print it
  const reprint=r=>printInNewWindow(
    r.pickupCode ? buildTransferReceiptHTML(r)
      : sb.rpc("transfer_pickup_code",{p_id:r.id}).then(code=>buildTransferReceiptHTML({...r,pickupCode:code}))
  ).catch(e=>toast("Couldn't print the receipt: "+e.message,"error"));
  const openNew=()=>{setForm({...emptyForm,id:uid("TRF"),ref:nextTransferRef(data),pickupCode:makePickupCode()});setEditing(null);setErrors({});setShowForm(true);};
  const openEdit=r=>{setForm({...r,rate:r.rate??""});setEditing(r.id);setErrors({});setShowForm(true);};

  if(missing) return (
    <div>
      <PageHead title="Money transfers"/>
      <div className="panel"><div className="empty">
        <Icon name="transfer" size={44}/>
        <h3>Transfers aren't set up yet</h3>
        <p>An administrator needs to run the file <b>supabase/transfers.sql</b> once in the Supabase SQL editor. Reload this page afterwards.</p>
      </div></div>
    </div>
  );

  const q=search.toLowerCase();
  const filtered=data.filter(r=>[r.ref,r.senderName,r.receiverName,r.senderPhone,r.receiverPhone,r.senderOffice,r.receiverOffice].some(v=>String(v??"").toLowerCase().includes(q))&&(!waitingOnly||r.status==="Waiting"));
  const sum=summarizeTransfers(data);
  const waitingText=Object.entries(sum.waiting).map(([c,w])=>money(c,w.amount)).join(" and ");
  const waitingCount=Object.values(sum.waiting).reduce((n,w)=>n+w.count,0);
  const f=(k)=>({value:form[k]??"",onChange:e=>set(k,e.target.value)});

  return (
    <div>
      {confirmDelete&&<ConfirmModal title="Delete this transfer?" message="The transfer and its pickup code will be removed. This can't be undone." onConfirm={del} onCancel={()=>setConfirmDelete(null)}/>}
      {payingOut&&<PayOutDialog transfer={payingOut} onClose={()=>setPayingOut(null)} onPaid={row=>{setData(d=>d.map(r=>r.id===row.id?row:r));setPayingOut(null);flash(row.id);toast(`${row.ref} paid out to ${row.collectorName||row.receiverName}`,"success");}}/>}
      {justSaved&&<SavedTransferDialog transfer={justSaved} onClose={()=>{flash(justSaved.id);setJustSaved(null);}}/>}
      <PageHead title="Money transfers" meta={waitingCount?<><strong>{waitingCount}</strong> waiting for pickup, <strong>{waitingText}</strong> to pay out</>:<>Nothing waiting for pickup</>}>
        <div className="segmented" role="group" aria-label="Status filter">
          <button type="button" aria-pressed={!waitingOnly} onClick={()=>setWaitingOnly(false)}>All</button>
          <button type="button" aria-pressed={waitingOnly} onClick={()=>setWaitingOnly(true)}>Waiting for pickup</button>
        </div>
        <div className="search-field">
          <Icon name="search" size={16}/>
          <input className="input" type="search" placeholder="Search name, phone, office or TRF number" aria-label="Search transfers" value={search} onChange={e=>setSearch(e.target.value)}/>
        </div>
        <button type="button" className="btn btn-primary" onClick={openNew} disabled={!can("create")} title={can("create")?undefined:"Your role can't create records"}><Icon name="plus" size={16}/>Send money</button>
      </PageHead>

      {filtered.length===0?(
        <RegisterEmpty icon="transfer" filtered={data.length>0} title="No transfers yet" body="Record money a customer sends, print their receipt, and pay it out when the receiver comes with the code."
          action={can("create")&&<button type="button" className="btn btn-primary" onClick={openNew}><Icon name="plus" size={16}/>Send money</button>}/>
      ):(
        <div className="panel"><div className="table-wrap register"><table>
          <thead><tr><th className="c-ph">Reference</th><th>Sender and receiver</th><th className="c-ph">Route</th><th className="r c-ph">Sent</th><th className="r">To pay out</th><th className="c-lo">Status</th><th className="r"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{filtered.map(r=>{const owed=owedOf(r);return(
            <tr key={r.id} data-row={r.id}>
              <td className="c-ph"><TagId>{r.ref}</TagId><div className="who-sub" style={{marginTop:4}}>{niceDate(r.date)}</div>{r.receivedBy&&<div className="who-sub" title="Received the money">by {r.receivedBy}</div>}</td>
              <td className="tr-people"><div className="who" title={r.senderName}>{r.senderName||"—"}</div><div className="who-sub" title={r.receiverName}>to {r.receiverName||"—"}</div>
                <div className="s-ph"><div className="who-sub">{r.senderOffice||"—"} to {r.receiverOffice||"—"}</div><div className="who-sub">sent {money(r.sentCurrency,r.amountSent)}</div><div className="who-sub">fee {fmt(r.fee)}</div>{owed>OWED_EPS&&<div className="who-sub owes">owes {fmt(owed)}</div>}<div className="who-sub">{niceDate(r.date)}</div>{r.receivedBy&&<div className="who-sub">by {r.receivedBy}</div>}<TagId>{r.ref}</TagId></div></td>
              <td className="c-ph"><Route from={r.senderOffice} to={r.receiverOffice} icon="transfer"/></td>
              <td className="r amt c-ph">{money(r.sentCurrency,r.amountSent)}<div className="who-sub">fee {fmt(r.fee)}</div>{owed>OWED_EPS&&<div className="who-sub owes">owes {fmt(owed)}</div>}</td>
              <td className="r amt" style={{fontWeight:600}}>{money(r.payoutCurrency,r.payoutAmount)}<div className="s-lo fold-pill"><TransferStatus status={r.status}/></div></td>
              <td className="c-lo"><TransferStatus status={r.status}/></td>
              <td><div className="row-actions">
                {r.status==="Waiting"&&<button type="button" className="btn btn-secondary btn-sm" onClick={()=>setPayingOut(r)} disabled={!can("payout")} aria-label={`Pay out ${r.ref}`}>Pay out</button>}
                <button type="button" className="icon-btn" onClick={()=>reprint(r)} disabled={!can("payout")} aria-label={`Print receipt for ${r.ref}`} title={can("payout")?"Print receipt":"Your role can't print receipts"}><Icon name="print" size={16}/></button>
                <button type="button" className="icon-btn" onClick={()=>openEdit(r)} disabled={!can("edit")} aria-label={`Edit ${r.ref}`} title="Edit"><Icon name="edit" size={16}/></button>
                <button type="button" className="icon-btn danger" onClick={()=>setConfirmDelete(r.id)} disabled={!can("delete")||isKeptRecord(r)} aria-label={`Delete ${r.ref}`} title={isKeptRecord(r)?`A ${r.status.toLowerCase()} transfer is kept as the record of the money`:"Delete"}><Icon name="trash" size={16}/></button>
              </div></td>
            </tr>);})}</tbody>
          <tfoot className="keep"><tr><td colSpan={7} style={{fontWeight:500,whiteSpace:"normal"}}>
            <span style={{fontWeight:700}}>Total{filtered.length!==data.length?` of ${filtered.length} shown`:""}</span>
            <span className="foot-fig">Sent <b>{perCurrency(filtered,r=>r.sentCurrency,r=>r.amountSent)}</b></span>
            <span className="foot-fig">Fees <b>{perCurrency(filtered,r=>r.sentCurrency,r=>r.fee)}</b></span>
            <span className="foot-fig">To pay out <b>{perCurrency(filtered,r=>r.payoutCurrency,r=>r.payoutAmount)}</b></span>
          </td></tr></tfoot>
        </table></div></div>
      )}

      {showForm&&(
        <Drawer title={editing?`Edit transfer ${form.ref}`:"Send money"} onClose={close}
          footer={<><PaySummary cur={form.sentCurrency} amount={totalDue(form)||""} amountPaid={form.amountPaid}/><span className="spacer"/><button type="button" className="btn btn-secondary" onClick={close}>Cancel</button><SaveButton saving={saving} label={editing?"Save changes":"Save transfer"} form="transfer-form"/></>}>
          <form id="transfer-form" onSubmit={submit} noValidate>
            <datalist id="offices">{OFFICES.map(o=><option key={o} value={o}/>)}</datalist>
            <ErrorSummary errors={errors}/>
            {locked&&<div className="notice"><strong>This transfer is {form.status.toLowerCase()}.</strong> It is the record of the money, so only the remarks can be changed.</div>}
            <fieldset className="fieldset" disabled={locked}><legend>Sender</legend><div className="fields">
              <Field id="tr-sname" label="Name" required error={errors.senderName} span><input {...ctl("tr-sname",errors.senderName)} list="customer-names" autoComplete="off" {...f("senderName")}/></Field>
              <Field id="tr-sphone" label="Phone" error={errors.senderPhone}><input {...ctl("tr-sphone",errors.senderPhone)} type="tel" {...f("senderPhone")}/></Field>
              <Field id="tr-soffice" label="Sending office" required error={errors.senderOffice}><input {...ctl("tr-soffice",errors.senderOffice)} list="offices" {...f("senderOffice")}/></Field>
              <Field id="tr-date" label="Date" required error={errors.date}><input {...ctl("tr-date",errors.date)} type="date" {...f("date")}/></Field>
              {editing&&<Field id="tr-recby" label="Received by" hint="Filled in when the transfer was saved; can't be changed"><input {...ctl("tr-recby")} value={form.receivedBy||"Not recorded"} readOnly disabled/></Field>}
            </div></fieldset>
            <fieldset className="fieldset" disabled={locked}><legend>Receiver</legend><div className="fields">
              <Field id="tr-rname" label="Name" required error={errors.receiverName} span><input {...ctl("tr-rname",errors.receiverName)} autoComplete="off" {...f("receiverName")}/></Field>
              <Field id="tr-rphone" label="Phone" error={errors.receiverPhone}><input {...ctl("tr-rphone",errors.receiverPhone)} type="tel" {...f("receiverPhone")}/></Field>
              <Field id="tr-roffice" label="Collects at" required error={errors.receiverOffice} hint="Pick an office or type another place"><input {...ctl("tr-roffice",errors.receiverOffice)} list="offices" placeholder="Gambella" {...f("receiverOffice")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset" disabled={locked}><legend>Money</legend><div className="fields">
              <Field id="tr-amount" label={`Amount sent (${curName(form.sentCurrency)})`} required error={errors.amountSent}><input {...ctl("tr-amount",errors.amountSent)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("amountSent")}/></Field>
              <Field id="tr-scur" label="Sender pays in"><select {...ctl("tr-scur",null,"select")} {...f("sentCurrency")}>{CURRENCIES.map(c=><option key={c} value={c}>{curName(c)}</option>)}</select></Field>
              <Field id="tr-rate" label={sameCur?"Rate":`Rate (${curName(form.sentCurrency)} per 1 ${curName(form.payoutCurrency)})`} required={!sameCur} error={errors.rate} hint={sameCur?"Same currency, no exchange":undefined}>
                <input {...ctl("tr-rate",errors.rate)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} disabled={sameCur} value={sameCur?1:form.rate??""} onChange={e=>set("rate",e.target.value)}/>
              </Field>
              <Field id="tr-pcur" label="Receiver collects in"><select {...ctl("tr-pcur",null,"select")} {...f("payoutCurrency")}>{CURRENCIES.map(c=><option key={c} value={c}>{curName(c)}</option>)}</select></Field>
              <Field id="tr-payout" label={`Receiver collects (${curName(form.payoutCurrency)})`} required error={errors.payoutAmount} hint="Worked out from the rate; you can round it" span><input {...ctl("tr-payout",errors.payoutAmount)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("payoutAmount")}/></Field>
              <Field id="tr-fee" label={`Fee (${curName(form.sentCurrency)})`} error={errors.fee}><input {...ctl("tr-fee",errors.fee)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("fee")}/></Field>
              <Field id="tr-paid" label={`Sender paid (${curName(form.sentCurrency)})`} error={errors.amountPaid} hint="Leave blank if paid in full"><input {...ctl("tr-paid",errors.amountPaid)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("amountPaid")}/></Field>
              {editing&&<Field id="tr-status" label="Status" span hint={form.status==="Paid out"?`Paid out by ${form.paidOutBy||"staff"} to ${form.collectorName||"the receiver"}`:"Use Pay out in the register to hand over the money"}>
                <select {...ctl("tr-status",null,"select")} {...f("status")} disabled={form.status==="Paid out"}>
                  {(form.status==="Paid out"?["Paid out"]:["Waiting","Cancelled","Refunded"]).map(s=><option key={s} value={s}>{statusLabel(s)}</option>)}
                </select>
              </Field>}
            </div></fieldset>
            <fieldset className="fieldset"><legend>Notes</legend><div className="fields">
              <Field id="tr-remarks" label="Remarks" span><input {...ctl("tr-remarks")} {...f("remarks")}/></Field>
            </div></fieldset>
          </form>
        </Drawer>
      )}
    </div>
  );
}
