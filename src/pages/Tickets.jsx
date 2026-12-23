import { useState } from "react";
import { ConfirmModal, Drawer, ErrorSummary, Field, Icon, PageHead, PaySummary, PhoneTotals, RegisterEmpty, RegisterTools, Route, RowActions, SaveButton, StatusPill, TagId, ctl } from "../components/ui";
import { OWED_EPS, calcBal, calcPaid, fmt, niceDate, usd } from "../lib/format";
import { counted, fromDB, isCancelled, saveRecord, toDB } from "../lib/records";
import { collapseRow, useRowFlash } from "../lib/motion";
import { sb } from "../lib/supabase";
import { V, blockSci, paidRule } from "../lib/validate";
import { buildTicketHTML, printInNewWindow } from "../print/print";


/* ══════════════════════════════════════════════
   TICKETING
   Tickets are issued by the database when a booking is saved
   (supabase/booking-tickets.sql). Only the few issued by hand before
   that can be edited or deleted here.
══════════════════════════════════════════════ */
export function Ticketing({ data, setData, bookings, toast, can, onEditBooking, onNavigate }) {
  const [showForm,setShowForm]=useState(false),[search,setSearch]=useState(""),[saving,setSaving]=useState(false);
  const [confirmDelete,setConfirmDelete]=useState(null);
  const flash=useRowFlash();
  const [owedOnly,setOwedOnly]=useState(false);

  const [form,setForm]=useState({}),[errors,setErrors]=useState({});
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
  const close=()=>{setShowForm(false);setErrors({});};
  const submit=async(ev)=>{
    ev && ev.preventDefault();
    if(!validate()) return;
    setSaving(true);
    try{
      const row=fromDB.tickets(await saveRecord("tickets",toDB.tickets(form),{editing:true,updatedAt:form.updatedAt}));
      setData(d=>d.map(r=>r.id===row.id?row:r));
      toast(`Ticket #${row.ticketNo} updated`,"success");
      flash(row.id);
      close();
    }catch(e){toast("Couldn't save: "+e.message,"error");}
    setSaving(false);
  };
  const del=async()=>{
    const id=confirmDelete;
    setConfirmDelete(null);
    try{
      await sb.remove("tickets",id);
      await collapseRow(id);
      setData(d=>d.filter(r=>r.id!==id));
      toast("Ticket deleted","success");
    }catch(e){toast("Couldn't delete: "+e.message,"error");}
  };
  const bookingNo=r=>r.fromBooking&&(bookings.find(b=>b.id===r.fromBooking)?.bookingId||"");
  const openEdit=r=>{if(r.fromBooking){onEditBooking(r.fromBooking);return;}setForm(r);setErrors({});setShowForm(true);};
  const q=search.toLowerCase();
  const filtered=data.filter(r=>[r.passengerName,r.ticketNo,bookingNo(r),r.phone,r.from,r.to,r.flightNo].some(v=>String(v??"").toLowerCase().includes(q))&&(!owedOnly||!isCancelled(r)&&calcBal(r.fees,r.amountPaid)>OWED_EPS));
  const live=counted(filtered);
  const totalFees=live.reduce((s,r)=>s+Number(r.fees||0),0);
  const totalPaid=live.reduce((s,r)=>s+calcPaid(r.fees,r.amountPaid),0),totalBal=live.reduce((s,r)=>s+calcBal(r.fees,r.amountPaid),0);
  const allOwed=counted(data).reduce((s,r)=>s+calcBal(r.fees,r.amountPaid),0);
  const f=(k)=>({value:form[k]??"",onChange:e=>set(k,e.target.value)});

  return (
    <div>
      {confirmDelete&&<ConfirmModal title="Delete this ticket?" message="The ticket will be removed from the register. This can't be undone." onConfirm={del} onCancel={()=>setConfirmDelete(null)}/>}
      <PageHead title="Tickets" meta={<><strong>{data.length}</strong> {data.length===1?"ticket":"tickets"} issued, <strong>{usd(allOwed)}</strong> still owed</>}>
        <RegisterTools search={search} setSearch={setSearch} placeholder="Search passenger, ticket, booking or city" owedOnly={owedOnly} setOwedOnly={setOwedOnly}/>
      </PageHead>

      {filtered.length===0 ? (
        <RegisterEmpty icon="ticket" filtered={data.length>0} title="No tickets issued yet" body="When you book a passenger, their ticket is issued automatically and appears here, ready to print."
          action={can("create")&&<button type="button" className="btn btn-primary" onClick={()=>onNavigate("bookings")}><Icon name="booking" size={16}/>Go to bookings</button>}/>
      ) : (
        <div className="panel"><div className="table-wrap register"><table>
          <thead><tr><th className="c-ph">Ticket</th><th>Passenger</th><th className="c-ph">Route</th><th className="c-lo">Flight</th><th className="c-ph">Date</th><th className="c-lo">Departs</th><th className="r c-ph">Fee (USD)</th><th className="r c-ph">Paid</th><th className="r">Balance<span className="s-ph"> (USD)</span></th><th className="c-ph">Status</th><th className="r"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{filtered.map(r=>{const off=isCancelled(r),bal=off?0:calcBal(r.fees,r.amountPaid);return(
            <tr key={r.id} data-row={r.id}>
              <td className="c-ph"><TagId>#{r.ticketNo}</TagId>{r.fromBooking&&<div className="who-sub">{bookingNo(r)}</div>}</td>
              <td><div className="who">{r.passengerName||"—"}</div><div className="who-sub">{r.phone}</div>
                <div className="s-ph"><div className="who-sub">{r.from||"—"} to {r.to||"—"}{r.flightNo?`, ${r.flightNo}`:""}</div><div className="who-sub">{niceDate(r.date)}{r.departureTime?`, ${r.departureTime}`:""}</div><div className="tag-row"><TagId>#{r.ticketNo}</TagId>{r.fromBooking&&<span className="who-sub">{bookingNo(r)}</span>}</div></div></td>
              <td className="c-ph"><Route from={r.from} to={r.to}/>{r.flightNo&&<div className="who-sub s-lo">{r.flightNo}</div>}</td>
              <td className="amt c-lo">{r.flightNo||"—"}</td>
              <td className="date c-ph">{niceDate(r.date)}{r.departureTime&&<div className="who-sub s-lo">{r.departureTime}</div>}</td>
              <td className="date c-lo">{r.departureTime||"—"}</td>
              <td className="r amt c-ph" style={{fontWeight:600}}>{fmt(r.fees)}</td>
              <td className="r amt c-ph">{fmt(calcPaid(r.fees,r.amountPaid))}</td>
              <td className={`r amt ${bal>OWED_EPS?"owed":"settled"}`}>{bal>OWED_EPS?fmt(bal):off?"Cancelled":"Paid"}<div className="who-sub s-ph">{bal>OWED_EPS?"of ":""}{fmt(r.fees)}</div></td>
              <td className="c-ph"><StatusPill status={r.paymentStatus}/></td>
              <td><RowActions label={r.fromBooking?`booking for ticket ${r.ticketNo}`:`ticket ${r.ticketNo}`} onPrint={()=>printInNewWindow(buildTicketHTML(r))} onEdit={()=>openEdit(r)} onDelete={r.fromBooking?undefined:()=>setConfirmDelete(r.id)} can={can}/></td>
            </tr>);})}</tbody>
          <tfoot><tr><td colSpan={3}>Total{filtered.length!==data.length?` of ${filtered.length} shown`:""}</td><td className="c-lo"/><td/><td className="c-lo"/><td className="r">{fmt(totalFees)}</td><td className="r">{fmt(totalPaid)}</td><td className="r" style={totalBal>OWED_EPS?{color:"var(--owed)"}:undefined}>{fmt(totalBal)}</td><td colSpan={2}/></tr></tfoot>
        </table></div>
        <PhoneTotals label={filtered.length!==data.length?`Total of ${filtered.length} shown`:"Total"} billed={usd(totalFees)} paid={usd(totalPaid)} owed={usd(totalBal)} owes={totalBal>OWED_EPS}/></div>
      )}

      {showForm&&(
        <Drawer title={`Edit ticket #${form.ticketNo}`} onClose={close}
          footer={<><PaySummary cur="$" amount={form.fees} amountPaid={form.amountPaid}/><span className="spacer"/><button type="button" className="btn btn-secondary" onClick={close}>Cancel</button><SaveButton saving={saving} label="Save changes" form="ticket-form"/></>}>
          <form id="ticket-form" onSubmit={submit} noValidate>
            <ErrorSummary errors={errors}/>
            <fieldset className="fieldset"><legend>Passenger</legend><div className="fields">
              <Field id="t-no" label="Ticket number"><input {...ctl("t-no")} value={form.ticketNo||""} readOnly/></Field>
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
