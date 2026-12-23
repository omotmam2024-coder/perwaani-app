import { useState } from "react";
import { ConfirmModal, Drawer, ErrorSummary, Field, Icon, PageHead, PaySummary, PhoneTotals, RegisterEmpty, RegisterTools, Route, RowActions, SaveButton, StatusPill, TagId, ctl } from "../components/ui";
import { OWED_EPS, calcBal, calcPaid, fmt, niceDate, today, uid, usd } from "../lib/format";
import { saveWithPaid, savedField, toDB } from "../lib/records";
import { sb } from "../lib/supabase";
import { V, blockSci, paidRule } from "../lib/validate";
import { buildTicketHTML, printInNewWindow } from "../print/print";


/* ══════════════════════════════════════════════
   TICKETING
══════════════════════════════════════════════ */
export function Ticketing({ data, setData, toast, can }) {
  const [showForm,setShowForm]=useState(false),[search,setSearch]=useState(""),[editing,setEditing]=useState(null),[saving,setSaving]=useState(false);
  const [confirmDelete,setConfirmDelete]=useState(null);
  const [owedOnly,setOwedOnly]=useState(false);

  // Next ticket number comes from the highest number in the data, never data.length,
  // so it stays right after deletions.
  const getNextTicket = () => data.length ? Math.max(...data.map(r => Number(r.ticketNo) || 0)) + 1 : 1001;

  const emptyForm={ticketNo:getNextTicket(),date:today(),passengerName:"",phone:"",fees:"",weightKg:"",checkInTime:"",departureTime:"",arrivalTime:"",from:"",to:"",flightNo:"",paymentStatus:"Paid",remarks:"",amountPaid:""};
  const [form,setForm]=useState(emptyForm),[errors,setErrors]=useState({});
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));
  const validate = () => {
    const e = V.run([
      ["date",          () => V.date(form.date)],
      ["passengerName", () => V.required(form.passengerName), () => V.minLen(form.passengerName, 2)],
      ["phone",         () => V.phone(form.phone)],
      ["from",          () => V.required(form.from)],
      ["to",            () => V.required(form.to), () => V.notSameRoute(form.from, form.to)],
      ["weightKg",      () => V.nonNegNum(form.weightKg)],
      ["fees",          () => V.positiveNum(form.fees)],
      ["amountPaid",    () => paidRule(form.amountPaid, form.fees)],
    ]);
    if (form.checkInTime && form.departureTime && form.checkInTime >= form.departureTime)
      e.departureTime = "Departure must be after check-in";
    if (form.departureTime && form.arrivalTime && form.arrivalTime <= form.departureTime)
      e.arrivalTime = "Arrival must be after departure";
    setErrors(e);
    return Object.keys(e).length === 0;
  };
  const close=()=>{setShowForm(false);setEditing(null);setErrors({});};
  const submit=async(ev)=>{
    ev && ev.preventDefault();
    if(!validate()) return;
    setSaving(true);
    try{
      const id=editing||uid("TKT"),row={...form,id};
      if(editing){
        await saveWithPaid("update","tickets",editing,toDB.tickets(row),toast);
        setData(d=>d.map(r=>r.id===editing?row:r));
        toast(`Ticket #${row.ticketNo} updated`,"success");
      } else {
        // The database assigns the ticket number (supabase/ticket-booking-numbers.sql);
        // show the one it saved, which may differ from the number guessed here.
        const saved=await saveWithPaid("insert","tickets",null,toDB.tickets(row),toast);
        const ticketNo=savedField(saved,"ticket_no")??row.ticketNo;
        setData(d=>[{...row,ticketNo},...d]);
        toast(`Ticket #${ticketNo} issued`,"success");
      }
      close();
    }catch(e){toast("Couldn't save: "+e.message,"error");}
    setSaving(false);
  };
  const del=async()=>{
    const id=confirmDelete;
    setConfirmDelete(null);
    try{
      await sb.remove("tickets",id);
      setData(d=>d.filter(r=>r.id!==id));
      toast("Ticket deleted","success");
    }catch(e){toast("Couldn't delete: "+e.message,"error");}
  };
  const openNew=()=>{setForm({...emptyForm,ticketNo:getNextTicket()});setEditing(null);setErrors({});setShowForm(true);};
  const openEdit=r=>{setForm(r);setEditing(r.id);setErrors({});setShowForm(true);};
  const q=search.toLowerCase();
  const filtered=data.filter(r=>[r.passengerName,r.ticketNo,r.phone,r.from,r.to,r.flightNo].some(v=>String(v??"").toLowerCase().includes(q))&&(!owedOnly||calcBal(r.fees,r.amountPaid)>OWED_EPS));
  const totalFees=filtered.reduce((s,r)=>s+Number(r.fees||0),0);
  const totalPaid=filtered.reduce((s,r)=>s+calcPaid(r.fees,r.amountPaid),0),totalBal=filtered.reduce((s,r)=>s+calcBal(r.fees,r.amountPaid),0);
  const allOwed=data.reduce((s,r)=>s+calcBal(r.fees,r.amountPaid),0);
  const f=(k)=>({value:form[k]??"",onChange:e=>set(k,e.target.value)});

  return (
    <div>
      {confirmDelete&&<ConfirmModal title="Delete this ticket?" message="The ticket will be removed from the register. This can't be undone." onConfirm={del} onCancel={()=>setConfirmDelete(null)}/>}
      <PageHead title="Tickets" meta={<><strong>{data.length}</strong> {data.length===1?"ticket":"tickets"} issued, <strong>{usd(allOwed)}</strong> still owed</>}>
        <RegisterTools search={search} setSearch={setSearch} placeholder="Search passenger, ticket, phone or city" owedOnly={owedOnly} setOwedOnly={setOwedOnly} onNew={openNew} newLabel="Issue ticket" canCreate={can("create")}/>
      </PageHead>

      {filtered.length===0 ? (
        <RegisterEmpty icon="ticket" filtered={data.length>0} title="No tickets issued yet" body="Issued tickets appear here and can be printed for the passenger."
          action={can("create")&&<button type="button" className="btn btn-primary" onClick={openNew}><Icon name="plus" size={16}/>Issue ticket</button>}/>
      ) : (
        <div className="panel"><div className="table-wrap register"><table>
          <thead><tr><th className="c-ph">Ticket</th><th>Passenger</th><th className="c-ph">Route</th><th className="c-lo">Flight</th><th className="c-ph">Date</th><th className="c-lo">Departs</th><th className="r c-ph">Fee (USD)</th><th className="r c-ph">Paid</th><th className="r">Balance<span className="s-ph"> (USD)</span></th><th className="c-ph">Status</th><th className="r"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{filtered.map(r=>{const bal=calcBal(r.fees,r.amountPaid);return(
            <tr key={r.id}>
              <td className="c-ph"><TagId>#{r.ticketNo}</TagId></td>
              <td><div className="who">{r.passengerName||"—"}</div><div className="who-sub">{r.phone}</div>
                <div className="s-ph"><div className="who-sub">{r.from||"—"} to {r.to||"—"}{r.flightNo?`, ${r.flightNo}`:""}</div><div className="who-sub">{niceDate(r.date)}{r.departureTime?`, ${r.departureTime}`:""}</div><TagId>#{r.ticketNo}</TagId></div></td>
              <td className="c-ph"><Route from={r.from} to={r.to}/>{r.flightNo&&<div className="who-sub s-lo">{r.flightNo}</div>}</td>
              <td className="amt c-lo">{r.flightNo||"—"}</td>
              <td className="date c-ph">{niceDate(r.date)}{r.departureTime&&<div className="who-sub s-lo">{r.departureTime}</div>}</td>
              <td className="date c-lo">{r.departureTime||"—"}</td>
              <td className="r amt c-ph" style={{fontWeight:600}}>{fmt(r.fees)}</td>
              <td className="r amt c-ph">{fmt(calcPaid(r.fees,r.amountPaid))}</td>
              <td className={`r amt ${bal>OWED_EPS?"owed":"settled"}`}>{bal>OWED_EPS?fmt(bal):"Paid"}<div className="who-sub s-ph">{bal>OWED_EPS?"of ":""}{fmt(r.fees)}</div></td>
              <td className="c-ph"><StatusPill status={r.paymentStatus}/></td>
              <td><RowActions label={`ticket ${r.ticketNo}`} onPrint={()=>printInNewWindow(buildTicketHTML(r))} onEdit={()=>openEdit(r)} onDelete={()=>setConfirmDelete(r.id)} can={can}/></td>
            </tr>);})}</tbody>
          <tfoot><tr><td colSpan={3}>Total{filtered.length!==data.length?` of ${filtered.length} shown`:""}</td><td className="c-lo"/><td/><td className="c-lo"/><td className="r">{fmt(totalFees)}</td><td className="r">{fmt(totalPaid)}</td><td className="r" style={totalBal>OWED_EPS?{color:"var(--owed)"}:undefined}>{fmt(totalBal)}</td><td colSpan={2}/></tr></tfoot>
        </table></div>
        <PhoneTotals label={filtered.length!==data.length?`Total of ${filtered.length} shown`:"Total"} billed={usd(totalFees)} paid={usd(totalPaid)} owed={usd(totalBal)} owes={totalBal>OWED_EPS}/></div>
      )}

      {showForm&&(
        <Drawer title={editing?`Edit ticket #${form.ticketNo}`:"Issue ticket"} onClose={close}
          footer={<><PaySummary cur="$" amount={form.fees} amountPaid={form.amountPaid}/><span className="spacer"/><button type="button" className="btn btn-secondary" onClick={close}>Cancel</button><SaveButton saving={saving} label={editing?"Save changes":"Issue ticket"} form="ticket-form"/></>}>
          <form id="ticket-form" onSubmit={submit} noValidate>
            <ErrorSummary errors={errors}/>
            <fieldset className="fieldset"><legend>Passenger</legend><div className="fields">
              <Field id="t-no" label="Ticket number" hint={editing?undefined:"Confirmed when saved; it can change if someone else saves first"}><input {...ctl("t-no")} value={form.ticketNo||""} readOnly/></Field>
              <Field id="t-date" label="Date" required error={errors.date}><input {...ctl("t-date",errors.date)} type="date" {...f("date")}/></Field>
              <Field id="t-name" label="Passenger name" required error={errors.passengerName}><input {...ctl("t-name",errors.passengerName)} autoComplete="off" {...f("passengerName")}/></Field>
              <Field id="t-phone" label="Phone" error={errors.phone}><input {...ctl("t-phone",errors.phone)} type="tel" {...f("phone")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Flight</legend><div className="fields">
              <Field id="t-from" label="From" required error={errors.from}><input {...ctl("t-from",errors.from)} placeholder="Juba" {...f("from")}/></Field>
              <Field id="t-to" label="To" required error={errors.to}><input {...ctl("t-to",errors.to)} {...f("to")}/></Field>
              <Field id="t-flight" label="Flight number"><input {...ctl("t-flight")} {...f("flightNo")}/></Field>
              <Field id="t-kg" label="Baggage (kg)" error={errors.weightKg}><input {...ctl("t-kg",errors.weightKg)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("weightKg")}/></Field>
              <Field id="t-checkin" label="Check-in"><input {...ctl("t-checkin")} type="time" {...f("checkInTime")}/></Field>
              <Field id="t-dep" label="Departure" error={errors.departureTime}><input {...ctl("t-dep",errors.departureTime)} type="time" {...f("departureTime")}/></Field>
              <Field id="t-arr" label="Arrival" error={errors.arrivalTime}><input {...ctl("t-arr",errors.arrivalTime)} type="time" {...f("arrivalTime")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Payment</legend><div className="fields">
              <Field id="t-fee" label="Fee (USD)" required error={errors.fees}><input {...ctl("t-fee",errors.fees)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("fees")}/></Field>
              <Field id="t-paid" label="Amount paid (USD)" error={errors.amountPaid} hint="Leave blank if paid in full"><input {...ctl("t-paid",errors.amountPaid)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("amountPaid")}/></Field>
              <Field id="t-status" label="Status"><select {...ctl("t-status",null,"select")} {...f("paymentStatus")}>{["Paid","Pending","Partial","Cancelled"].map(o=><option key={o}>{o}</option>)}</select></Field>
              <Field id="t-remarks" label="Remarks"><input {...ctl("t-remarks")} {...f("remarks")}/></Field>
            </div></fieldset>
          </form>
        </Drawer>
      )}
    </div>
  );
}
