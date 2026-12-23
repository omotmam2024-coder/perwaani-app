import { useState } from "react";
import { ConfirmModal, Drawer, ErrorSummary, Field, Icon, PageHead, PaySummary, PhoneTotals, RegisterEmpty, RegisterTools, RowActions, SaveButton, ctl } from "../components/ui";
import { OWED_EPS, calcBal, calcPaid, fmt, money, niceDate, today, uid } from "../lib/format";
import { saveWithPaid, toDB } from "../lib/records";
import { collapseRow, useRowFlash } from "../lib/motion";
import { sb } from "../lib/supabase";
import { V, blockSci, paidRule } from "../lib/validate";


/* ══════════════════════════════════════════════
   CARGO REGISTER
══════════════════════════════════════════════ */
export const CARGO_ITEMS = ["Clothes","M-items","Starlink","P-solar","S-battery","Cooking Oil","Dry Split Ginger","Ciggarettes","Onion","Garlic","Soda","G-Paste","Chairs","Electronics","Food Items","Documents","Other"];

export const PAY_METHODS = ["Cash","Mobile Money","Bank Transfer","Credit","Ethiopia Birr"];


export function CargoRegister({ data, setData, toast, can }) {
  const [showForm,setShowForm]=useState(false),[search,setSearch]=useState(""),[editing,setEditing]=useState(null),[saving,setSaving]=useState(false);
  const [confirmDelete,setConfirmDelete]=useState(null);
  const flash=useRowFlash();
  const [owedOnly,setOwedOnly]=useState(false);
  const emptyForm={receivingDate:today(),description:"",unitKg:"",unitPrice:"",qty:"",senderName:"",senderLocation:"",senderContact:"",receiverName:"",receiverLocation:"",receiverContact:"",paymentMethod:"Cash",amount:"",amountPaid:""};
  const [form,setForm]=useState(emptyForm),[errors,setErrors]=useState({});
  // unit price × qty fills in the amount
  const set=(k,v)=>setForm(f=>{const nf={...f,[k]:v};if(k==="unitPrice"||k==="qty"){const p=parseFloat(k==="unitPrice"?v:nf.unitPrice)||0,q=parseFloat(k==="qty"?v:nf.qty)||0;nf.amount=p*q||"";}return nf;});
  const validate = () => {
    const e = V.run([
      ["receivingDate",  () => V.date(form.receivingDate)],
      ["description",    () => V.required(form.description)],
      ["unitPrice",      () => V.nonNegNum(form.unitPrice)],
      ["qty",            () => V.nonNegNum(form.qty)],
      ["senderName",     () => V.required(form.senderName), () => V.minLen(form.senderName, 2)],
      ["senderContact",  () => V.phone(form.senderContact)],
      ["receiverName",   () => V.required(form.receiverName), () => V.minLen(form.receiverName, 2)],
      ["receiverContact",() => V.phone(form.receiverContact)],
      ["amount",         () => V.positiveNum(form.amount)],
      ["amountPaid",     () => paidRule(form.amountPaid, form.amount)],
    ]);
    setErrors(e);
    return Object.keys(e).length === 0;
  };
  const close=()=>{setShowForm(false);setEditing(null);setErrors({});};
  const submit=async(ev)=>{
    ev && ev.preventDefault();
    if(!validate()) return;
    setSaving(true);
    try{
      if(editing){
        const row={...form,id:editing};
        await saveWithPaid("update","cargo",editing,toDB.cargo(row),toast);
        setData(d=>d.map(r=>r.id===editing?row:r));
        flash(row.id);
        toast("Cargo entry updated","success");
      } else {
        const row={...form,id:uid("CRG")};
        await saveWithPaid("insert","cargo",null,toDB.cargo(row),toast);
        setData(d=>[row,...d]);
        flash(row.id);
        toast("Cargo received","success");
      }
      close();setForm(emptyForm);
    }catch(e){toast("Couldn't save: "+e.message,"error");}
    setSaving(false);
  };
  const del=async()=>{
    const id=confirmDelete;
    setConfirmDelete(null);
    try{
      await sb.remove("cargo",id);
      await collapseRow(id);
      setData(d=>d.filter(r=>r.id!==id));
      toast("Cargo entry deleted","success");
    }catch(e){toast("Couldn't delete: "+e.message,"error");}
  };
  const openNew=()=>{setForm(emptyForm);setEditing(null);setErrors({});setShowForm(true);};
  const openEdit=r=>{setForm(r);setEditing(r.id);setErrors({});setShowForm(true);};
  const q=search.toLowerCase();
  const filtered=data.filter(r=>[r.senderName,r.receiverName,r.senderContact,r.receiverContact,r.id,r.description].some(v=>String(v??"").toLowerCase().includes(q))&&(!owedOnly||calcBal(r.amount,r.amountPaid)>OWED_EPS));
  const total=filtered.reduce((s,r)=>s+Number(r.amount||0),0);
  const totalPaid=filtered.reduce((s,r)=>s+calcPaid(r.amount,r.amountPaid),0);
  const totalBal=filtered.reduce((s,r)=>s+calcBal(r.amount,r.amountPaid),0);
  const allOwed=data.reduce((s,r)=>s+calcBal(r.amount,r.amountPaid),0);
  const f=(k)=>({value:form[k]??"",onChange:e=>set(k,e.target.value)});

  return (
    <div>
      {confirmDelete&&<ConfirmModal message="This cargo entry will be removed from the register. This can't be undone." onConfirm={del} onCancel={()=>setConfirmDelete(null)}/>}
      <PageHead title="Cargo register" meta={<><strong>{data.length}</strong> {data.length===1?"shipment":"shipments"}, <strong>{money("SSP",allOwed)}</strong> still owed</>}>
        <RegisterTools search={search} setSearch={setSearch} placeholder="Search sender, receiver, phone or item" owedOnly={owedOnly} setOwedOnly={setOwedOnly} onNew={openNew} newLabel="Receive cargo" canCreate={can("create")}/>
      </PageHead>

      {filtered.length===0 ? (
        <RegisterEmpty icon="cargo" filtered={data.length>0} title="No cargo received yet" body="Record each consignment as it arrives at the counter."
          action={can("create")&&<button type="button" className="btn btn-primary" onClick={openNew}><Icon name="plus" size={16}/>Receive cargo</button>}/>
      ) : (
        <div className="panel"><div className="table-wrap register"><table>
          <thead><tr><th>Sender</th><th className="c-ph">Receiver</th><th className="c-ph">Item</th><th className="c-ph">Date</th><th className="r c-lo">Qty</th><th className="r c-lo">Unit price</th><th className="c-lo">Method</th><th className="r c-ph">Amount (SSP)</th><th className="r c-ph">Paid</th><th className="r">Balance<span className="s-ph"> (SSP)</span></th><th className="r"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{filtered.map(r=>{const bal=calcBal(r.amount,r.amountPaid);return(
            <tr key={r.id} data-row={r.id}>
              <td><div className="who">{r.senderName||"—"}</div><div className="who-sub">{r.senderLocation}</div>
                <div className="s-ph"><div className="who-sub">to {r.receiverName||"—"}{r.receiverLocation?`, ${r.receiverLocation}`:""}</div><div className="who-sub">{r.description||"—"}, {r.qty||"—"} × {fmt(r.unitPrice)}</div><div className="who-sub">{niceDate(r.receivingDate)}{r.paymentMethod?`, ${r.paymentMethod.toLowerCase()}`:""}</div></div></td>
              <td className="c-ph"><div className="who">{r.receiverName||"—"}</div><div className="who-sub">{r.receiverLocation}</div></td>
              <td className="c-ph"><span className="item-chip">{r.description||"—"}</span><div className="who-sub s-lo">{r.qty||"—"} × {fmt(r.unitPrice)}</div></td>
              <td className="date c-ph">{niceDate(r.receivingDate)}</td>
              <td className="r amt c-lo">{r.qty||"—"}</td>
              <td className="r amt c-lo">{fmt(r.unitPrice)}</td>
              <td className="c-lo"><span className="method">{r.paymentMethod||"—"}</span></td>
              <td className="r amt c-ph" style={{fontWeight:600}}>{fmt(r.amount)}</td>
              <td className="r amt c-ph">{fmt(calcPaid(r.amount,r.amountPaid))}<div className="who-sub s-lo">{r.paymentMethod}</div></td>
              <td className={`r amt ${bal>OWED_EPS?"owed":"settled"}`}>{bal>OWED_EPS?fmt(bal):"Paid"}<div className="who-sub s-ph">{bal>OWED_EPS?"of ":""}{fmt(r.amount)}</div></td>
              <td><RowActions label={`cargo from ${r.senderName}`} onEdit={()=>openEdit(r)} onDelete={()=>setConfirmDelete(r.id)} can={can}/></td>
            </tr>);})}</tbody>
          <tfoot><tr><td colSpan={4}>Total{filtered.length!==data.length?` of ${filtered.length} shown`:""}</td><td className="c-lo" colSpan={3}/><td className="r">{fmt(total)}</td><td className="r">{fmt(totalPaid)}</td><td className={`r ${totalBal>OWED_EPS?"owed":""}`} style={totalBal>OWED_EPS?{color:"var(--owed)"}:undefined}>{fmt(totalBal)}</td><td/></tr></tfoot>
        </table></div>
        <PhoneTotals label={filtered.length!==data.length?`Total of ${filtered.length} shown`:"Total"} billed={money("SSP",total)} paid={money("SSP",totalPaid)} owed={money("SSP",totalBal)} owes={totalBal>OWED_EPS}/></div>
      )}

      {showForm&&(
        <Drawer title={editing?"Edit cargo entry":"Receive cargo"} onClose={close}
          footer={<><PaySummary cur="SSP" amount={form.amount} amountPaid={form.amountPaid}/><span className="spacer"/><button type="button" className="btn btn-secondary" onClick={close}>Cancel</button><SaveButton saving={saving} label={editing?"Save changes":"Save entry"} form="cargo-form"/></>}>
          <form id="cargo-form" onSubmit={submit} noValidate>
            <ErrorSummary errors={errors}/>
            <fieldset className="fieldset"><legend>Shipment</legend><div className="fields">
              <Field id="c-date" label="Date received" required error={errors.receivingDate}><input {...ctl("c-date",errors.receivingDate)} type="date" {...f("receivingDate")}/></Field>
              <Field id="c-item" label="Item" required error={errors.description}>
                <select {...ctl("c-item",errors.description,"select")} {...f("description")}><option value="">Choose an item</option>{CARGO_ITEMS.map(o=><option key={o}>{o}</option>)}</select>
              </Field>
              <Field id="c-unit" label="Unit or weight (kg)"><input {...ctl("c-unit")} {...f("unitKg")}/></Field>
              <Field id="c-qty" label="Quantity" error={errors.qty}><input {...ctl("c-qty",errors.qty)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("qty")}/></Field>
              <Field id="c-price" label="Unit price (SSP)" error={errors.unitPrice} hint="Price × quantity fills in the amount" span><input {...ctl("c-price",errors.unitPrice)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("unitPrice")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Sender</legend><div className="fields">
              <Field id="c-sname" label="Name" required error={errors.senderName} span><input {...ctl("c-sname",errors.senderName)} autoComplete="off" {...f("senderName")}/></Field>
              <Field id="c-sloc" label="Location"><input {...ctl("c-sloc")} {...f("senderLocation")}/></Field>
              <Field id="c-sphone" label="Phone" error={errors.senderContact}><input {...ctl("c-sphone",errors.senderContact)} type="tel" {...f("senderContact")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Receiver</legend><div className="fields">
              <Field id="c-rname" label="Name" required error={errors.receiverName} span><input {...ctl("c-rname",errors.receiverName)} autoComplete="off" {...f("receiverName")}/></Field>
              <Field id="c-rloc" label="Location"><input {...ctl("c-rloc")} {...f("receiverLocation")}/></Field>
              <Field id="c-rphone" label="Phone" error={errors.receiverContact}><input {...ctl("c-rphone",errors.receiverContact)} type="tel" {...f("receiverContact")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Payment</legend><div className="fields">
              <Field id="c-method" label="Method"><select {...ctl("c-method",null,"select")} {...f("paymentMethod")}>{PAY_METHODS.map(o=><option key={o}>{o}</option>)}</select></Field>
              <Field id="c-amount" label="Amount (SSP)" required error={errors.amount}><input {...ctl("c-amount",errors.amount)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("amount")}/></Field>
              <Field id="c-paid" label="Amount paid (SSP)" error={errors.amountPaid} hint="Leave blank if paid in full" span><input {...ctl("c-paid",errors.amountPaid)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("amountPaid")}/></Field>
            </div></fieldset>
          </form>
        </Drawer>
      )}
    </div>
  );
}
